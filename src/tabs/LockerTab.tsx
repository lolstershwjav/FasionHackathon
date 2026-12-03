import { useState } from 'react';
import type { Category, Item, Slot } from '../types';
import { CATEGORIES, CATEGORY_LABEL, CATEGORY_SLOTS, RELATED_SLOT } from '../data';
import { useStore } from '../store';
import { goesWith } from '../lib/color';
import { CATEGORY_ICON, BackIcon, SparkleIcon } from '../components/icons';
import { ItemCard, Swatch } from '../components/ItemCard';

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
  const outfitCount = useStore((s) => s.outfits.length);
  const recommend = useStore((s) => s.recommend);

  return (
    <div className="view slide-from-left">
      <div className="row-between">
        <span className="eyebrow">Choose a category</span>
        <button className="chip" onClick={props.onOutfits}>
          Outfits ({outfitCount})
        </button>
      </div>

      <QuickSwap />

      <div className="tile-grid">
        {CATEGORIES.map((c, i) => {
          const Icon = CATEGORY_ICON[c];
          return (
            <button key={c} className={`tile tile-${c}`} style={{ animationDelay: `${i * 50}ms` }} onClick={() => props.onOpen(c)}>
              <Icon size={52} />
              <span>{CATEGORY_LABEL[c]}</span>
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
  { slot: 'bag', label: 'Bag' },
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
    const idx = ids.indexOf(selection[slot]);
    const next = ids[(idx + delta + ids.length) % ids.length];
    setDir({ ...dir, [slot]: delta });
    setSelection({ ...selection, [slot]: next });
  };

  return (
    <div className="quick-swap" aria-label="Quick swap">
      {SWAP_SLOTS.map(({ slot, label }) => {
        const item = items.find((i) => i.id === selection[slot]);
        return (
          <div key={slot} className="swap-row">
            <button className="swap-arrow" aria-label={`Previous ${label}`} onClick={() => step(slot, -1)}>
              ‹
            </button>
            <div key={selection[slot] ?? 'none'} className={`swap-card ${dir[slot] === -1 ? 'from-left' : 'from-right'}`}>
              {item ? <Swatch item={item} size="sm" /> : <span className="swatch sm empty-swatch" />}
              <span className="swap-text">
                <span className="eyebrow">{label}</span>
                <span className="item-name">{item?.name ?? 'None'}</span>
              </span>
            </div>
            <button className="swap-arrow" aria-label={`Next ${label}`} onClick={() => step(slot, 1)}>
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
  const rendering = useStore((s) => s.rendering);
  const renderStep = useStore((s) => s.renderStep);
  const renderedUrl = useStore((s) => s.renderedUrl);
  const renderError = useStore((s) => s.renderError);
  const renderLook = useStore((s) => s.renderLook);
  const removeItem = useStore((s) => s.removeItem);
  const [editing, setEditing] = useState(false);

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
          <button className={`chip ${editing ? 'on' : ''}`} onClick={() => setEditing(!editing)}>
            {editing ? 'Done' : 'Edit'}
          </button>
          <button className="chip" onClick={onBack}>
            <BackIcon size={16} /> All categories
          </button>
        </span>
      </div>
      {editing && <p className="hint">Tap a piece to remove it from your closet.</p>}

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
              onClick={() => (editing ? confirm(`Remove ${item.name} from your closet?`) && removeItem(item.id) : select(item.slot, item.id))}
              label={cat === 'acc' ? (item.slot === 'shoes' ? 'Shoes' : 'Bag') : undefined}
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

      <button className="btn primary big" disabled={rendering} onClick={() => void renderLook()}>
        <SparkleIcon size={20} />
        {rendering ? renderStep ?? 'Rendering…' : renderedUrl ? 'Rendered. Try again?' : 'Try this look'}
      </button>
      <p className="hint">{renderError ?? 'Uses 1 try-on credit. The preview on the left is free.'}</p>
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
          <button
            key={o.id}
            className="outfit-card"
            style={{ animationDelay: `${i * 40}ms` }}
            onClick={() => applyOutfit(o.id)}
          >
            <span className="outfit-bars">
              <span style={{ background: colorOf(o.selection.top) }} />
              <span style={{ background: colorOf(o.selection.bottom) }} />
              <span style={{ background: colorOf(o.selection.shoes) }} />
            </span>
            <span className="item-name">{o.name}</span>
            <span className="item-meta">
              Tap to wear ·{' '}
              <span
                role="button"
                tabIndex={0}
                className="link"
                onClick={(e) => {
                  e.stopPropagation();
                  deleteOutfit(o.id);
                }}
              >
                delete
              </span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
