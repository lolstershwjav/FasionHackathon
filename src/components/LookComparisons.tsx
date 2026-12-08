import { useState } from 'react';
import { useStore } from '../store';
import { SIMULATED } from '../api/tryon';
import { Swatch } from './ItemCard';

export function LookComparisons() {
  const [preferred, setPreferred] = useState<string | null>(null);
  const items = useStore((state) => state.items);
  const result = useStore((state) => state.result);
  const looks = useStore((state) => state.comparisons);
  const add = useStore((state) => state.addComparison);
  const remove = useStore((state) => state.removeComparison);
  const save = useStore((state) => state.saveSelection);
  const choice = looks.find((look) => look.id === preferred);

  return (
    <>
      {result && <button className="btn" onClick={add} disabled={looks.length >= 3 || looks.some((look) => look.id === result.id)}>Add to comparison ({looks.length}/3)</button>}
      {looks.length > 0 && <fieldset className="comparisons" id="look-comparisons" tabIndex={-1}>
        <legend>Compare looks</legend>
        <div className="comparison-grid">
          {looks.map((look, index) => (
            <div key={look.id} className="comparison-card">
              <label>
                {look.url === SIMULATED ? (
                  <span className="chip-row">{Object.values(look.selection).map((id) => {
                    const item = items.find((entry) => entry.id === id);
                    return item ? <Swatch key={item.id} item={item} size="sm" /> : null;
                  })}</span>
                ) : <img src={look.url} alt={`AI-generated look ${index + 1}`} />}
                <small>{look.url === SIMULATED ? 'Simulated' : 'AI-generated'}</small>
                <small>{Object.values(look.selection).map((id) => items.find((item) => item.id === id)?.name).filter(Boolean).join(' · ')}</small>
                <span><input type="radio" name="preferred-look" checked={preferred === look.id} onChange={() => setPreferred(look.id)} /> Look {index + 1}</span>
              </label>
              <button className="link" aria-label={`Remove look ${index + 1}`} onClick={() => remove(look.id)}>Remove</button>
            </div>
          ))}
        </div>
        <button className="btn" disabled={!choice} onClick={() => choice && save(choice.selection)}>Save preferred outfit</button>
      </fieldset>}
    </>
  );
}
