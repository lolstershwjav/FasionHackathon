import { useEffect, useMemo, useState } from 'react';
import type { BagSize, Climate, Item, PackRequest, Slot } from '../types';
import { BAG_CAPACITY, DESTINATIONS } from '../data';
import { useStore } from '../store';
import { goesWithCount, lightness } from '../lib/color';
import { tripForecast, type TripForecast } from '../lib/weather';
import { Swatch } from '../components/ItemCard';

const DAYS = [3, 5, 7, 10, 14];
const BAGS: BagSize[] = ['Backpack', 'Carry-on', 'Checked bag'];
const LAYERS: Record<Climate, number> = { hot: 0, mild: 1, cold: 2 };

/** How many of each piece to bring. */
export function packList(req: PackRequest, climate: Climate) {
  const outfitsNeeded = req.laundry ? Math.ceil(req.days / 2) + 1 : req.days;
  const tops = Math.min(outfitsNeeded, BAG_CAPACITY[req.bag]);
  return {
    outfitsNeeded,
    limited: tops < outfitsNeeded,
    rows: [
      { label: 'Tops', count: tops, slot: 'top' as Slot },
      { label: 'Bottoms', count: Math.max(1, Math.ceil(tops / 2.5)), slot: 'bottom' as Slot },
      { label: 'Shoes', count: req.bag === 'Backpack' ? 1 : 2, slot: 'shoes' as Slot },
      { label: 'Head wear', count: climate === 'cold' ? 1 : climate === 'hot' ? 1 : 0, slot: 'hat' as Slot },
      { label: 'Bags', count: 1, slot: 'bag' as Slot },
    ],
    layers: LAYERS[climate],
  };
}

/**
 * Pick real pieces: most versatile first (pairs with the most other things you pack),
 * weighted to the destination's climate (warmth, light vs dark colours).
 */
function choose(items: Item[], slot: Slot, count: number, climate: Climate, rainy: boolean): Item[] {
  const pool = items.filter((i) => i.owned && i.slot === slot);
  const warmthTarget = climate === 'cold' ? 2.5 : climate === 'hot' ? 0 : 1;
  const score = (i: Item) =>
    goesWithCount(i, items.filter((x) => x.owned)) * 0.3 +
    (i.warmth !== undefined ? 2 - Math.abs(i.warmth - warmthTarget) : 0) +
    (climate === 'hot' ? lightness(i.color) : rainy ? 1 - lightness(i.color) : 0) -
    i.rarity * 0.4 +
    i.wears / 50;
  return pool.sort((a, b) => score(b) - score(a)).slice(0, count);
}

export function PackTab() {
  const items = useStore((s) => s.items);
  const [req, setReq] = useState<PackRequest>({ destination: 'Miami', days: 5, bag: 'Carry-on', laundry: false });
  const [city, setCity] = useState('Miami');
  const [trip, setTrip] = useState<TripForecast | null>(null);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [looking, setLooking] = useState(false);

  // Forecasts cover the next days from today, with generic packing when unavailable.
  useEffect(() => {
    let off = false;
    setLooking(true);
    setTrip(null);
    const t = setTimeout(async () => {
      const f = await tripForecast(req.destination, req.days);
      if (!off) {
        setTrip(f);
        setLooking(false);
      }
    }, 400);
    return () => {
      off = true;
      clearTimeout(t);
    };
  }, [req.destination, req.days]);

  const climate = trip?.climate ?? 'mild';
  const rainy = (trip?.rainyDays ?? 0) > 0;
  const plan = packList(req, climate);

  const picks = useMemo(
    () => plan.rows.map((r) => ({ ...r, items: r.count ? choose(items, r.slot, r.count, climate, rainy) : [] })),
    [items, plan.rows.map((r) => r.count).join(), climate, rainy], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const outfitCount = useMemo(() => {
    const [t, b, s] = [picks[0].items, picks[1].items, picks[2].items];
    return t.length * b.length * s.length;
  }, [picks]);

  return (
    <div className="view slide-from-right">
      <h2 className="view-title">Pack for a trip</h2>

      <div className="pack-form">
        <label>
          <span className="eyebrow">Destination</span>
          <input
            className="text-input"
            list="dest-list"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            onBlur={() => city.trim() && setReq({ ...req, destination: city.trim() })}
            onKeyDown={(e) => e.key === 'Enter' && city.trim() && setReq({ ...req, destination: city.trim() })}
            placeholder="Any city"
          />
          <datalist id="dest-list">
            {DESTINATIONS.map((d) => (
              <option key={d.name} value={d.name} />
            ))}
          </datalist>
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
        {looking ? (
          'Checking the forecast…'
        ) : trip ? (
          <>
            <strong>{trip.name}</strong> · Live forecast for the next {trip.daysCovered} days. {trip.lowF}–{trip.highF}°F, {trip.note}. {trip.daysCovered < req.days && 'Later days are outside this forecast.'}
          </>
        ) : (
          <>
            Forecast unavailable for {req.destination}. Showing a general packing plan.
          </>
        )}
        {' '}
        {plan.outfitsNeeded} outfits needed{req.laundry ? ' (with a wash mid-trip)' : ''}.
        {plan.limited && <> Your {req.bag.toLowerCase()} fits {BAG_CAPACITY[req.bag]} tops, so plan on repeat wears.</>}
        {plan.layers > 0 && <> Bring {plan.layers} warm layer{plan.layers > 1 ? 's' : ''}.</>}
        {rainy && <> Rain is possible. Check that you have a waterproof layer.</>}
        {trip && trip.lowF <= 45 && <> Cold weather expected. Pack a warm layer.</>}
      </p>

      <h3>Packing checklist</h3>
      <ul className="pack-list">
        {picks
          .filter((r) => r.count > 0)
          .map((r) => (
            <li key={r.label} className="pack-row">
              <span>{r.label}</span>
              <span className="pack-count">{r.count}</span>
              <span className="pack-items">
                {r.items.map((i) => (
                  <label key={i.id} className="look-item">
                    <input type="checkbox" checked={!!checked[i.id]} onChange={(event) => setChecked({ ...checked, [i.id]: event.target.checked })} />
                    <Swatch item={i} size="sm" />
                    {i.name}
                  </label>
                ))}
                {r.items.length < r.count && <span className="hint">you own {r.items.length}, consider borrowing or buying</span>}
              </span>
            </li>
          ))}
      </ul>
      <p className="hint">Up to {outfitCount} top, bottom and shoe combinations.</p>
    </div>
  );
}
