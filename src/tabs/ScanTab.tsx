import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Item, Slot } from '../types';
import { useStore } from '../store';
import { colorName, hexToHsl, rgbToHex } from '../lib/color';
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
}

function seasonFor(hex: string): string {
  const [h, s, l] = hexToHsl(hex);
  if (l < 0.25) return 'Winter';
  if (s > 0.3 && h <= 50) return 'Fall';
  if (l > 0.7) return 'Summer';
  return 'Spring';
}

/**
 * Prototype auto-tagging done in the browser: average the centre of the image
 * for colour, luminance spread for pattern, aspect ratio for category.
 * Replace with your real cropping / background-removal / tagging service.
 */
async function analyze(file: File): Promise<Detected> {
  const url = URL.createObjectURL(file);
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
    URL.revokeObjectURL(url); // original photo is discarded after the scan
  }
}

const SAMPLE: Detected = { slot: 'top', color: '#b5532c', colorName: 'Rust', pattern: 'Solid', season: 'Fall' };

export function ScanTab() {
  const addItem = useStore((s) => s.addItem);
  const fileRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState(-1); // -1 idle, 0..3 progress
  const [result, setResult] = useState<Detected | null>(null);
  const [added, setAdded] = useState(false);
  const [dragging, setDragging] = useState(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const run = (detect: Promise<Detected>) => {
    timers.current.forEach(clearTimeout);
    setResult(null);
    setAdded(false);
    setStep(0);
    STEPS.forEach((_, i) => timers.current.push(setTimeout(() => setStep(i + 1), 450 * (i + 1))));
    void detect
      .then((d) => timers.current.push(setTimeout(() => setResult(d), 450 * STEPS.length)))
      .catch(() => {
        setStep(-1);
        useStore.getState().showToast("Couldn't read that image. Try a JPEG or PNG.");
      });
  };

  const onFile = (f: File | undefined) => {
    if (!f || !f.type.startsWith('image/')) return;
    run(analyze(f));
  };

  const cycleSlot = () => {
    if (!result || added) return;
    setResult({ ...result, slot: SLOT_ORDER[(SLOT_ORDER.indexOf(result.slot) + 1) % SLOT_ORDER.length] });
  };

  const add = () => {
    if (!result) return;
    const item: Item = {
      id: `scan-${Date.now()}`,
      name: `${result.colorName} ${SLOT_TAG[result.slot].toLowerCase()}`,
      slot: result.slot,
      color: result.color,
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
          onFile(e.dataTransfer.files[0]);
        }}
      >
        <CameraIcon size={40} />
        <strong>Snap or upload a piece you own.</strong>
        <span className="hint">Or snap an inspiration look to find matches in your closet.</span>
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
      <button className="link center" onClick={() => run(Promise.resolve(SAMPLE))}>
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
          <span className="swatch big" style={{ '--c': result.color } as CSSProperties} />
          <div className="result-body">
            <strong>
              {result.colorName} {SLOT_TAG[result.slot].toLowerCase()}
            </strong>
            <div className="chip-row">
              <button className="tag" onClick={cycleSlot} title="Wrong? Tap to change">
                {SLOT_TAG[result.slot]}
              </button>
              <span className="tag">{result.colorName}</span>
              <span className="tag">{result.pattern}</span>
              <span className="tag">{result.season}</span>
            </div>
            <span className="hint">🔒 Original photo deleted after scan.</span>
            <button className="btn primary" disabled={added} onClick={add}>
              {added ? 'Added' : 'Add to closet'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
