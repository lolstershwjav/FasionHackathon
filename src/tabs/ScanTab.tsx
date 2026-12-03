import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import type { Item, Slot } from '../types';
import { useStore } from '../store';
import { colorName, hexToHsl, rgbToHex } from '../lib/color';
import { slotFromText } from '../lib/slots';
import { importFromLink, linkFromDrop } from '../api/importImage';
import { CameraIcon } from '../components/icons';

const STEPS = ['Cropped', 'Background removed', 'Auto-tagged'] as const;
const SLOT_ORDER: Slot[] = ['top', 'bottom', 'shoes', 'hat', 'bag'];
const SLOT_TAG: Record<Slot, string> = { top: 'Top', bottom: 'Bottom', shoes: 'Shoes', hat: 'Head wear', bag: 'Bag' };

interface Detected {
  slot: Slot;
  color: string;
  colorName: string;
  pattern: string;
  season: string;
  source: 'upload' | 'web' | 'sample';
  imageUrl?: string; // web imports keep a public link to the photo
  name?: string; // from the product page title, when there is a good one
}

function seasonFor(hex: string): string {
  const [h, s, l] = hexToHsl(hex);
  if (l < 0.25) return 'Winter';
  if (s > 0.3 && h <= 50) return 'Fall';
  if (l > 0.7) return 'Summer';
  return 'Spring';
}

/** "Wide-Leg Jeans in Indigo | Thread & Co" -> "Wide-Leg Jeans in Indigo" */
function cleanTitle(title: string): string | undefined {
  const first = title.split(/\s[|–—·]\s|\s-\s/)[0]?.replace(/\s+/g, ' ').trim() ?? '';
  if (first.length < 3 || /^(img|image|photo|dsc|untitled)[\s\d_-]*$/i.test(first) || /^[\d\s_-]+$/.test(first)) return undefined;
  return first.length > 40 ? `${first.slice(0, 38).trimEnd()}…` : first;
}

/**
 * Prototype auto-tagging done in the browser: average the centre of the image
 * for colour, luminance spread for pattern, aspect ratio for category.
 * Replace with your real cropping / background-removal / tagging service.
 */
async function analyze(blob: Blob): Promise<Omit<Detected, 'source'>> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = url;
    });
    const size = 48;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0, size, size);
    const { data } = ctx.getImageData(size / 4, size / 4, size / 2, size / 2);
    let r = 0, g = 0, b = 0;
    const lum: number[] = [];
    for (let p = 0; p < data.length; p += 4) {
      r += data[p]; g += data[p + 1]; b += data[p + 2];
      lum.push(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]);
    }
    const n = data.length / 4;
    const color = rgbToHex(r / n, g / n, b / n);
    const mean = lum.reduce((a, v) => a + v, 0) / n;
    const sd = Math.sqrt(lum.reduce((a, v) => a + (v - mean) ** 2, 0) / n);
    const slot: Slot = img.height / img.width > 1.3 ? 'bottom' : 'top';
    return { slot, color, colorName: colorName(color), pattern: sd > 38 ? 'Patterned' : 'Solid', season: seasonFor(color) };
  } finally {
    URL.revokeObjectURL(url); // the uploaded original is discarded after the scan
  }
}

async function analyzeFromWeb(link: string): Promise<Detected> {
  const { blob, imageUrl, title } = await importFromLink(link);
  const d = await analyze(blob);
  return { ...d, slot: slotFromText(title) ?? d.slot, name: cleanTitle(title), imageUrl, source: 'web' };
}

const SAMPLE: Detected = { slot: 'top', color: '#b5532c', colorName: 'Rust', pattern: 'Solid', season: 'Fall', source: 'sample' };

export function ScanTab() {
  const addItem = useStore((s) => s.addItem);
  const showToast = useStore((s) => s.showToast);
  const fileRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState(-1); // -1 idle, 0..3 progress
  const [result, setResult] = useState<Detected | null>(null);
  const [added, setAdded] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [link, setLink] = useState('');
  const [importing, setImporting] = useState(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const run = (detect: Promise<Detected>) => {
    timers.current.forEach(clearTimeout);
    setResult(null);
    setAdded(false);
    setStep(0);
    STEPS.forEach((_, i) => timers.current.push(setTimeout(() => setStep(i + 1), 450 * (i + 1))));
    return detect
      .then((d) => {
        timers.current.push(setTimeout(() => setResult(d), 450 * STEPS.length));
        return true;
      })
      .catch((e: unknown) => {
        timers.current.forEach(clearTimeout);
        setStep(-1);
        showToast(e instanceof Error && e.message ? e.message : "Couldn't read that image. Try a JPEG or PNG.");
        return false;
      });
  };

  const onFile = (f: File | undefined) => {
    if (!f || !f.type.startsWith('image/')) return;
    void run(analyze(f).then((d) => ({ ...d, source: 'upload' as const })));
  };

  const onLink = async (raw: string) => {
    if (!raw.trim() || importing) return;
    setImporting(true);
    const ok = await run(analyzeFromWeb(raw));
    setImporting(false);
    if (ok) setLink('');
  };

  const cycleSlot = () => {
    if (!result || added) return;
    setResult({ ...result, slot: SLOT_ORDER[(SLOT_ORDER.indexOf(result.slot) + 1) % SLOT_ORDER.length] });
  };

  const title = result ? result.name ?? `${result.colorName} ${SLOT_TAG[result.slot].toLowerCase()}` : '';

  const add = () => {
    if (!result) return;
    const item: Item = {
      id: `scan-${Date.now()}`,
      name: title,
      slot: result.slot,
      color: result.color,
      imageUrl: result.imageUrl,
      pattern: result.pattern,
      season: result.season,
      rarity: 0,
      wears: 0,
      owned: true,
      addedAt: new Date().toISOString(),
    };
    addItem(item);
    setAdded(true);
  };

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
          const file = e.dataTransfer.files[0];
          if (file?.type.startsWith('image/')) return onFile(file);
          const dropped = linkFromDrop(e.dataTransfer);
          if (dropped) void onLink(dropped);
        }}
      >
        <CameraIcon size={40} />
        <strong>Snap or upload a piece you own.</strong>
        <span className="hint">You can also drag a photo here from a shop's website.</span>
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          onFile(e.target.files?.[0]);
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
      <p className="hint center-text">
        Works with a direct image link or a product page from most online shops.
      </p>

      <button className="link center" onClick={() => void run(Promise.resolve(SAMPLE))}>
        No photo handy? Try a sample
      </button>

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

      {result && (
        <div className="result-card pop">
          {result.imageUrl ? (
            <img
              className="swatch big photo"
              src={result.imageUrl}
              alt=""
              referrerPolicy="no-referrer"
              style={{ '--c': result.color } as CSSProperties}
            />
          ) : (
            <span className="swatch big" style={{ '--c': result.color } as CSSProperties} />
          )}
          <div className="result-body">
            <strong>{title}</strong>
            <div className="chip-row">
              <button className="tag" onClick={cycleSlot} title="Wrong? Tap to change">
                {SLOT_TAG[result.slot]}
              </button>
              <span className="tag">
                <span className="color-dot" style={{ background: result.color }} /> {result.colorName}
              </span>
              <span className="tag">{result.pattern}</span>
              <span className="tag">{result.season}</span>
            </div>
            <span className="hint">
              {result.source === 'web'
                ? `🔗 Saved as a link to ${new URL(result.imageUrl!).hostname}. No copy is stored.`
                : '🔒 Original photo deleted after scan.'}
            </span>
            <button className="btn primary" disabled={added} onClick={add}>
              {added ? 'Added' : 'Add to closet'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
