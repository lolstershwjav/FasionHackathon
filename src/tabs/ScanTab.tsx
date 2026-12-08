import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import type { Item, Slot } from '../types';
import { useStore } from '../store';
import { hexToHsl } from '../lib/color';
import { digitize, imageDigest, warmUpBackgroundRemoval, type Digitized } from '../lib/imaging';
import { aiTag, GEMINI_NOTICE, type GarmentTags } from '../api/server';
import { importFromLink, linkFromDrop } from '../api/importImage';
import { slotFromText } from '../lib/slots';
import { CameraIcon } from '../components/icons';

const STEPS = ['Read and resize', 'Remove background', 'Crop', 'Suggest tags'] as const;
const SLOT_ORDER: Slot[] = ['top', 'bottom', 'shoes', 'hat', 'bag'];
const SLOT_TAG: Record<Slot, string> = { top: 'Top', bottom: 'Bottom', shoes: 'Shoes', hat: 'Head wear', bag: 'Bag' };
const STYLES = ['streetwear', 'minimal', 'classic', 'sporty', 'formal', 'boho'];

interface Draft {
  name: string;
  slot: Slot;
  color: string;
  colorName: string;
  pattern: string;
  season: string;
  style: string;
  warmth: number;
  image?: string;
  aiTagged: boolean;
  notClothing?: boolean;
  imageHash?: string;
  perceptualHash?: string;
  bgRemoved?: boolean;
}

function seasonFor(hex: string): string {
  const [h, s, l] = hexToHsl(hex);
  if (l < 0.25) return 'Winter';
  if (s > 0.3 && h <= 50) return 'Fall';
  if (l > 0.7) return 'Summer';
  return 'Spring';
}

/** A digitized photo, plus its AI tag request if one was started early. */
interface Prepared {
  d: Digitized;
  early?: Promise<GarmentTags>;
}

/** Fallback tagging when the AI tagger isn't configured: colour + shape heuristics. */
function heuristicTags(d: Digitized): Draft {
  const slot: Slot = d.aspect > 1.25 ? 'bottom' : d.aspect < 0.7 ? 'shoes' : 'top';
  return {
    name: `${d.colorName} ${SLOT_TAG[slot].toLowerCase()}`,
    slot,
    color: d.color,
    colorName: d.colorName,
    pattern: d.patterned ? 'Patterned' : 'Solid',
    season: seasonFor(d.color),
    style: 'minimal',
    warmth: 1,
    image: d.cutout,
    aiTagged: false,
  };
}

/** "Wide-Leg Jeans in Indigo | Thread & Co" -> "Wide-Leg Jeans in Indigo" */
function cleanTitle(title: string): string | undefined {
  const first = title.split(/\s[|–—·]\s|\s-\s/)[0]?.replace(/\s+/g, ' ').trim() ?? '';
  if (first.length < 3 || /^(img|image|photo|dsc|untitled)[\s\d_-]*$/i.test(first) || /^[\d\s_-]+$/.test(first)) return undefined;
  return first.length > 40 ? `${first.slice(0, 38).trimEnd()}…` : first;
}

const SAMPLE: Draft = {
  name: 'Rust knit', slot: 'top', color: '#b5532c', colorName: 'Rust', pattern: 'Textured',
  season: 'Fall', style: 'classic', warmth: 2, aiTagged: false,
};

export function ScanTab({ onGoStylist }: { onGoStylist: () => void }) {
  const addItem = useStore((s) => s.addItem);
  const items = useStore((s) => s.items);
  const processing = useRef(false);
  const [queue, setQueue] = useState<Draft[]>([]);
  const [scanErrors, setScanErrors] = useState<string[]>([]);
  const aiOn = useStore((s) => s.status.ai);
  const aiProviders = useStore((s) => s.status.aiProviders);
  // Load the background-removal model while the user is still choosing a photo.
  useEffect(() => warmUpBackgroundRemoval(), []);
  const fileRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState(-1); // -1 idle, 0..4 progress
  const [draft, setDraft] = useState<Draft | null>(null);
  const [added, setAdded] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [batch, setBatch] = useState<{ done: number; total: number } | null>(null);
  const [link, setLink] = useState('');
  const [importing, setImporting] = useState(false);

  /**
   * Local work (resize, background removal, crop, colour, hashes; CPU/GPU-bound, one at a time),
   * plus the AI tag request, started from the resized photo so it runs during background removal.
   * Skipped for an exact re-scan of something already in the closet.
   */
  const prepare = async (f: Blob): Promise<Prepared> => {
    let exact = false;
    if (aiOn) {
      const hash = await imageDigest(f);
      exact = items.some((item) => item.owned && item.imageHash === hash);
    }
    const ai: { tags?: Promise<GarmentTags> } = {};
    const d = await digitize(f, setStep, aiOn && !exact ? (thumb) => {
      ai.tags = aiTag(thumb);
      ai.tags.catch(() => {}); // handled in tag()
    } : undefined);
    setStep(3);
    return { d, early: ai.tags };
  };

  /**
   * Tags already in the closet for this photo: the same file, or a near-identical cutout of the
   * same colour. Reusing them costs no tokens; the review screen still flags the duplicate.
   */
  const knownTags = (d: Digitized): Draft | null => {
    const same = items.find((item) => item.owned && (
      (item.imageHash && item.imageHash === d.imageHash) ||
      (item.perceptualHash && item.colorName?.toLowerCase() === d.colorName.toLowerCase()
        && [...d.perceptualHash].filter((bit, i) => bit !== item.perceptualHash![i]).length <= 3)));
    if (!same) return null;
    return {
      name: same.name, slot: same.slot, color: same.color, colorName: same.colorName ?? d.colorName,
      pattern: same.pattern ?? (d.patterned ? 'Patterned' : 'Solid'), season: same.season ?? seasonFor(d.color),
      style: same.style ?? 'minimal', warmth: same.warmth ?? 1, image: d.cutout, aiTagged: false,
    };
  };

  /** The only step that spends tokens, and only when nothing cheaper can answer. */
  const tag = async ({ d, early }: Prepared, title?: string): Promise<Draft> => {
    let tags = heuristicTags(d);
    if (title) {
      // Web import without AI: the product page title is a better name/category hint.
      const name = cleanTitle(title);
      tags = { ...tags, slot: slotFromText(title) ?? tags.slot, name: name ?? tags.name };
    }
    const known = knownTags(d);
    if (known) tags = known;
    else if (aiOn) {
      try {
        const t = await (early ?? aiTag(d.thumb));
        tags = {
          name: t.name, slot: t.slot, color: /^#[0-9a-f]{6}$/i.test(t.colorHex) ? t.colorHex : d.color,
          colorName: t.colorName, pattern: t.pattern, season: t.season, style: t.style,
          warmth: Math.max(0, Math.min(3, t.warmth)), image: d.cutout, aiTagged: true, notClothing: !t.isClothing,
        };
      } catch (e) {
        console.warn('AI tagging failed, using heuristics', e);
      }
    }
    return { ...tags, imageHash: d.imageHash, perceptualHash: d.perceptualHash, bgRemoved: d.bgRemoved };
  };

  const scanOne = async (f: Blob, title?: string): Promise<Draft> => {
    const draft = await tag(await prepare(f), title);
    setStep(4);
    return draft;
  };

  const toItem = (r: Draft): Item => ({
    id: `scan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: r.name, slot: r.slot, color: r.color, colorName: r.colorName, pattern: r.pattern,
    season: r.season, style: r.style, warmth: r.warmth, imageUrl: r.image, imageHash: r.imageHash, perceptualHash: r.perceptualHash,
    rarity: 0, wears: 0, owned: true, addedAt: new Date().toISOString(),
  });

  const onFiles = async (files: FileList | null | undefined) => {
    const list = Array.from(files ?? []);
    if (!list.length || processing.current || draft || queue.length) return;
    processing.current = true;
    setAdded(false);
    setScanErrors([]);
    const errors: string[] = [];
    const failed = (file: File, error: unknown) =>
      errors.push(`${file.name}: ${error instanceof Error ? error.message : 'Could not read the image.'}`);
    try {
      // Pipeline: background removal runs on this device one photo at a time, while the tagging
      // request for the previous photo is already on the network. A batch takes about as long
      // as its local work instead of local work plus every AI round trip.
      const pending: Promise<Draft | null>[] = [];
      for (const [index, file] of list.entries()) {
        setBatch({ done: index, total: list.length });
        try {
          const prepared = await prepare(file);
          pending.push(tag(prepared).catch((error) => (failed(file, error), null)));
        } catch (error) {
          failed(file, error);
        }
      }
      const drafts = (await Promise.all(pending)).filter((d): d is Draft => d !== null);
      setDraft(drafts.shift() ?? null);
      setQueue(drafts);
      setScanErrors(errors);
      setStep(-1);
    } finally {
      processing.current = false;
      setBatch(null);
    }
  };

  // Add clothes from the internet: image link or product page (via /api/import-image).
  const onLink = async (raw: string) => {
    if (!raw.trim() || processing.current || draft || queue.length) return;
    processing.current = true;
    setScanErrors([]);
    setImporting(true);
    setDraft(null);
    setAdded(false);
    try {
      const { blob, title } = await importFromLink(raw);
      setDraft(await scanOne(blob, title));
      setLink('');
    } catch (e) {
      setStep(-1);
      useStore.getState().showToast(e instanceof Error && e.message ? e.message : "Couldn't import that link.");
    } finally {
      processing.current = false;
      setImporting(false);
    }
  };

  const edit = (patch: Partial<Draft>) => draft && !added && setDraft({ ...draft, ...patch });

  const finishReview = () => {
    setDraft(queue[0] ?? null);
    setQueue(queue.slice(1));
    setStep(-1);
    setAdded(false);
  };
  const duplicate = draft && items.find((item) => {
    if (!item.owned) return false;
    if (draft.imageHash && draft.imageHash === item.imageHash || draft.image && draft.image === item.imageUrl) return true;
    if (draft.slot !== item.slot || draft.colorName.toLowerCase() !== item.colorName?.toLowerCase()
      || !draft.perceptualHash || !item.perceptualHash) return false;
    return [...draft.perceptualHash].filter((bit, index) => bit !== item.perceptualHash?.[index]).length <= 5;
  });
  const blocked = Boolean(batch || importing || draft || queue.length);

  return (
    <div className="view slide-from-right">
      <button
        className={`dropzone ${dragging ? 'dragging' : ''}`}
        aria-disabled={blocked}
        onClick={() => { if (!blocked) fileRef.current?.click(); }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files.length) return void onFiles(e.dataTransfer.files);
          const dropped = linkFromDrop(e.dataTransfer);
          if (dropped) void onLink(dropped);
        }}
      >
        <CameraIcon size={40} />
        <strong>Snap or upload pieces you own.</strong>
        <span className="hint">Use bright, even light and a plain background. Frame one garment per photo. Select several photos to review them as a batch.</span>
      </button>
      {aiOn && aiProviders?.tag === 'gemini' && <p className="hint">{GEMINI_NOTICE}</p>}
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          void onFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <form
        className="link-import"
        noValidate // accept "shop.com/x" too; normalizeLink adds https://
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void onLink(link);
        }}
      >
        <label className="search">
          <span className="link-icon" aria-hidden>
            🔗
          </span>
          <input
            type="url"
            inputMode="url"
            placeholder="Paste an image or product link"
            aria-label="Image or product page link"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData('text');
              if (pasted && !link) {
                e.preventDefault();
                setLink(pasted.trim());
                void onLink(pasted);
              }
            }}
          />
        </label>
        <button className="btn" type="submit" disabled={!link.trim() || blocked}>
          {importing ? 'Importing…' : 'Import'}
        </button>
      </form>

      <div className="row-between">
        <button className="link" disabled={blocked} onClick={() => (setAdded(false), setDraft(SAMPLE))}>
          No photo handy? Try a sample
        </button>
        <button className="link" onClick={onGoStylist}>
          Have an inspiration pic? Recreate it →
        </button>
      </div>

      {step >= 0 && (
        <div className="chip-row steps">
          {STEPS.map((s, i) => (
            <span key={s} className={`step-tag ${step > i ? 'done' : step === i ? 'active' : ''}`}>
              {step > i ? '✓ ' : ''}
              {s}
            </span>
          ))}
        </div>
      )}
      {step === 1 && <p className="hint">First scan downloads the background-removal model (one time, then cached).</p>}
      {batch && (
        <p className="hint" role="status">
          Scanning {batch.done + 1} of {batch.total}…
        </p>
      )}

      {scanErrors.length > 0 && <ul className="scan-errors" aria-label="Images skipped">{scanErrors.map((error, index) => <li key={index}>{error}</li>)}</ul>}
      {draft && (

        <div className="result-card pop">
          {draft.image ? (
            <img className="cutout" src={draft.image} alt={draft.name} />
          ) : (
            <span className="swatch big" style={{ '--c': draft.color } as CSSProperties} />
          )}
          <div className="result-body">
            <input className="name-input" value={draft.name} onChange={(e) => edit({ name: e.target.value })} aria-label="Name" />
            {queue.length > 0 && <p className="hint">{queue.length + 1} images to review</p>}
            {draft.bgRemoved === false && <p className="hint">Background removal was unavailable. The resized photo is shown.</p>}
            {duplicate && !added && <p role="status" className="hint">Possible duplicate of {duplicate.name}.</p>}
            {draft.notClothing && <span className="hint">⚠️ This doesn't look like clothing. Add it anyway?</span>}
            <div className="chip-row">
              <button className="tag" onClick={() => edit({ slot: SLOT_ORDER[(SLOT_ORDER.indexOf(draft.slot) + 1) % SLOT_ORDER.length] })} title="Wrong? Tap to change">
                {SLOT_TAG[draft.slot]}
              </button>
              <span className="tag">
                <span className="color-dot" style={{ background: draft.color }} /> {draft.colorName}
              </span>
              <span className="tag">{draft.pattern}</span>
              <span className="tag">{draft.season}</span>
              <button className="tag" onClick={() => edit({ style: STYLES[(STYLES.indexOf(draft.style) + 1) % STYLES.length] })} title="Tap to change">
                {draft.style}
              </button>
            </div>
            <span className="hint">
              {draft.aiTagged ? '✨ Tagged by AI. Tap a tag to fix it. ' : 'Tap a tag to fix it. '}🔒 Original photo discarded, only the cutout is kept on this device.
            </span>
            <button
              className="btn primary"
              disabled={added || !draft.name.trim()}
              onClick={() => {
                addItem(toItem({ ...draft, name: draft.name.trim() }));
                if (queue.length) finishReview();
                else setAdded(true);
              }}
            >
              {added ? 'Added' : draft.notClothing || duplicate ? 'Add anyway' : 'Add to closet'}
            </button>
            <button className="btn" onClick={finishReview}>{added ? 'Scan another' : 'Skip image'}</button>
          </div>
        </div>
      )}
    </div>
  );
}
