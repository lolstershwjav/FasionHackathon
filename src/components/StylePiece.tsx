import { useState } from 'react';
import { SIMULATED } from '../api/tryon';
import { isUnderused, sameSelection, suggestPieceLooks } from '../lib/stylePiece';
import { useStore } from '../store';
import type { Item } from '../types';
import { Swatch } from './ItemCard';

export function StylePiece({ wardrobe }: { wardrobe: Item[] }) {
  const [pieceId, setPieceId] = useState('');
  const rendering = useStore((state) => state.rendering);
  const renderStep = useStore((state) => state.renderStep);
  const renderError = useStore((state) => state.renderError);
  const comparisons = useStore((state) => state.comparisons);
  const live = useStore((state) => state.status.tryon);
  const compare = useStore((state) => state.compareSelection);

  if (!wardrobe.length) return null;
  const now = Date.now();
  const underused = wardrobe.filter((item) => isUnderused(item, now))
    .sort((a, b) => a.wears - b.wears).slice(0, 4);
  const anchor = wardrobe.find((item) => item.id === pieceId);
  const looks = anchor ? suggestPieceLooks(anchor, wardrobe) : [];
  const names = new Map(wardrobe.map((piece) => [piece.id, piece]));
  const full = comparisons.length >= 3;
  const hasDistinctRender = looks.length < 2 || looks[0].top !== looks[1].top || looks[0].bottom !== looks[1].bottom;
  const countAdded = looks.filter((selection) => comparisons.some((look) => sameSelection(look.selection, selection))).length;

  return (
    <details className="style-piece">
      <summary>Style this piece</summary>
      <label className="style-piece-picker">
        Start with a piece you own
        <select className="text-input" value={anchor?.id ?? ''} onChange={(event) => setPieceId(event.target.value)}>
          <option value="">Choose a garment or accessory</option>
          {wardrobe.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      {underused.length > 0 && (
        <div className="style-piece-suggestions">
          <p className="hint">Give these underused pieces another wear</p>
          <div className="chip-row">
            {underused.map((item) => (
              <button key={item.id} className="chip" aria-pressed={anchor?.id === item.id} onClick={() => setPieceId(item.id)}>
                {item.name}
              </button>
            ))}
          </div>
        </div>
      )}
      {anchor && (
        <>
          <p className="hint">
            {looks.length === 1 && 'One look with this piece is available. Add more wardrobe pieces for another option. '}
            {live && hasDistinctRender && 'Add your photo in the preview before a Clothsy try-on. Each new garment render may use a credit.'}
            {!hasDistinctRender && 'These looks vary by accessories. Use the outfit previews to compare the differences.'}
          </p>
          <div className="style-piece-grid">
            {looks.map((selection, index) => {
              const pieces = Object.values(selection).flatMap((id) => {
                const piece = id ? names.get(id) : undefined;
                return piece ? [piece] : [];
              });
              const canRender = live && hasDistinctRender && pieces.some((piece) => piece.imageUrl && ['top', 'bottom'].includes(piece.slot));
              const existing = comparisons.filter((look) => sameSelection(look.selection, selection));
              const hasLiveLook = existing.some((look) => look.url !== SIMULATED);
              const hasPreview = existing.some((look) => look.url === SIMULATED);
              return (
                <section className="style-piece-look" key={index} aria-label={`Suggested look ${index + 1}`}>
                  <h3>Look {index + 1}</h3>
                  <ul>
                    {pieces.map((piece) => (
                      <li key={piece.id}><Swatch item={piece} size="sm" /> <span>{piece.name}</span></li>
                    ))}
                  </ul>
                  {canRender && (
                    <button className="btn primary" disabled={rendering || full || hasLiveLook} onClick={() => void compare(selection, false)}>
                      {hasLiveLook ? 'Try-on added' : 'Try on and compare'}
                    </button>
                  )}
                  <button className="btn" disabled={rendering || full || hasPreview || hasLiveLook} onClick={() => void compare(selection, true)}>
                    {hasPreview ? 'Preview added' : 'Add free preview'}
                  </button>
                </section>
              );
            })}
          </div>
          {rendering && renderStep && <p className="hint" role="status">{renderStep}</p>}
          {renderError && <p className="hint">{renderError}</p>}
          {full && <p className="hint">Remove a look in Compare looks to make room.</p>}
          {countAdded > 0 && <button className="btn" onClick={() => document.getElementById('look-comparisons')?.focus()}>
            Go to comparison
          </button>}
        </>
      )}
    </details>
  );
}
