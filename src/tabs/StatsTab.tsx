import { useStore } from '../store';
import { Swatch } from '../components/ItemCard';

const DAY = 864e5;

export function StatsTab() {
  const items = useStore((s) => s.items);
  const userPhoto = useStore((s) => s.userPhoto);
  const deleteAllPhotos = useStore((s) => s.deleteAllPhotos);
  const showToast = useStore((s) => s.showToast);

  const owned = items.filter((i) => i.owned);
  const mostWorn = owned.filter((i) => i.wears > 0).sort((a, b) => b.wears - a.wears).slice(0, 5);
  const olderThan90 = (iso?: string) => !iso || Date.now() - new Date(iso).getTime() > 90 * DAY;
  const unworn = owned.filter((i) => olderThan90(i.lastWorn ?? i.addedAt));

  return (
    <div className="view slide-from-right">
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
      <div className="chip-row">
        {unworn.map((i) => (
          <span key={i.id} className="chip static">
            <span className="color-dot" style={{ background: i.color }} />
            {i.name}
          </span>
        ))}
      </div>
      <button className="btn" onClick={() => showToast('Resale and swap listings are coming soon')}>
        List or swap
      </button>

      <h2 className="view-title">Your data</h2>
      <p className="hint">
        Scan photos are deleted right after tagging. {userPhoto ? 'Your try-on photo is stored on this device.' : 'No try-on photo stored.'}
      </p>
      <button className="btn danger" onClick={deleteAllPhotos}>
        Delete all my photos
      </button>
    </div>
  );
}
