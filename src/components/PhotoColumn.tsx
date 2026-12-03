import { useStore } from '../store';
import { PhotoPreview } from './PhotoPreview';
import { SaveIcon, ShuffleIcon, SunIcon, UmbrellaIcon } from './icons';

export function PhotoColumn() {
  const weather = useStore((s) => s.weather);
  const shuffle = useStore((s) => s.shuffle);
  const saveOutfit = useStore((s) => s.saveOutfit);

  return (
    <aside className="photo-col">
      <PhotoPreview />
      <div className="photo-side">
        <div className="weather-chip" title="Today's weather">
          {weather.condition === 'rain' ? <UmbrellaIcon size={16} /> : <SunIcon size={16} />}
          <span>
            {weather.tempF}°F, {weather.note}
          </span>
        </div>
        <div className="photo-actions">
          <button className="btn" onClick={shuffle} title="Randomize shirt, pants and shoes">
            <ShuffleIcon size={18} />
            Shuffle
          </button>
          <button className="btn primary" onClick={saveOutfit} title="Save this outfit">
            <SaveIcon size={18} />
            Save
          </button>
        </div>
      </div>
    </aside>
  );
}
