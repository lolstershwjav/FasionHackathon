import type { CSSProperties, ReactNode } from 'react';
import type { Item } from '../types';
import { RARITY_LABEL } from '../data';

interface Props {
  item: Item;
  selected: boolean;
  onClick: () => void;
  label?: string; // defaults to the rarity label
  index?: number; // for staggered entrance animation
  children?: ReactNode; // extra lines (price, tags)
}

export function Swatch({ item, size }: { item: Item; size?: 'sm' }) {
  if (item.imageUrl)
    return (
      <img
        className={`swatch photo ${size ?? ''}`}
        src={item.imageUrl}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer" // many shops block hotlinks that send a referrer
        style={{ '--c': item.color } as CSSProperties}
      />
    );
  return (
    <span
      className={`swatch ${size ?? ''} ${item.pattern === 'Striped' ? 'striped' : ''}`}
      style={{ '--c': item.color } as CSSProperties}
    />
  );
}

export function ItemCard({ item, selected, onClick, label, index = 0, children }: Props) {
  return (
    <button
      className={`item-card rarity-${item.rarity} ${selected ? 'selected' : ''}`}
      onClick={onClick}
      aria-pressed={selected}
      style={{ '--i': index } as CSSProperties}
    >
      <Swatch item={item} />
      <span className="item-name">{item.name}</span>
      <span className="item-meta">
        <span className="rarity-dot" />
        {label ?? RARITY_LABEL[item.rarity]}
      </span>
      {children}
    </button>
  );
}
