import { useRef, useState } from 'react';
import { useStore } from '../store';
import { WardrobeSync } from '../components/WardrobeSync';
import { exportWardrobe, restoreWardrobe } from '../lib/wardrobeBackup';

export function ProfileTab({ onWelcome }: { onWelcome: () => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState('');
  const deletePhotos = useStore((state) => state.deleteAllPhotos);

  return (
    <div className="view">
      <h2 className="view-title">Profile</h2>
      <nav className="chip-row" aria-label="Wardrobe tools">
        <a className="btn" href="#stats">Statistics</a>
        <a className="btn" href="#pack">Travel packing</a>
        <button className="btn" onClick={onWelcome}>FitLocker guide</button>
      </nav>
      <h3>Wardrobe backup</h3>
      <p className="hint">Backups include wardrobe images, outfits, preferences and wear history. Personal try-on photos and renders stay in this tab.</p>
      <div className="chip-row">
        <button className="btn" onClick={exportWardrobe}>Export wardrobe</button>
        <button className="btn" onClick={() => file.current?.click()}>Restore backup</button>
      </div>
      <input ref={file} type="file" accept=".json,application/json" hidden onChange={async (event) => {
        const backup = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (!backup) return;
        try {
          if (backup.size > 40 * 1024 * 1024) throw new Error('Backup too large');
          const data: unknown = JSON.parse(await backup.text());
          if (!window.confirm('Replace the wardrobe on this device with this backup?')) return;
          restoreWardrobe(data);
          setMessage('Wardrobe restored.');
        } catch {
          setMessage('This backup could not be opened. Choose a valid FitLocker backup under 40 MB.');
        }
      }} />
      <p className="hint" role="status">{message}</p>
      <WardrobeSync />
      <h3>Photo privacy</h3>
      <p className="hint">Try-on photos and results expire from this tab within 24 hours. Clothsy’s uploaded files and result links expire separately.</p>
      <button className="btn danger" onClick={deletePhotos}>Clear try-on photos and renders</button>
    </div>
  );
}
