import { useState } from 'react';
import type { Category, Item, Slot } from '../types';
import { CATEGORIES, CATEGORY_LABEL, CATEGORY_SLOTS, RELATED_SLOT, isStarterPiece } from '../data';
import { useStore } from '../store';
import { goesWith } from '../lib/color';
import { CATEGORY_ICON, BackIcon, SparkleIcon } from '../components/icons';
import { ItemEditor } from '../components/ItemEditor';
import { wardrobeMatches } from '../lib/wardrobeSearch';
import { ItemCard, Swatch } from '../components/ItemCard';
import { StylePiece } from '../components/StylePiece';
import { TEST_LOCKER_COUNTS } from '../testLocker';

type View = { kind: 'home' } | { kind: 'category'; cat: Category } | { kind: 'outfits' };

export function LockerTab() {
  const [view, setView] = useState<View>({ kind: 'home' });
  const [message, setMessage] = useState('');
  const home = () => setView({ kind: 'home' });

  if (view.kind === 'category')
    return <CategoryView cat={view.cat} onCat={(cat) => setView({ kind: 'category', cat })} onBack={home} />;
  if (view.kind === 'outfits') return <OutfitsView onBack={home} />;
  return (
    <CategoryHome
      message={message}
      onMessage={setMessage}
      onOpen={(cat) => setView({ kind: 'category', cat })}
      onOutfits={() => setView({ kind: 'outfits' })}
    />
  );
}

/* ---------- 5.1 Home ---------- */

function CategoryHome(props: {
  message: string;
  onMessage: (m: string) => void;
  onOpen: (c: Category) => void;
  onOutfits: () => void;
}) {
  const [query, setQuery] = useState('');
  const items = useStore((s) => s.items);
  const select = useStore((s) => s.select);
  const selection = useStore((s) => s.selection);
  const owned = items.filter((item) => item.owned);
  const starter = owned.filter((item) => isStarterPiece(item) && item.imageUrl);
  const matches = query.trim() ? owned.filter((item) => wardrobeMatches(item, query)) : [];
  const outfitCount = useStore((s) => s.outfits.length);
  const recommend = useStore((s) => s.recommend);

  return (
    <div className="view slide-from-left">
      <div className="row-between">
        <span className="eyebrow">{owned.length >= TEST_LOCKER_COUNTS.total ? `Default test locker · ${TEST_LOCKER_COUNTS.total} pieces` : `Your wardrobe · ${owned.length} pieces`}</span>
        <button className="chip" onClick={props.onOutfits}>
          Outfits ({outfitCount})
        </button>
      </div>

      <StylePiece wardrobe={owned} />
      <input type="search" className="text-input" aria-label="Search wardrobe" placeholder="Search wardrobe, e.g. black shirts or under $50" value={query} onChange={(event) => setQuery(event.target.value)} />
      {query.trim() && (
        matches.length ? <div className="item-grid">{matches.map((item, index) =>
          <ItemCard key={item.id} item={item} index={index} onClick={() => select(item.slot, item.id)} selected={false} />)}</div>
          : <p className="hint" role="status">No matching pieces.</p>
      )}
      {!query.trim() && starter.length > 0 && (
        <section aria-labelledby="starter-heading" className="starter-wardrobe">
          <header>
            <h2 id="starter-heading" className="view-title">Sample garments</h2>
            <p className="hint">Pick a top and a bottom to try on, or <a href="#scan">scan your own</a>. These are generated garment images.</p>
          </header>
          <div className="starter-grid">
            {starter.map((item, index) => (
              <ItemCard key={item.id} item={item} index={index} selected={selection[item.slot] === item.id}
                onClick={() => select(item.slot, item.id)} label={item.slot === 'top' ? 'Top' : 'Bottom'} />
            ))}
          </div>
        </section>
      )}
      {!query.trim() && <QuickSwap />}
      {!owned.length && <p className="hint">Your wardrobe is empty. <a href="#scan">Scan your first piece</a>.</p>}

      <div className="tile-grid">
        {CATEGORIES.map((c, i) => {
          const Icon = CATEGORY_ICON[c];
          return (
            <button key={c} className={`tile tile-${c}`} style={{ animationDelay: `${i * 50}ms` }} onClick={() => props.onOpen(c)}>
              <Icon size={52} />
              <span>{CATEGORY_LABEL[c]}</span>
              <small className="tile-count">{owned.filter((item) => CATEGORY_SLOTS[c].includes(item.slot)).length} pieces</small>
            </button>
          );
        })}
      </div>

      <p className="recommend-msg" aria-live="polite">
        {props.message || "Not sure? Recommend picks a look for today's weather."}
      </p>
      <button className="btn primary big" onClick={() => props.onMessage(recommend())}>
        <SparkleIcon size={22} />
        Recommend
      </button>
    </div>
  );
}

/* ---------- Quick swap carousel: flip through each slot, the preview updates live ---------- */

const SWAP_SLOTS: { slot: Slot; label: string }[] = [
  { slot: 'hat', label: 'Head' },
  { slot: 'top', label: 'Top' },
  { slot: 'bottom', label: 'Bottom' },
  { slot: 'shoes', label: 'Shoes' },
  { slot: 'bag', label: 'Accessory' },
];

function QuickSwap() {
  const items = useStore((s) => s.items);
  const selection = useStore((s) => s.selection);
  const setSelection = useStore((s) => s.setSelection);
  const [dir, setDir] = useState<Record<string, 1 | -1>>({});

  const step = (slot: Slot, delta: 1 | -1) => {
    const list = items.filter((i) => i.owned && i.slot === slot);
    const optional = slot === 'hat' || slot === 'bag';
    const ids: (string | null)[] = optional ? [null, ...list.map((i) => i.id)] : list.map((i) => i.id);
    if (!ids.length) return;
    const idx = ids.indexOf(selection[slot]);
    const next = ids[idx < 0 ? (delta === 1 ? 0 : ids.length - 1) : (idx + delta + ids.length) % ids.length];
    setDir({ ...dir, [slot]: delta });
    setSelection({ ...selection, [slot]: next });
  };

  return (
    <div className="quick-swap" aria-label="Quick swap">
      {SWAP_SLOTS.map(({ slot, label }) => {
        const item = items.find((i) => i.id === selection[slot]);
        const available = items.filter((entry) => entry.owned && entry.slot === slot).length;
        return (
          <div key={slot} className="swap-row">
            <button className="swap-arrow" disabled={!available} aria-label={`Previous ${label}`} onClick={() => step(slot, -1)}>
              ‹
            </button>
            <div key={selection[slot] ?? 'none'} className={`swap-card ${dir[slot] === -1 ? 'from-left' : 'from-right'}`}>
              {item ? <Swatch item={item} size="sm" /> : <span className="swatch sm empty-swatch" />}
              <span className="swap-text">
                <span className="eyebrow">{label}</span>
                <span className="item-name">{item?.name ?? 'None'}</span>
              </span>
            </div>
            <button className="swap-arrow" disabled={!available} aria-label={`Next ${label}`} onClick={() => step(slot, 1)}>
              ›
            </button>
          </div>
        );
      })}
    </div>
  );
}

/* ---------- 5.2 Category ---------- */

function CategoryView({ cat, onCat, onBack }: { cat: Category; onCat: (c: Category) => void; onBack: () => void }) {
  const items = useStore((s) => s.items);
  const selection = useStore((s) => s.selection);
  const select = useStore((s) => s.select);
  const removeItem = useStore((s) => s.removeItem);
  const updateItem = useStore((s) => s.updateItem);
  const [editing, setEditing] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const editItem = items.find((item) => item.id === editId);

  const slots = CATEGORY_SLOTS[cat];
  const list = items.filter((i) => i.owned && slots.includes(i.slot));

  // "Try these with it": items from the related slot that pair with what's selected here.
  const anchorId = slots.map((s) => selection[s]).find(Boolean) ?? null;
  const anchor = items.find((i) => i.id === anchorId);
  const relSlot = RELATED_SLOT[cat];
  const suggestions: Item[] = items
    .filter((i) => i.owned && i.slot === relSlot && i.id !== selection[relSlot])
    .sort((a, b) => {
      const ga = anchor && goesWith(anchor, a) ? 1 : 0;
      const gb = anchor && goesWith(anchor, b) ? 1 : 0;
      return gb - ga || b.wears - a.wears;
    })
    .slice(0, 3);

  return (
    <div className="view slide-from-right" key={cat}>
      <div className="row-between">
        <h2 className="view-title">{CATEGORY_LABEL[cat]}</h2>
        <span className="chip-row">
          <button className={`chip ${editing ? 'on' : ''}`} onClick={() => { setEditing(!editing); setEditId(null); }}>
            {editing ? 'Done' : 'Edit'}
          </button>
          <button className="chip" onClick={onBack}>
            <BackIcon size={16} /> All categories
          </button>
        </span>
      </div>
      {editing && <p className="hint">Select a piece to edit its details.</p>}

      {editing && editItem && <ItemEditor key={editItem.id} item={editItem}
        onSave={(item) => { updateItem(item); setEditId(null); }}
        onRemove={() => { removeItem(editItem.id); setEditId(null); }} onClose={() => setEditId(null)} />}
      {!list.length && <p className="hint">No pieces here yet. <a href="#scan">Add a piece</a>.</p>}
      <div className="cat-body">
        <div className="rail" role="tablist" aria-label="Categories">
          {CATEGORIES.map((c) => {
            const Icon = CATEGORY_ICON[c];
            return (
              <button
                key={c}
                role="tab"
                aria-selected={c === cat}
                aria-label={CATEGORY_LABEL[c]}
                title={CATEGORY_LABEL[c]}
                className={`rail-btn tile-${c} ${c === cat ? 'active' : ''}`}
                onClick={() => onCat(c)}
              >
                <Icon size={24} />
              </button>
            );
          })}
        </div>

        <div className="item-grid">
          {list.map((item, i) => (
            <ItemCard
              key={item.id}
              item={item}
              index={i}
              selected={selection[item.slot] === item.id}
              onClick={() => (editing ? setEditId(item.id) : select(item.slot, item.id))}
              label={cat === 'acc' ? (item.slot === 'shoes' ? 'Shoes' : 'Accessory') : undefined}
            />
          ))}
        </div>
      </div>

      <div className="suggest">
        <span className="eyebrow">Try these with it</span>
        <div className="suggest-row">
          {suggestions.map((s) => (
            <button key={s.id} className="chip suggest-chip" onClick={() => select(s.slot, s.id)}>
              <span className="color-dot" style={{ background: s.color }} />
              {s.name}
            </button>
          ))}
        </div>
      </div>

    </div>
  );
}

/* ---------- 5.3 Outfits ---------- */

function OutfitsView({ onBack }: { onBack: () => void }) {
  const outfits = useStore((s) => s.outfits);
  const items = useStore((s) => s.items);
  const applyOutfit = useStore((s) => s.applyOutfit);
  const deleteOutfit = useStore((s) => s.deleteOutfit);
  const colorOf = (id: string | null) => items.find((i) => i.id === id)?.color ?? 'var(--base-layer)';

  return (
    <div className="view slide-from-right">
      <div className="row-between">
        <h2 className="view-title">Saved outfits</h2>
        <button className="chip" onClick={onBack}>
          <BackIcon size={16} /> All categories
        </button>
      </div>
      <div className="outfit-grid">
        {outfits.map((o, i) => (
          <div key={o.id} className="outfit-entry" style={{ animationDelay: `${i * 40}ms` }}>
            <button className="outfit-card" onClick={() => applyOutfit(o.id)}>
              <span className="outfit-bars">
                <span style={{ background: colorOf(o.selection.top) }} />
                <span style={{ background: colorOf(o.selection.bottom) }} />
                <span style={{ background: colorOf(o.selection.shoes) }} />
              </span>
              <span className="item-name">{o.name}</span>
            </button>
            <button className="link" aria-label={`Delete ${o.name}`} onClick={() => deleteOutfit(o.id)}>Delete</button>
          </div>
        ))}
      </div>
    </div>
  );
}
