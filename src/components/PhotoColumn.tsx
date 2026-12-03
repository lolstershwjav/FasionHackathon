import { useStore } from '../store';
import { PhotoPreview } from './PhotoPreview';
import { SaveIcon, ShuffleIcon, SunIcon, UmbrellaIcon } from './icons';

export function PhotoColumn() {
  const weather = useStore((s) => s.weather);
  const shuffle = useStore((s) => s.shuffle);
  const saveOutfit = useStore((s) => s.saveOutfit);
  const logWear = useStore((s) => s.logWear);
  const status = useStore((s) => s.status);

  return (
    <aside className="photo-col">
      <PhotoPreview />
      <div className="photo-side">
        <div className="weather-chip" title="Today's weather">
          {weather.condition === 'rain' || weather.condition === 'snow' ? <UmbrellaIcon size={16} /> : <SunIcon size={16} />}
          <span>
            {weather.tempF}°F, {weather.note}
          </span>
        </div>
        <div className="photo-actions three">
          <button className="btn" onClick={shuffle} title="Random outfit where the colours go together">
            <ShuffleIcon size={18} />
            Shuffle
          </button>
          <button className="btn" onClick={() => saveOutfit()} title="Save this outfit">
            <SaveIcon size={18} />
            Save
          </button>
          <button className="btn primary" onClick={logWear} title="Log that you wore this today (feeds Wear Stats)">
            ✓ Wore it
          </button>
        </div>
        <span className="hint status-line">
          Try-on: {status.tryon ? 'live (Clothsy)' : 'simulated'} · Stylist: {status.ai ? 'AI' : 'quick picks'}
          {!status.online && ' · server offline'}
        </span>
      </div>
    </aside>
  );
}
