import { useState } from 'react';
import type { BagSize, Climate, PackRequest, Slot } from '../types';
import { BAG_CAPACITY, DESTINATIONS } from '../data';
import { useStore } from '../store';

const DAYS = [3, 5, 7, 10];
const BAGS: BagSize[] = ['Backpack', 'Carry-on', 'Checked bag'];
const LAYERS: Record<Climate, number> = { hot: 0, mild: 1, cold: 2 };

/** Prototype packing formula from the spec. Replace with real logic. */
export function packList(req: PackRequest, climate: Climate) {
  const outfitsNeeded = req.laundry ? Math.ceil(req.days / 2) + 1 : req.days;
  const tops = Math.min(outfitsNeeded, BAG_CAPACITY[req.bag]);
  return {
    outfitsNeeded,
    limited: tops < outfitsNeeded,
    rows: [
      { label: 'Tops', count: tops, slot: 'top' as Slot },
      { label: 'Bottoms', count: Math.ceil(tops / 2), slot: 'bottom' as Slot },
      { label: 'Shoes', count: 2, slot: 'shoes' as Slot },
      { label: 'Layers', count: LAYERS[climate], slot: null },
      { label: 'Accessories', count: 2, slot: 'bag' as Slot },
    ],
  };
}

export function PackTab() {
  const items = useStore((s) => s.items);
  const [req, setReq] = useState<PackRequest>({ destination: 'Miami', days: 5, bag: 'Carry-on', laundry: false });
  const dest = DESTINATIONS.find((d) => d.name === req.destination)!;
  const plan = packList(req, dest.climate);
  const owned = (slot: Slot | null) =>
    slot === 'bag'
      ? items.filter((i) => i.owned && (i.slot === 'bag' || i.slot === 'hat')).length
      : slot
        ? items.filter((i) => i.owned && i.slot === slot).length
        : null;

  return (
    <div className="view slide-from-right">
      <h2 className="view-title">Pack for a trip</h2>

      <div className="pack-form">
        <label>
          <span className="eyebrow">Destination</span>
          <select value={req.destination} onChange={(e) => setReq({ ...req, destination: e.target.value })}>
            {DESTINATIONS.map((d) => (
              <option key={d.name}>{d.name}</option>
            ))}
          </select>
        </label>

        <div>
          <span className="eyebrow">Days</span>
          <div className="segmented">
            {DAYS.map((d) => (
              <button key={d} className={req.days === d ? 'on' : ''} aria-pressed={req.days === d} onClick={() => setReq({ ...req, days: d })}>
                {d}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="eyebrow">Bag</span>
          <div className="segmented">
            {BAGS.map((b) => (
              <button key={b} className={req.bag === b ? 'on' : ''} aria-pressed={req.bag === b} onClick={() => setReq({ ...req, bag: b })}>
                {b}
              </button>
            ))}
          </div>
        </div>

        <label className="toggle">
          <input type="checkbox" checked={req.laundry} onChange={(e) => setReq({ ...req, laundry: e.target.checked })} />
          <span className="toggle-track" />
          Laundry available
        </label>
      </div>

      <p className="forecast">
        <strong>{dest.name}:</strong> {dest.tempF}°F and {dest.note}.
        {plan.limited && (
          <>
            {' '}
            Your {req.bag.toLowerCase()} fits {BAG_CAPACITY[req.bag]} tops, so plan on repeat wears.
          </>
        )}
      </p>

      <ul className="pack-list">
        {plan.rows.map((r) => {
          const have = owned(r.slot);
          return (
            <li key={r.label}>
              <span>{r.label}</span>
              <span className="pack-count">{r.count}</span>
              <span className="hint">
                from your closet{have !== null && have < r.count ? ` (you own ${have})` : ''}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
