import { useStore } from '../store';
import { Swatch } from '../components/ItemCard';

const DAY = 864e5;

export function StatsTab() {
  const items = useStore((s) => s.items);
  const userPhoto = useStore((s) => s.userPhoto);
  const deleteAllPhotos = useStore((s) => s.deleteAllPhotos);
  const showToast = useStore((s) => s.showToast);
  const removeItem = useStore((s) => s.removeItem);

  const owned = items.filter((i) => i.owned);
  const mostWorn = owned.filter((i) => i.wears > 0).sort((a, b) => b.wears - a.wears).slice(0, 5);
  const olderThan90 = (iso?: string) => !iso || Date.now() - new Date(iso).getTime() > 90 * DAY;
  const unworn = owned.filter((i) => olderThan90(i.lastWorn ?? i.addedAt));
  const wornRecently = owned.filter((i) => i.lastWorn && Date.now() - new Date(i.lastWorn).getTime() < 30 * DAY);
  const value = owned.reduce((a, i) => a + (i.price ?? 0), 0);
  const wears = owned.reduce((a, i) => a + i.wears, 0);
  const idleValue = unworn.reduce((a, i) => a + (i.price ?? 0), 0);

  return (
    <div className="view slide-from-right">
      <div className="stat-tiles">
        <div className="stat-tile">
          <span className="stat-big">{owned.length}</span>
          <span className="hint">pieces</span>
        </div>
        <div className="stat-tile">
          <span className="stat-big">{Math.round((wornRecently.length / Math.max(1, owned.length)) * 100)}%</span>
          <span className="hint">worn this month</span>
        </div>
        <div className="stat-tile">
          <span className="stat-big">${wears ? (value / wears).toFixed(2) : '—'}</span>
          <span className="hint">avg cost per wear</span>
        </div>
        <div className="stat-tile">
          <span className="stat-big">${idleValue}</span>
          <span className="hint">sitting unworn</span>
        </div>
      </div>

      <h2 className="view-title">Most worn</h2>
      <ul className="stat-list">
        {mostWorn.map((i, idx) => (
          <li key={i.id} style={{ animationDelay: `${idx * 50}ms` }}>
            <Swatch item={i} size="sm" />
            <span className="stat-name">{i.name}</span>
            <span className="stat-num">{i.wears} wears</span>
            <span className="hint">{i.price ? `$${(i.price / i.wears).toFixed(2)} each` : '—'}</span>
          </li>
        ))}
      </ul>

      <h2 className="view-title">Haven't worn in 90 days</h2>
      <p className="hint">Wear them, or pass them on. The Stylist can build looks around these.</p>
      <div className="chip-row">
        {unworn.map((i) => (
          <span key={i.id} className="chip static">
            <Swatch item={i} size="sm" />
            {i.name}
            <button
              className="link"
              onClick={() => {
                removeItem(i.id);
                showToast(`${i.name} marked as donated. Nice.`);
              }}
            >
              donate
            </button>
          </span>
        ))}
      </div>

      <h2 className="view-title">Your data</h2>
      <p className="hint">
        Scan photos are discarded after the cutout is made. Your closet is stored only on this device.{' '}
        {userPhoto ? 'Your try-on photo is in memory only and auto-deletes within 24 hours or when you close the tab.' : 'No try-on photo stored.'}
      </p>
      <button className="btn danger" onClick={deleteAllPhotos}>
        Delete all my photos
      </button>
    </div>
  );
}
