/** Live weather from Open-Meteo (free, no key). Falls back to the stand-in weather on any failure. */
import type { Climate, Weather } from '../types';

const CODE_NOTE: [number, string, Weather['condition']][] = [
  [0, 'clear skies', 'sun'],
  [3, 'cloudy', 'cloud'],
  [48, 'foggy', 'cloud'],
  [57, 'drizzle', 'rain'],
  [67, 'rain', 'rain'],
  [77, 'snow', 'snow'],
  [82, 'showers', 'rain'],
  [86, 'snow showers', 'snow'],
  [99, 'thunderstorms', 'rain'],
];

function describe(code: number): { note: string; condition: Weather['condition'] } {
  const hit = CODE_NOTE.find(([max]) => code <= max) ?? CODE_NOTE[CODE_NOTE.length - 1];
  return { note: hit[1], condition: hit[2] };
}

export const climateFor = (tempF: number): Climate => (tempF >= 75 ? 'hot' : tempF <= 45 ? 'cold' : 'mild');

async function forecast(lat: number, lon: number, days = 1) {
  const u =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}` +
    `&current=temperature_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max` +
    `&temperature_unit=fahrenheit&wind_speed_unit=mph&forecast_days=${Math.min(16, Math.max(1, days))}&timezone=auto`;
  const r = await fetch(u, { signal: AbortSignal.timeout(7000) });
  if (!r.ok) throw new Error('weather');
  return r.json();
}

export async function fetchLocalWeather(): Promise<Weather | null> {
  if (!navigator.geolocation) return null;
  try {
    const pos = await new Promise<GeolocationPosition>((res, rej) =>
      navigator.geolocation.getCurrentPosition(res, rej, { timeout: 8000, maximumAge: 3600e3 }),
    );
    const j = await forecast(pos.coords.latitude, pos.coords.longitude);
    const d = describe(j.current.weather_code);
    return { tempF: Math.round(j.current.temperature_2m), ...d, windMph: Math.round(j.current.wind_speed_10m ?? 0), precipitationChance: j.daily?.precipitation_probability_max?.[0] ?? undefined };
  } catch {
    return null;
  }
}

export interface TripForecast {
  name: string;
  highF: number;
  lowF: number;
  rainyDays: number;
  daysCovered: number;
  note: string;
  climate: Climate;
}

/** Look up any city and summarise the next `days` of weather there. */
export async function tripForecast(city: string, days: number): Promise<TripForecast | null> {
  try {
    const g = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(city)}`, { signal: AbortSignal.timeout(7000) }).then((r) => r.json());
    const place = g.results?.[0];
    if (!place) return null;
    const j = await forecast(place.latitude, place.longitude, days);
    const highs: number[] = j.daily.temperature_2m_max;
    const lows: number[] = j.daily.temperature_2m_min;
    const rain: number[] = j.daily.precipitation_probability_max ?? [];
    const validHighs = highs.filter((value) => Number.isFinite(value));
    const validLows = lows.filter((value) => Number.isFinite(value));
    if (!validHighs.length || !validLows.length) return null;
    const highF = Math.round(Math.max(...validHighs));
    const lowF = Math.round(Math.min(...validLows));
    const rainyDays = rain.filter((p) => p >= 50).length;
    return {
      name: `${place.name}${place.country_code ? `, ${place.country_code}` : ''}`,
      highF,
      lowF,
      rainyDays,
      daysCovered: Math.min(validHighs.length, validLows.length),
      note: rainyDays ? `${rainyDays} rainy day${rainyDays > 1 ? 's' : ''}` : describe(j.daily.weather_code[0]).note,
      climate: climateFor((highF + lowF) / 2 + 5),
    };
  } catch {
    return null;
  }
}
