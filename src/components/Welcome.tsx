import { useEffect, useRef, useState } from 'react';
import type { Tab } from '../types';

const steps = [
  ['Welcome to FitLocker', 'Build and save outfits from your digital wardrobe.'],
  ['Start with a photo', 'Use the camera button in the outfit preview to add a personal photo, or explore with the demo figure.'],
  ['Add a piece', 'Use Scan to upload garment photos and review their details before adding them.'],
  ['Build an outfit', 'Use the Locker arrows to swap pieces, or open a clothing category.'],
  ['Try it on', 'Generate an AI try-on with an eligible garment photo, or use the simulated demo preview.'],
  ['Save your outfit', 'Use Save to keep the combination in Locker → Outfits.'],
];

export function Welcome({ onClose, onStart }: { onClose: () => void; onStart: (tab: Tab) => void }) {
  const [step, setStep] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} className="modal welcome" onCancel={onClose} aria-labelledby="welcome-title">
      <span className="hint">Step {step + 1} of {steps.length}</span>
      <h2 id="welcome-title">{steps[step][0]}</h2>
      <p aria-live="polite">{steps[step][1]}</p>
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>Skip guide</button>
        {step < steps.length - 1
          ? <button className="btn primary" onClick={() => setStep(step + 1)}>Next</button>
          : <button className="btn primary" onClick={() => onStart('locker')}>Open locker</button>}
      </div>
    </dialog>
  );
}
