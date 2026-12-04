import { useEffect, useMemo, useState } from 'react';
import type { Item, Slot } from '../types';
import { PERSONALIZE_GOAL, STYLES } from '../data';
import { api } from '../api/backend';
import { useStore } from '../store';
import { outfitsUnlocked, shopScore } from '../lib/recs';
import { colorName } from '../lib/color';
import { SLOT_WORDS } from '../lib/slots';
import { SearchIcon } from '../components/icons';
import { ItemCard, Swatch } from '../components/ItemCard';

export function formatPrice(item: Item) {
  if (item.price == null) return '';
  const currency = item.currency ?? 'USD';
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: item.price % 1 ? 2 : 0 }).format(item.price);
  } catch {
    return `${item.price} ${currency}`;
  }
}

const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

function matches(item: Item, q: string) {
  const hay = `${item.name} ${item.brand ?? ''} ${item.store ?? ''} ${item.style ?? ''}`.toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w) || SLOT_WORDS[item.slot].some((s) => s.startsWith(w)));
}

export function ShopTab({ onGoScan }: { onGoScan: () => void }) {
  const items = useStore((s) => s.items);
  const selection = useStore((s) => s.selection);
  const select = useStore((s) => s.select);
  const scannedCount = useStore((s) => s.scannedCount);
  const showToast = useStore((s) => s.showToast);
  const prefs = useStore((s) => s.prefs);
  const learn = useStore((s) => s.learn);
  const addFromLink = useStore((s) => s.addFromLink);
  const catalog = useStore((s) => s.catalog);
  const online = useStore((s) => s.status.online);
  const [maxPrice, setMaxPrice] = useState(150);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [colors, setColors] = useState<string[]>([]);
  const [sort, setSort] = useState<'for-you' | 'price-asc' | 'price-desc' | 'unlocks'>('for-you');
  const [linkOpen, setLinkOpen] = useState(false);
  const [link, setLink] = useState({ url: '', name: '', slot: 'top' as Slot, price: '' });

  const [query, setQuery] = useState('');
  const [under50, setUnder50] = useState(false);
  const [styleIdx, setStyleIdx] = useState(0);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [stores, setStores] = useState<string[]>([]);
  const [pairsOnly, setPairsOnly] = useState(false);

  const personalized = scannedCount >= PERSONALIZE_GOAL;
  const q = query.trim().toLowerCase();
  const style = STYLES[styleIdx];
  const extraFilters = stores.length + (pairsOnly ? 1 : 0) + slots.length + colors.length + (maxPrice < 150 ? 1 : 0);

  const closet = useMemo(() => items.filter((i) => i.owned), [items]);
  const shopItems = useMemo(() => items.filter((i) => !i.owned), [items]);
  const colorOptions = useMemo(() => Array.from(new Set(shopItems.map((i) => colorName(i.color)))).sort(), [shopItems]);
  const storeOptions = useMemo(() => Array.from(new Set(shopItems.map((i) => i.store).filter((s): s is string => !!s))).sort(), [shopItems]);
  const selectedProduct = useMemo(
    () => shopItems.find((i) => i.productUrl && Object.values(selection).includes(i.id)) ?? null,
    [shopItems, selection],
  );

  // With the backend, text search runs on the server (name, brand, store, style, colour).
  const [serverHits, setServerHits] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (!online || !catalog || !q) return setServerHits(null);
    let live = true;
    const t = setTimeout(() => {
      api
        .catalog({ q, limit: 500 })
        .then((r) => live && setServerHits(new Set(r.items.map((p) => p.id))))
        .catch(() => live && setServerHits(null));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [online, catalog, q]);

  const results = useMemo(() => {
    let list = shopItems.map((item) => ({ item, ...shopScore(item, closet, prefs), unlocks: outfitsUnlocked(item, closet) }));
    if (under50) list = list.filter((x) => (x.item.price ?? 0) < 50);
    if (maxPrice < 150) list = list.filter((x) => (x.item.price ?? 0) <= maxPrice);
    if (style !== 'any') list = list.filter((x) => x.item.style === style);
    if (stores.length) list = list.filter((x) => stores.includes(x.item.store ?? ''));
    if (slots.length) list = list.filter((x) => slots.includes(x.item.slot));
    if (colors.length) list = list.filter((x) => colors.includes(colorName(x.item.color)));
    if (pairsOnly) list = list.filter((x) => x.goes >= 3);
    if (q) list = list.filter((x) => (serverHits && !x.item.id.startsWith('link-') ? serverHits.has(x.item.id) : matches(x.item, q)));
    const by = {
      'for-you': (a: (typeof list)[0], b: (typeof list)[0]) => b.score - a.score,
      unlocks: (a: (typeof list)[0], b: (typeof list)[0]) => b.unlocks - a.unlocks,
      'price-asc': (a: (typeof list)[0], b: (typeof list)[0]) => (a.item.price ?? 0) - (b.item.price ?? 0),
      'price-desc': (a: (typeof list)[0], b: (typeof list)[0]) => (b.item.price ?? 0) - (a.item.price ?? 0),
    }[sort];
    if (q || personalized || sort !== 'for-you') list.sort(by);
    return list;
  }, [shopItems, closet, prefs, under50, maxPrice, style, stores, slots, colors, pairsOnly, q, personalized, sort, serverHits]);

  // The single purchase that adds the most new outfits to the closet.
  const gap = useMemo(
    () =>
      shopItems
        .filter((i) => !under50 || (i.price ?? 0) < 50)
        .map((item) => ({ item, unlocks: outfitsUnlocked(item, closet) }))
        .sort((a, b) => b.unlocks / Math.max(1, b.item.price ?? 1) - a.unlocks / Math.max(1, a.item.price ?? 1))[0],
    [shopItems, closet, under50],
  );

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

      {gap && gap.unlocks > 0 && !q && (
        <button
          className="gap-card pop"
          onClick={() => {
            select(gap.item.slot, gap.item.id);
            learn(gap.item, 1);
            showToast(`Previewing ${gap.item.name}`);
          }}
        >
          <Swatch item={gap.item} />
          <span>
            <span className="eyebrow">Biggest closet gap</span>
            <strong>{gap.item.name}</strong> · {formatPrice(gap.item)}
            <br />
            <span className="hint">
              Unlocks <b>{gap.unlocks} new outfits</b> with clothes you already own. Tap to preview it on you.
            </span>
          </span>
        </button>
      )}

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
        <select className="chip" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort">
          <option value="for-you">Sort: for you</option>
          <option value="unlocks">Sort: most new outfits</option>
          <option value="price-asc">Sort: price low-high</option>
          <option value="price-desc">Sort: price high-low</option>
        </select>
        <button className={`chip ${linkOpen ? 'on' : ''}`} onClick={() => setLinkOpen(!linkOpen)}>
          + Try on any product link
        </button>
      </div>

      {linkOpen && (
        <form
          className="filter-panel"
          onSubmit={(e) => {
            e.preventDefault();
            if (!/^https:\/\//.test(link.url)) return showToast('Paste the product image link (starts with https://)');
            addFromLink(link.url, link.slot, link.name, Number(link.price) || undefined);
            setLink({ url: '', name: '', slot: link.slot, price: '' });
            setLinkOpen(false);
          }}
        >
          <span className="eyebrow">Paste a product image from any store</span>
          <input className="text-input" placeholder="https://…/product.jpg" value={link.url} onChange={(e) => setLink({ ...link, url: e.target.value })} />
          <div className="chip-row">
            <input className="text-input grow" placeholder="Name (e.g. Linen shirt)" value={link.name} onChange={(e) => setLink({ ...link, name: e.target.value })} />
            <input className="text-input narrow" placeholder="$" inputMode="decimal" value={link.price} onChange={(e) => setLink({ ...link, price: e.target.value })} />
            <select className="chip" value={link.slot} onChange={(e) => setLink({ ...link, slot: e.target.value as Slot })}>
              <option value="top">Top</option>
              <option value="bottom">Bottom</option>
              <option value="shoes">Shoes</option>
              <option value="hat">Hat</option>
              <option value="bag">Bag</option>
            </select>
            <button className="btn primary">Add &amp; preview</button>
          </div>
          <span className="hint">Right-click a product photo → Copy image address. The link must be public.</span>
        </form>
      )}

      {filtersOpen && (
        <div className="filter-panel">
          <span className="eyebrow">Stores</span>
          <div className="chip-row">
            {storeOptions.map((s) => {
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
          <span className="eyebrow">Category</span>
          <div className="chip-row">
            {(['top', 'bottom', 'shoes', 'hat', 'bag'] as Slot[]).map((sl) => {
              const on = slots.includes(sl);
              return (
                <button key={sl} className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => setSlots(on ? slots.filter((x) => x !== sl) : [...slots, sl])}>
                  {sl}
                </button>
              );
            })}
          </div>
          <span className="eyebrow">Colour</span>
          <div className="chip-row">
            {colorOptions.map((c) => {
              const on = colors.includes(c);
              return (
                <button key={c} className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => setColors(on ? colors.filter((x) => x !== c) : [...colors, c])}>
                  {c}
                </button>
              );
            })}
          </div>
          <span className="eyebrow">Max price: {maxPrice >= 150 ? 'any' : `$${maxPrice}`}</span>
          <input type="range" min={10} max={150} step={5} value={maxPrice} onChange={(e) => setMaxPrice(Number(e.target.value))} aria-label="Maximum price" />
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
      <p className="hint catalog-freshness">
        {catalog?.label ?? 'Demo catalogue: illustrative prices, no live links'}
      </p>

      {selectedProduct && (
        <div className="filter-panel product-bar">
          <span>
            <strong>{selectedProduct.name}</strong> · {formatPrice(selectedProduct)}
            {selectedProduct.brand ? ` · ${selectedProduct.brand}` : ''}
            <br />
            <span className="hint">
              {selectedProduct.verifiedAt ? `Price checked ${shortDate(selectedProduct.verifiedAt)}` : 'Demo item'}
              {selectedProduct.sizes?.length ? ` · Sizes ${selectedProduct.sizes.join(', ')}` : ''}
            </span>
          </span>
          <a
            className="btn primary"
            href={selectedProduct.productUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => learn(selectedProduct, 2, 'shop_click')}
          >
            View at {selectedProduct.store ?? 'store'} ↗
          </a>
        </div>
      )}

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
          {results.map(({ item, goes, reason, unlocks }, i) => (
            <ItemCard
              key={item.id}
              item={item}
              index={i}
              selected={selection[item.slot] === item.id}
              onClick={() => {
                select(item.slot, item.id);
                learn(item, 1);
                showToast(`Previewing ${item.name}`);
              }}
            >
              <span className="price">
                {formatPrice(item)} · {item.brand && item.brand !== item.store ? `${item.brand}, ` : ''}
                {item.store}
              </span>
              {showGoes && goes > 0 && <span className="goes-tag">Goes with {goes} of yours</span>}
              {unlocks > 0 && <span className="hint">+{unlocks} outfits</span>}
              {reason && <span className="hint">{reason}</span>}
            </ItemCard>
          ))}
        </div>
      )}
    </div>
  );
}
