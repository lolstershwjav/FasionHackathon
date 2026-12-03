import { useRef, useState, type CSSProperties, type FormEvent } from 'react';
import type { Item, Slot } from '../types';
import { useStore } from '../store';
import { hexToHsl } from '../lib/color';
import { digitize, type Digitized } from '../lib/imaging';
import { aiTag } from '../api/server';
import { importFromLink, linkFromDrop } from '../api/importImage';
import { slotFromText } from '../lib/slots';
import { CameraIcon } from '../components/icons';

const STEPS = ['Resized', 'Background removed', 'Cropped', 'Auto-tagged'] as const;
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
}

function seasonFor(hex: string): string {
  const [h, s, l] = hexToHsl(hex);
  if (l < 0.25) return 'Winter';
  if (s > 0.3 && h <= 50) return 'Fall';
  if (l > 0.7) return 'Summer';
  return 'Spring';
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
  const aiOn = useStore((s) => s.status.ai);
  const fileRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState(-1); // -1 idle, 0..4 progress
  const [draft, setDraft] = useState<Draft | null>(null);
  const [added, setAdded] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [batch, setBatch] = useState<{ done: number; total: number } | null>(null);
  const [link, setLink] = useState('');
  const [importing, setImporting] = useState(false);

  const scanOne = async (f: Blob, title?: string): Promise<Draft> => {
    const d = await digitize(f, setStep);
    setStep(3);
    let tags = heuristicTags(d);
    if (title) {
      // Web import without AI: the product page title is a better name/category hint.
      const name = cleanTitle(title);
      tags = { ...tags, slot: slotFromText(title) ?? tags.slot, name: name ?? tags.name };
    }
    if (aiOn) {
      try {
        const t = await aiTag(d.thumb);
        tags = {
          name: t.name, slot: t.slot, color: /^#[0-9a-f]{6}$/i.test(t.colorHex) ? t.colorHex : d.color,
          colorName: t.colorName, pattern: t.pattern, season: t.season, style: t.style,
          warmth: Math.max(0, Math.min(3, t.warmth)), image: d.cutout, aiTagged: true, notClothing: !t.isClothing,
        };
      } catch (e) {
        console.warn('AI tagging failed, using heuristics', e);
      }
    }
    setStep(4);
    return tags;
  };

  const toItem = (r: Draft): Item => ({
    id: `scan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: r.name, slot: r.slot, color: r.color, colorName: r.colorName, pattern: r.pattern,
    season: r.season, style: r.style, warmth: r.warmth, imageUrl: r.image,
    rarity: 0, wears: 0, owned: true, addedAt: new Date().toISOString(),
  });

  const onFiles = async (files: FileList | null | undefined) => {
    const list = Array.from(files ?? []).filter((f) => f.type.startsWith('image/'));
    if (!list.length) return;
    setDraft(null);
    setAdded(false);
    try {
      if (list.length === 1) {
        setDraft(await scanOne(list[0]));
        return;
      }
      // Batch mode: digitize a whole pile, auto-add each one.
      for (let i = 0; i < list.length; i++) {
        setBatch({ done: i, total: list.length });
        addItem(toItem(await scanOne(list[i])));
      }
      setBatch(null);
      useStore.getState().showToast(`Added ${list.length} pieces to your Locker`);
    } catch (e) {
      console.error(e);
      setStep(-1);
      setBatch(null);
      useStore.getState().showToast("Couldn't read that image. Try a JPEG or PNG.");
    }
  };

  // Add clothes from the internet: image link or product page (via /api/import-image).
  const onLink = async (raw: string) => {
    if (!raw.trim() || importing) return;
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
      setImporting(false);
    }
  };

  const edit = (patch: Partial<Draft>) => draft && !added && setDraft({ ...draft, ...patch });

  return (
    <div className="view slide-from-right">
      <button
        className={`dropzone ${dragging ? 'dragging' : ''}`}
        onClick={() => fileRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (Array.from(e.dataTransfer.files).some((f) => f.type.startsWith('image/'))) return void onFiles(e.dataTransfer.files);
          const dropped = linkFromDrop(e.dataTransfer);
          if (dropped) void onLink(dropped);
        }}
      >
        <CameraIcon size={40} />
        <strong>Snap or upload pieces you own.</strong>
        <span className="hint">Lay it flat or hang it up. Select several photos to scan a whole pile, or drag a photo in from a shop's site.</span>
      </button>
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
        <button className="btn" type="submit" disabled={!link.trim() || importing}>
          {importing ? 'Importing…' : 'Import'}
        </button>
      </form>

      <div className="row-between">
        <button className="link" onClick={() => (setAdded(false), setStep(4), setDraft(SAMPLE))}>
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
        <p className="hint">
          Scanning {batch.done + 1} of {batch.total}…
        </p>
      )}

      {draft && (
        <div className="result-card pop">
          {draft.image ? (
            <img className="cutout" src={draft.image} alt={draft.name} />
          ) : (
            <span className="swatch big" style={{ '--c': draft.color } as CSSProperties} />
          )}
          <div className="result-body">
            <input className="name-input" value={draft.name} onChange={(e) => edit({ name: e.target.value })} aria-label="Name" />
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
              disabled={added}
              onClick={() => {
                addItem(toItem(draft));
                setAdded(true);
              }}
            >
              {added ? 'Added' : 'Add to closet'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
