import { useMemo, useState } from 'react';
import type { Item, Slot } from '../types';
import { PERSONALIZE_GOAL, STORES, STYLES } from '../data';
import { useStore } from '../store';
import { goesWithCount } from '../lib/color';
import { SearchIcon } from '../components/icons';
import { ItemCard } from '../components/ItemCard';

const SLOT_WORDS: Record<Slot, string[]> = {
  top: ['shirt', 'tee', 'top', 'tshirt', 't-shirt'],
  bottom: ['pants', 'jeans', 'trousers', 'bottoms', 'denim'],
  shoes: ['shoes', 'sneakers', 'runners', 'boots'],
  hat: ['hat', 'cap', 'beanie', 'head'],
  bag: ['bag', 'tote', 'purse'],
};

function matches(item: Item, q: string) {
  const hay = `${item.name} ${item.store ?? ''} ${item.style ?? ''}`.toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w) || SLOT_WORDS[item.slot].some((s) => s.startsWith(w)));
}

export function ShopTab({ onGoScan }: { onGoScan: () => void }) {
  const items = useStore((s) => s.items);
  const selection = useStore((s) => s.selection);
  const select = useStore((s) => s.select);
  const scannedCount = useStore((s) => s.scannedCount);
  const showToast = useStore((s) => s.showToast);

  const [query, setQuery] = useState('');
  const [under50, setUnder50] = useState(false);
  const [styleIdx, setStyleIdx] = useState(0);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [stores, setStores] = useState<string[]>([]);
  const [pairsOnly, setPairsOnly] = useState(false);

  const personalized = scannedCount >= PERSONALIZE_GOAL;
  const q = query.trim().toLowerCase();
  const style = STYLES[styleIdx];
  const extraFilters = stores.length + (pairsOnly ? 1 : 0);

  const results = useMemo(() => {
    const closet = items.filter((i) => i.owned);
    let list = items.filter((i) => !i.owned).map((item) => ({ item, goes: goesWithCount(item, closet) }));
    if (under50) list = list.filter((x) => (x.item.price ?? 0) < 50);
    if (style !== 'any') list = list.filter((x) => x.item.style === style);
    if (stores.length) list = list.filter((x) => stores.includes(x.item.store ?? ''));
    if (pairsOnly) list = list.filter((x) => x.goes >= 3);
    if (q) list = list.filter((x) => matches(x.item, q));
    if (q || personalized) list.sort((a, b) => b.goes - a.goes);
    return list;
  }, [items, under50, style, stores, pairsOnly, q, personalized]);

  const heading = q ? `Results for "${query.trim()}"` : personalized ? 'For you' : 'Featured';
  const showGoes = !!q || personalized;
  const remaining = Math.max(0, PERSONALIZE_GOAL - scannedCount);

  return (
    <div className="view slide-from-right shop">
      <label className="search">
        <SearchIcon size={18} />
        <input
          type="search"
          placeholder="Search jeans, sneakers, stores…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search the shop"
        />
      </label>

      <div className="chip-row">
        <button className={`chip ${under50 ? 'on' : ''}`} aria-pressed={under50} onClick={() => setUnder50(!under50)}>
          Under $50
        </button>
        <button
          className={`chip ${style !== 'any' ? 'on' : ''}`}
          onClick={() => setStyleIdx((styleIdx + 1) % STYLES.length)}
          title="Tap to change style"
        >
          Style: {style}
        </button>
        <button className={`chip ${extraFilters ? 'on' : ''}`} aria-expanded={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)}>
          Filters{extraFilters ? ` (${extraFilters})` : ''}
        </button>
      </div>

      {filtersOpen && (
        <div className="filter-panel">
          <span className="eyebrow">Stores</span>
          <div className="chip-row">
            {STORES.map((s) => {
              const on = stores.includes(s);
              return (
                <button
                  key={s}
                  className={`chip ${on ? 'on' : ''}`}
                  aria-pressed={on}
                  onClick={() => setStores(on ? stores.filter((x) => x !== s) : [...stores, s])}
                >
                  {s}
                </button>
              );
            })}
          </div>
          <label className="check">
            <input type="checkbox" checked={pairsOnly} onChange={(e) => setPairsOnly(e.target.checked)} />
            Only items that go with 3+ of mine
          </label>
        </div>
      )}

      <div className="row-between">
        <h2 className="view-title">{heading}</h2>
        <span className="hint">{results.length} items</span>
      </div>

      <div className="progress-card">
        <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={PERSONALIZE_GOAL} aria-valuenow={Math.min(scannedCount, PERSONALIZE_GOAL)}>
          <span style={{ width: `${Math.min(1, scannedCount / PERSONALIZE_GOAL) * 100}%` }} />
        </div>
        <span className="hint">
          {personalized ? (
            'Personalized from your closet.'
          ) : (
            <>
              Scan {remaining} more piece{remaining === 1 ? '' : 's'} to personalize this tab.{' '}
              <button className="link" onClick={onGoScan}>
                Scan now
              </button>
            </>
          )}
        </span>
      </div>

      {results.length === 0 ? (
        <p className="empty">Nothing matches. Try clearing a filter.</p>
      ) : (
        <div className="item-grid shop-grid">
          {results.map(({ item, goes }, i) => (
            <ItemCard
              key={item.id}
              item={item}
              index={i}
              selected={selection[item.slot] === item.id}
              onClick={() => {
                select(item.slot, item.id);
                showToast(`Previewing ${item.name}`);
              }}
            >
              <span className="price">
                ${item.price} · {item.store}
              </span>
              {showGoes && goes > 0 && <span className="goes-tag">Goes with {goes} of yours</span>}
            </ItemCard>
          ))}
        </div>
      )}
    </div>
  );
}
