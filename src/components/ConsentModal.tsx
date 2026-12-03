import { useState } from 'react';
import { useStore } from '../store';

/** Shown before the first real try-on. */
export function ConsentModal() {
  const open = useStore((s) => s.consentOpen);
  const close = useStore((s) => s.closeConsent);
  const accept = useStore((s) => s.acceptConsent);
  const [adult, setAdult] = useState(false);
  const [mine, setMine] = useState(false);

  if (!open) return null;
  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="consent-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="consent-title">Before your first try-on</h2>
        <p>
          We send your photo and the garment image to our try-on partner to generate a realistic picture. Every result
          is labelled <strong>AI-generated</strong>. You can delete your photos any time from the Stats tab.
        </p>
        <label className="check">
          <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} />
          The person in the photo is an adult (18+).
        </label>
        <label className="check">
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
          It's me, or I have their permission to use this photo.
        </label>
        <div className="modal-actions">
          <button className="btn" onClick={close}>
            Not now
          </button>
          <button className="btn primary" disabled={!adult || !mine} onClick={accept}>
            I agree, render it
          </button>
        </div>
      </div>
    </div>
  );
}
