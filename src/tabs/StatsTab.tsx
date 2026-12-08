import { useStore } from '../store';
import { Swatch } from '../components/ItemCard';
import type { Item } from '../types';

const DAY = 864e5;
const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const categories: Record<Item['slot'], string> = { top: 'Tops', bottom: 'Bottoms', shoes: 'Shoes', hat: 'Headwear', bag: 'Bags / accessories' };

function PieceList({ items }: { items: Item[] }) {
  if (!items.length) return <p className="hint">No pieces in this group.</p>;
  return <ul className="stat-list">{items.map((item) => (
    <li key={item.id}>
      <Swatch item={item} size="sm" />
      <span className="stat-name">{item.name}</span>
      <span className="stat-num">{item.wears} wears</span>
      <span className="hint">{item.price !== undefined && item.wears > 0 ? `${USD.format(item.price / item.wears)} per wear` : '—'}</span>
    </li>
  ))}</ul>;
}

export function StatsTab() {
  const items = useStore((state) => state.items);
  const activity = useStore((state) => state.wearHistory);
  const undo = useStore((state) => state.undoWear);
  const remove = useStore((state) => state.removeItem);
  const deleteAllPhotos = useStore((state) => state.deleteAllPhotos);
  const owned = items.filter((item) => item.owned);
  const now = Date.now();
  const byWears = [...owned].sort((a, b) => a.wears - b.wears);
  const inactive = owned.filter((item) => {
    const lastUse = item.lastWorn ?? item.addedAt;
    return lastUse ? now - Date.parse(lastUse) >= 90 * DAY : item.wears === 0;
  });
  const active = owned.filter((item) => item.lastWorn && now - Date.parse(item.lastWorn) < 30 * DAY);
  const priced = owned.filter((item) => item.price !== undefined);
  const pricedAndWorn = priced.filter((item) => item.wears > 0);
  const pricedWears = pricedAndWorn.reduce((total, item) => total + item.wears, 0);
  const costPerWear = pricedWears ? USD.format(pricedAndWorn.reduce((total, item) => total + item.price!, 0) / pricedWears) : '—';
  const tiles = [
    [owned.length, 'Wardrobe pieces'],
    [owned.reduce((total, item) => total + item.wears, 0), 'Recorded item wears'],
    [USD.format(priced.reduce((total, item) => total + item.price!, 0)), 'Recorded purchase value'],
    [owned.length ? `${Math.round(active.length / owned.length * 100)}%` : '—', 'Worn in the last 30 days'],
    [costPerWear, 'Cost per wear · priced, worn pieces'],
  ];
  return (
    <div className="view">
      <h2 className="view-title">Wardrobe statistics</h2>
      <div className="stat-tiles">{tiles.map(([value, label]) => <div className="stat-tile" key={label}>
        <span className="stat-big">{value}</span><span className="hint">{label}</span>
      </div>)}</div>
      <h3>By category</h3>
      <div className="chip-row">{Object.entries(categories).map(([slot, label]) => {
        const pieces = owned.filter((item) => item.slot === slot);
        return <span key={slot} className="chip static">{label} · {pieces.length} pieces · {pieces.reduce((total, item) => total + item.wears, 0)} wears</span>;
      })}</div>
      <h3>Most worn</h3><PieceList items={byWears.filter((item) => item.wears > 0).reverse().slice(0, 5)} />
      <h3>Least worn</h3><PieceList items={byWears.filter((item) => item.wears > 0).slice(0, 5)} />
      <details><summary>No recorded wears ({owned.filter((item) => !item.wears).length})</summary>
        <PieceList items={owned.filter((item) => !item.wears)} />
      </details>
      <h3>Wardrobe reuse</h3>
      <p className="hint">Pieces below have been idle for at least 90 days or have no recorded wear or purchase date. Try one in a new outfit, or consider donating pieces you no longer need.</p>
      <ul className="stat-list">
        {inactive.map((item) => <li key={item.id}>
          <Swatch item={item} size="sm" /><span>{item.name}</span>
          <button className="link" onClick={() => {
            if (window.confirm(`Remove ${item.name} from your wardrobe as donated?`)) remove(item.id);
          }}>Mark donated</button>
        </li>)}
      </ul>
      <h3>Recent wear activity</h3>
      {activity.length ? <>
        <ul className="wear-activity">{activity.slice(0, 8).map((entry) => <li key={entry.id}>
          <time dateTime={entry.at}>{new Date(entry.at).toLocaleDateString()}</time> · {entry.pieces.map((piece) => piece.name).join(', ')}
        </li>)}</ul>
        <button className="btn" onClick={undo}>Undo last wear log</button>
      </> : <p className="hint">Use “Wore it” in the Locker to record activity here.</p>}
      <button className="btn danger" onClick={deleteAllPhotos}>Clear try-on photos and renders</button>
    </div>
  );
}
