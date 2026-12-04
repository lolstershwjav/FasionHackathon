import { useState } from 'react';
import type { Item, Slot } from '../types';
import { colorName } from '../lib/color';

const categories: Record<Slot, string> = { top: 'Top', bottom: 'Bottom', shoes: 'Shoes', hat: 'Headwear', bag: 'Bag' };

export function ItemEditor({ item, onSave, onRemove, onClose }: {
  item: Item;
  onSave: (item: Item) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(item);
  const [price, setPrice] = useState(item.price?.toString() ?? '');
  const setField = <K extends keyof Item>(key: K, value: Item[K]) => setDraft({ ...draft, [key]: value });

  return (
    <form className="item-editor" onSubmit={(event) => {
      event.preventDefault();
      if (!draft.name.trim()) return;
      onSave({ ...draft, name: draft.name.trim(), price: price === '' ? undefined : Number(price) });
    }}>
      <h3>Edit {item.name}</h3>
      <div className="fields">
        <label>Name<input className="text-input" required maxLength={80} value={draft.name} onChange={(event) => setField('name', event.target.value)} /></label>
        <label>Category<select className="text-input" value={draft.slot} onChange={(event) => setField('slot', event.target.value as Slot)}>
          {Object.entries(categories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>Color<input className="text-input color-input" type="color" value={draft.color} onChange={(event) =>
          setDraft({ ...draft, color: event.target.value, colorName: colorName(event.target.value) })} /></label>
        <label>Pattern<input className="text-input" maxLength={40} value={draft.pattern ?? ''} onChange={(event) => setField('pattern', event.target.value)} /></label>
        <label>Season<input className="text-input" maxLength={40} value={draft.season ?? ''} onChange={(event) => setField('season', event.target.value)} /></label>
        <label>Style<input className="text-input" maxLength={40} value={draft.style ?? ''} onChange={(event) => setField('style', event.target.value)} /></label>
        <label>Warmth<select className="text-input" value={draft.warmth ?? ''} onChange={(event) =>
          setField('warmth', event.target.value === '' ? undefined : Number(event.target.value))}>
          <option value="">Unspecified</option><option value="0">Light</option><option value="1">Moderate</option>
          <option value="2">Warm</option><option value="3">Heavy</option>
        </select></label>
        <label>Purchase price ($)<input className="text-input" type="number" min="0" step="0.01" value={price} onChange={(event) => setPrice(event.target.value)} /></label>
      </div>
      <div className="chip-row">
        <button className="btn primary" type="submit">Save changes</button>
        <button className="btn" type="button" onClick={onClose}>Cancel</button>
        <button className="btn danger" type="button" onClick={() => {
          if (window.confirm(`Remove ${item.name} from your wardrobe?`)) onRemove();
        }}>Remove</button>
      </div>
    </form>
  );
}
