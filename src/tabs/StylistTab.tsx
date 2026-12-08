import { useRef, useState } from 'react';
import type { Item, StylistLook } from '../types';
import { useStore } from '../store';
import { aiStyle } from '../api/server';
import { ruleStylist } from '../lib/recs';
import { fileToJpegDataUrl } from '../lib/imaging';
import { Swatch } from '../components/ItemCard';
import { CameraIcon, SparkleIcon } from '../components/icons';

const QUICK = [
  'Daily fit',
  'Windy day',
  'Beach day',
  'Date night',
  'Job interview',
  'Something I haven\'t worn in a while',
  'Rainy day but still cute',
  'Streetwear fit, one new piece under $50',
];

interface Turn {
  prompt: string;
  inspo?: string; // data URL preview (kept only in this session)
  look?: StylistLook;
  error?: string;
}

export function StylistTab({ onGoShop }: { onGoShop: () => void }) {
  const items = useStore((s) => s.items);
  const weather = useStore((s) => s.weather);
  const prefs = useStore((s) => s.prefs);
  const status = useStore((s) => s.status);
  const applyLook = useStore((s) => s.applyLook);
  const saveOutfit = useStore((s) => s.saveOutfit);
  const renderLook = useStore((s) => s.renderLook);
  const avoidRecommendation = useStore((s) => s.avoidRecommendation);
  const avoidAccessory = useStore((s) => s.avoidAccessory);
  const [prompt, setPrompt] = useState('');
  const [anchorItemId, setAnchorItemId] = useState('');
  const [inspo, setInspo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const ask = async (text: string) => {
    if (busy || (!text.trim() && !inspo && !anchorItemId)) return;
    const anchorName = items.find((item) => item.id === anchorItemId)?.name;
    const request = text.trim() || (inspo ? 'Recreate this look with what I own' : 'Build an outfit around ' + (anchorName ?? 'my selected piece'));
    const turn: Turn = { prompt: request, inspo: inspo ?? undefined };
    setTurns((t) => [turn, ...t]);
    setPrompt('');
    setInspo(null);
    setBusy(true);
    const budget = Number(/\$\s?(\d+)/.exec(request)?.[1]) || undefined;
    let look: StylistLook;
    try {
      look = status.ai
        ? await aiStyle({ prompt: request, image: turn.inspo, items, weather, preferences: prefs, budget, anchorItemId: anchorItemId || undefined })
        : ruleStylist(request, items, weather, prefs, anchorItemId || undefined);
      applyLook(look);
    } catch (e) {
      // AI hiccup: answer with the built-in stylist instead of failing.
      look = ruleStylist(text, items, weather, prefs, anchorItemId || undefined);
      applyLook(look);
      turn.error = `AI stylist unavailable (${(e as Error).message}), used quick picks instead.`;
    }
    setTurns((t) => t.map((x) => (x === turn ? { ...turn, look } : x)));
    setBusy(false);
  };

  const byId = (id: string | null) => (id ? items.find((i) => i.id === id) : undefined);

  return (
    <div className="view slide-from-right stylist">
      <div className="row-between">
        <h2 className="view-title">Your stylist</h2>
        <span className={`badge ${status.ai ? 'on' : ''}`} title={status.ai ? `${status.aiProvider ?? 'AI'} is styling you` : 'Add GEMINI_API_KEY to the backend environment for Gemini styling'}>
          {status.ai ? `${status.aiProvider ?? 'AI'} Stylist` : 'Quick picks'}
        </span>
      </div>
      <p className="hint">
        Ask for an occasion, a vibe or a budget, or drop in an inspiration photo. Looks are built from your closet first.
      </p>
      <label className="anchor-field">
        <span className="eyebrow">Build around a piece you own</span>
        <select className="text-input" value={anchorItemId} onChange={(e) => setAnchorItemId(e.target.value)}>
          <option value="">No specific piece — style my wardrobe</option>
          {items.filter((item) => item.owned).map((item) => <option key={item.id} value={item.id}>{item.name} · {item.slot}</option>)}
        </select>
      </label>
      <p className="weather-summary">Today: {weather.tempF}°F · {weather.note}{weather.windMph !== undefined ? ` · wind ${weather.windMph} mph` : ''}{weather.precipitationChance !== undefined ? ` · ${weather.precipitationChance}% rain chance` : ''}</p>

      <form
        className="ask-box"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(prompt);
        }}
      >
        <button type="button" className="icon-btn" aria-label="Add an inspiration photo" onClick={() => fileRef.current?.click()}>
          {inspo ? <img src={inspo} alt="" className="inspo-thumb" /> : <CameraIcon size={20} />}
        </button>
        <input
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={inspo ? 'Recreate this with what I own…' : 'Style me for…'}
          aria-label="Ask the stylist"
        />
        <button className="btn primary" disabled={busy || (!prompt.trim() && !inspo && !anchorItemId)}>
          <SparkleIcon size={18} /> {busy ? 'Styling…' : 'Style me'}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) setInspo(await fileToJpegDataUrl(f));
          }}
        />
      </form>

      <div className="chip-row">
        {QUICK.map((q) => (
          <button key={q} className="chip" disabled={busy} onClick={() => void ask(q)}>
            {q}
          </button>
        ))}
      </div>

      {turns.map((t, idx) => (
        <article key={idx} className="look-card pop">
          <div className="look-q">
            {t.inspo && <img src={t.inspo} alt="Inspiration" className="inspo-big" />}
            <strong>“{t.prompt}”</strong>
          </div>
          {!t.look ? (
            <p className="hint shimmer">Pulling looks from your closet…</p>
          ) : (
            <>
              <p className="look-reply">{t.look.reply}</p>
              {t.error && <p className="hint">{t.error}</p>}
              <div className="look-items">
                {(['top', 'bottom', 'shoes', 'hat', 'bag'] as const)
                  .map((slot) => byId(t.look!.selection[slot]))
                  .filter((i): i is Item => !!i)
                  .map((i) => (
                    <div key={i.id} className="look-item-wrap">
                      <span className="look-item">
                        <Swatch item={i} size="sm" />
                        <span>{i.name}</span>
                        {!i.owned && <span className="goes-tag">${i.price}</span>}
                      </span>
                      <select
                        className="feedback-select"
                        aria-label={`Feedback for ${i.name}`}
                        defaultValue=""
                        onChange={(e) => {
                          const value = e.currentTarget.value as 'item' | 'style' | 'color' | 'type';
                          if (value) avoidRecommendation(i, value);
                          e.currentTarget.value = '';
                        }}
                      >
                        <option value="" disabled>Not for me…</option>
                        <option value="item">Avoid this item</option>
                        <option value="style">Avoid this style</option>
                        <option value="color">Avoid this color</option>
                        <option value="type">Avoid this clothing type</option>
                      </select>
                    </div>
                  ))}
              </div>
              {t.look.inspirationPieces.length > 0 && (
                <ul className="inspo-list">
                  {t.look.inspirationPieces.map((p, k) => {
                    const m = byId(p.matchedId);
                    return (
                      <li key={k}>
                        <span>{p.description}</span>
                        <span className="hint">→ {m ? `${m.name}${m.owned ? ' (yours)' : ` · $${m.price} to buy`}` : 'nothing close yet'}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
              {t.look.shopPicks.length > 0 && (
                <div className="shop-picks">
                  <span className="eyebrow">Worth buying</span>
                  {t.look.shopPicks.map((p) => {
                    const i = byId(p.id);
                    return i ? (
                      <button
                        key={p.id}
                        className="pick-row"
                        onClick={() => useStore.getState().select(i.slot, i.id)}
                        title="Preview it on you"
                      >
                        <Swatch item={i} size="sm" />
                        <span>
                          <strong>{i.name}</strong> · ${i.price} · {i.store}
                          <br />
                          <span className="hint">{p.reason}</span>
                        </span>
                      </button>
                    ) : null;
                  })}
                  <button className="link" onClick={onGoShop}>
                    See more in Shop
                  </button>
                </div>
              )}
              {t.look.accessories.length > 0 && (
                <div className="accessory-picks">
                  <span className="eyebrow">Finish the look · accessories</span>
                  {t.look.accessories.map((a, k) => {
                    const ownedAccessory = byId(a.itemId);
                    return (
                      <div key={k} className="accessory-row">
                        {ownedAccessory && <Swatch item={ownedAccessory} size="sm" />}
                        <div className="accessory-copy">
                          <strong>{a.name}</strong> <span className="hint">· {a.category}</span>
                          <p className="hint">{a.reason}</p>
                        </div>
                        <button className="link" onClick={() => avoidAccessory(a.category)}>Avoid this type</button>
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="look-actions">
                <button className="btn" onClick={() => applyLook(t.look!)}>
                  Wear this
                </button>
                <button className="btn" onClick={() => (applyLook(t.look!), saveOutfit(t.look!.outfitName))}>
                  Save outfit
                </button>
                <button className="btn primary" onClick={() => (applyLook(t.look!), void renderLook())}>
                  <SparkleIcon size={16} /> Try it on
                </button>
              </div>
            </>
          )}
        </article>
      ))}
    </div>
  );
}
