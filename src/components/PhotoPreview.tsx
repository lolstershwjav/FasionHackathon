import { useEffect, useRef, useState } from 'react';
import type { Item, Slot } from '../types';
import { PHOTO_TTL_MS, useStore } from '../store';
import { isSimulated, SIMULATED } from '../api/tryon';
import { CameraIcon } from './icons';
import { compressPhoto } from '../lib/imaging';

const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

export function PhotoPreview() {
  const items = useStore((s) => s.items);
  const selection = useStore((s) => s.selection);
  const renderedUrl = useStore((s) => s.renderedUrl);
  const rendering = useStore((s) => s.rendering);
  const renderStep = useStore((s) => s.renderStep);
  const userPhoto = useStore((s) => s.userPhoto);
  const setUserPhoto = useStore((s) => s.setUserPhoto);
  const showToast = useStore((s) => s.showToast);
  const uploadSequence = useRef(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const [split, setSplit] = useState(100); // before/after slider: % of the render shown

  useEffect(() => setSplit(100), [renderedUrl]);

  const get = (slot: Slot) => {
    const id = selection[slot];
    return id ? items.find((i) => i.id === id) ?? null : null;
  };
  const layers = { top: get('top'), bottom: get('bottom'), shoes: get('shoes'), hat: get('hat'), bag: get('bag') };
  const realRender = renderedUrl && renderedUrl !== SIMULATED; // an image to show (real or a simulated composite)
  const simulated = isSimulated(renderedUrl);

  return (
    <div className={`photo-frame ${rendering ? 'is-rendering' : ''}`}>
      <span className="photo-label">{userPhoto ? 'Your photo' : 'Outfit preview'}</span>
      <button className="photo-upload" aria-label="Use my own photo" onClick={() => fileRef.current?.click()}>
        <CameraIcon size={16} />
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          try {
            // Any size in: resized to ~1600 px JPEG (Clothsy's limit is 4 MB).
            const sequence = ++uploadSequence.current;
            const photoRevision = useStore.getState().photoRevision;
            const small = await compressPhoto(f, MAX_PHOTO_BYTES);
            if (sequence !== uploadSequence.current || useStore.getState().photoRevision !== photoRevision) return;
            setUserPhoto(small);
            if (small.size < f.size) showToast(`Photo optimized: ${(f.size / 1048576).toFixed(1)} MB → ${(small.size / 1048576).toFixed(1)} MB`);
          } catch {
            showToast("Couldn't read that photo. Try a JPEG or PNG.");
          }
        }}
      />

      {realRender ? (
        <>
          {userPhoto && <img className="photo-img" src={userPhoto.url} alt="Your photo before the try-on" />}
          <img
            className="photo-img overlay"
            src={renderedUrl!}
            alt={simulated ? 'Simulated preview of the selected outfit on your photo' : 'AI-generated try-on of the selected outfit'}
            style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
          />
          {userPhoto && (
            <input
              className="compare-slider"
              type="range"
              min={0}
              max={100}
              value={split}
              onChange={(e) => setSplit(Number(e.target.value))}
              aria-label="Compare before and after"
            />
          )}
        </>
      ) : userPhoto ? (
        <>
          <img className="photo-img" src={userPhoto.url} alt="Your photo" />
          <div className="layer-strip" aria-label="Selected items">
            {Object.values(layers)
              .filter((i): i is Item => !!i)
              .map((i) => (
                i.imageUrl ? (
                  <img key={i.id} src={i.imageUrl} alt={i.name} title={i.name} />
                ) : (
                  <span key={i.id} style={{ background: i.color }} title={i.name} />
                )
              ))}
          </div>
        </>
      ) : (
        <Figure {...layers} rendered={renderedUrl === SIMULATED} />
      )}

      {rendering && <div className="render-overlay" aria-hidden="true">{renderStep ?? 'Rendering…'}</div>}
      {renderedUrl && <span className="ai-label">{simulated ? 'Simulated preview (rough placement)' : 'AI-generated try-on'}</span>}
      {userPhoto && (
        <span className="ttl-label" title="Your photo is never saved and auto-deletes">
          🔒 Deletes in {Math.max(1, Math.ceil((PHOTO_TTL_MS - (Date.now() - userPhoto.addedAt)) / 3600e3))}h
        </span>
      )}
    </div>
  );
}

interface FigureProps {
  top: Item | null;
  bottom: Item | null;
  shoes: Item | null;
  hat: Item | null;
  bag: Item | null;
  rendered: boolean;
}

const TORSO =
  'M58 74 Q80 84 102 74 L118 84 L130 120 L116 126 L108 108 L108 166 H52 L52 108 L44 126 L30 120 L42 84 Z';
const PANTS = 'M53 158 H107 L104 268 H84 L80 188 L76 268 H56 Z';
const SKIRT = 'M54 158 H106 L122 232 Q80 240 38 232 Z';
const LEGS = 'M60 228 H75 L76 268 H58 Z M85 228 H100 L102 268 H84 Z';

/** Paper-doll stand-in for the user's photo. Each slot is its own layer. */
function Figure({ top, bottom, shoes, hat, bag, rendered }: FigureProps) {
  const hatKind = hat
    ? /top hat/i.test(hat.name)
      ? 'tall'
      : /cap/i.test(hat.name)
        ? 'cap'
        : /bucket/i.test(hat.name)
          ? 'bucket'
          : 'beanie'
    : null;

  return (
    <svg viewBox="0 0 160 300" className={`figure ${rendered ? 'rendered' : ''}`} role="img" aria-label="Outfit preview">
      <defs>
        <pattern id="stripes" width="8" height="8" patternUnits="userSpaceOnUse">
          <rect width="8" height="3.5" fill="rgba(255,255,255,.8)" />
        </pattern>
        <linearGradient id="shade" x1="0" x2="1">
          <stop offset="0" stopColor="#000" stopOpacity=".22" />
          <stop offset=".45" stopColor="#fff" stopOpacity=".12" />
          <stop offset="1" stopColor="#000" stopOpacity=".26" />
        </linearGradient>
      </defs>

      {/* arms */}
      <path d="M44 86 L29 160 L39 163 L54 100 Z" fill="var(--skin)" />
      <path d="M116 86 L131 160 L121 163 L106 100 Z" fill="var(--skin)" />

      {/* pants or skirt */}
      {bottom && /skirt/i.test(bottom.name) ? (
        <>
          <path d={LEGS} fill="var(--skin)" />
          <path className="layer" d={SKIRT} fill={bottom.color} />
          {rendered && <path d={SKIRT} fill="url(#shade)" />}
        </>
      ) : (
        <>
          <path className="layer" d={PANTS} fill={bottom?.color ?? 'var(--base-layer)'} />
          {rendered && <path d={PANTS} fill="url(#shade)" />}
        </>
      )}

      {/* shoes */}
      <g className="layer" fill={shoes?.color ?? 'var(--base-layer)'} stroke="rgba(0,0,0,.25)" strokeWidth="1">
        <path d="M55 265 H78 V277 C78 280 76 282 73 282 H45 C41 282 40 279 43 276 Z" />
        <path d="M82 265 H105 L117 276 C120 279 119 282 115 282 H87 C84 282 82 280 82 277 Z" />
      </g>

      {/* shirt */}
      <path className="layer" d={TORSO} fill={top?.color ?? 'var(--base-layer)'} />
      {top?.pattern === 'Striped' && <path d={TORSO} fill="url(#stripes)" />}
      {rendered && <path d={TORSO} fill="url(#shade)" />}

      {/* neck + head + hair */}
      <rect x="72" y="60" width="16" height="18" rx="4" fill="var(--skin)" />
      <ellipse cx="80" cy="44" rx="20" ry="23" fill="var(--skin)" />
      <path d="M60 44c0-17 9-25 20-25s20 8 20 25c-4-8-10-12-20-12s-16 4-20 12Z" fill="var(--hair)" />

      {/* hat */}
      {hat && (
        <g className="layer" fill={hat.color} stroke="rgba(0,0,0,.25)" strokeWidth="1">
          {hatKind === 'beanie' && (
            <>
              <path d="M58 40c0-16 10-25 22-25s22 9 22 25Z" />
              <rect x="56" y="34" width="48" height="10" rx="4" />
            </>
          )}
          {hatKind === 'cap' && (
            <>
              <path d="M59 38c0-14 9-21 21-21s21 7 21 21Z" />
              <path d="M96 34h21c3 0 3 5 0 5H96Z" />
            </>
          )}
          {hatKind === 'bucket' && (
            <>
              <path d="M62 36l4-17h28l4 17Z" />
              <path d="M50 35h60l-6 8H56Z" />
            </>
          )}
          {hatKind === 'tall' && (
            <>
              <rect x="63" y="1" width="34" height="30" rx="2" />
              <rect x="63" y="22" width="34" height="5" fill="rgba(255,255,255,.25)" stroke="none" />
              <rect x="52" y="29" width="56" height="6" rx="3" />
            </>
          )}
        </g>
      )}

      {/* bag: crossbody strap + bag at the left hip */}
      {bag && (
        <g className="layer">
          <path d="M104 78 L52 150" stroke={bag.color} strokeWidth="3.5" strokeLinecap="round" />
          <rect x="34" y="142" width="28" height="24" rx="5" fill={bag.color} stroke="rgba(0,0,0,.25)" />
        </g>
      )}
    </svg>
  );
}
