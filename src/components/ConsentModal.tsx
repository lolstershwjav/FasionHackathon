import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';

export function ConsentModal() {
  const open = useStore((state) => state.consentOpen);
  return open ? <ConsentDialog /> : null;
}

function ConsentDialog() {
  const close = useStore((state) => state.closeConsent);
  const accept = useStore((state) => state.acceptConsent);
  const render = useStore((state) => state.consentThenRender);
  const [adult, setAdult] = useState(false);
  const [mine, setMine] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);

  return (
    <dialog ref={dialog} className="modal welcome" onCancel={close} aria-labelledby="consent-title">
      <h2 id="consent-title">Before your first try-on</h2>
      <p>FitLocker sends your photo and garment images to Clothsy. Agreeing now lets FitLocker upload the photo in the background, so try-ons start faster. Clothsy’s uploads and AI-generated result links expire within 24 hours. Generated looks are kept on this device for up to 7 days, so the same outfit never needs a second render. Delete your photos from Profile to clear them.</p>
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
        <button className="btn primary" disabled={!adult || !mine} onClick={accept}>{render ? 'Agree and render' : 'Agree'}</button>
      </div>
    </dialog>
  );
}
