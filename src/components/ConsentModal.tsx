import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';

export function ConsentModal() {
  const open = useStore((state) => state.consentOpen);
  return open ? <ConsentDialog /> : null;
}

function ConsentDialog() {
  const close = useStore((state) => state.closeConsent);
  const accept = useStore((state) => state.acceptConsent);
  const [adult, setAdult] = useState(false);
  const [mine, setMine] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);

  return (
    <dialog ref={dialog} className="modal welcome" onCancel={close} aria-labelledby="consent-title">
      <h2 id="consent-title">Before your first try-on</h2>
      <p>FitLocker sends your photo and garment images to Clothsy. Clothsy’s uploads and AI-generated result links expire within 24 hours. You can clear this tab’s copies from Profile.</p>
      <label className="check">
        <input type="checkbox" checked={adult} onChange={(event) => setAdult(event.target.checked)} />
        The person in the photo is an adult (18+).
      </label>
      <label className="check">
        <input type="checkbox" checked={mine} onChange={(event) => setMine(event.target.checked)} />
        The person in the photo agrees to this try-on.
      </label>
      <div className="modal-actions">
        <button className="btn" onClick={close}>Cancel</button>
        <button className="btn primary" disabled={!adult || !mine} onClick={accept}>Agree and render</button>
      </div>
    </dialog>
  );
}
