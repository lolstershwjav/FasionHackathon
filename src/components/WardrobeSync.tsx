import { useState } from 'react';
import { apiUrl } from '../api/base';
import { useStore } from '../store';
import { restoreWardrobe, wardrobeSnapshot } from '../lib/wardrobeBackup';

export function WardrobeSync() {
  const enabled = useStore((state) => state.status.sync);
  const [invite, setInvite] = useState('');
  const [key, setKey] = useState('');
  const [revision, setRevision] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const validKey = /^[a-zA-Z0-9_-]{43}$/.test(key);

  const sync = async (action: 'create' | 'pull' | 'push') => {
    setBusy(true);
    try {
      const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` };
      const response = await fetch(apiUrl(action === 'create' ? '/api/wardrobe/session' : '/api/wardrobe'), {
        method: action === 'create' ? 'POST' : action === 'push' ? 'PUT' : 'GET',
        headers,
        signal: AbortSignal.timeout(30_000),
        body: action === 'create' ? JSON.stringify({ invite }) : action === 'push'
          ? JSON.stringify({ revision, snapshot: wardrobeSnapshot() }) : undefined,
      });
      if (response.status === 409) {
        setRevision(null);
        setMessage('Another device updated this wardrobe. Export this device’s copy before downloading the latest cloud copy.');
        return;
      }
      if (response.status === 401) throw new Error('Check the invite or wardrobe key.');
      if (response.status === 413) throw new Error('This wardrobe exceeds the 20 MB sync limit. You can still export it as a backup.');
      if (!response.ok) throw new Error('Sync is unavailable. Your wardrobe is still on this device.');
      const result = await response.json();
      if (action === 'create') {
        setInvite('');
        setKey(result.key);
        setRevision(0);
        setMessage('Save the private wardrobe key to connect another device. Upload when ready.');
      } else if (action === 'pull' && result.snapshot) {
        if (!window.confirm('Replace the wardrobe on this device with the cloud copy?')) return;
        restoreWardrobe(result.snapshot);
        setRevision(result.revision);
        setMessage('Cloud wardrobe downloaded.');
      } else {
        setRevision(result.revision);
        setMessage(action === 'pull' ? 'This cloud wardrobe is empty. You can upload your local wardrobe.' : 'Wardrobe uploaded.');
      }
    } catch (error) {
      setMessage(error instanceof Error && error.name === 'Error' ? error.message : 'Sync failed. Your local wardrobe is still available.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="view checklist">
      <h3>Cloud wardrobe</h3>
      {!enabled ? <p className="hint">Cloud sync is unavailable. Export a backup to move your wardrobe between devices.</p> : <>
        <p className="hint">Use your private wardrobe key on another device. Upload and download are manual. Try-on photos and renders stay in this tab.</p>
        <div className="fields">
          <label>Team invite<input className="text-input" type="password" autoComplete="off" value={invite} disabled={busy} onChange={(event) => setInvite(event.target.value)} /></label>
          <label>Private wardrobe key<input className="text-input" type="password" autoComplete="off" spellCheck={false} value={key}
            disabled={busy} onChange={(event) => { setKey(event.target.value.trim()); setRevision(null); }} /></label>
        </div>
        <div className="chip-row">
          <button className="btn" disabled={busy || !invite.trim()} onClick={() => void sync('create')}>Create cloud wardrobe</button>
          <button className="btn" disabled={!key} onClick={() => {
            void navigator.clipboard.writeText(key).then(() => setMessage('Private wardrobe key copied.'), () => setMessage('Select and copy the key from the input.'));
          }}>Copy key</button>
          <button className="btn" disabled={busy || !validKey} onClick={() => void sync('pull')}>Download from cloud</button>
          <button className="btn" disabled={busy || !validKey || revision === null} onClick={() => void sync('push')}>Upload to cloud</button>
        </div>
        <p className="hint" role="status">{message}</p>
      </>}
    </section>
  );
}
