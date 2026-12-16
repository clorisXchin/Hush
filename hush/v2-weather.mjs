// Hourly cloud cover for the Brickfields shadow estimate.
// Open-Meteo's free forecast endpoint provides hourly cloud_cover in local timezone.
const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast?latitude=3.1312&longitude=101.6862'
  + '&hourly=cloud_cover&timezone=Asia%2FKuala_Lumpur&forecast_days=1&past_days=1';

let cached = null;
let cachedAt = 0;

export async function loadCloudCover(fetcher = fetch) {
  if (cached && Date.now() - cachedAt < 30 * 60 * 1000) return cached;
  const response = await fetcher(WEATHER_URL, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Weather service returned ${response.status}`);
  const data = await response.json();
  const times = data?.hourly?.time;
  const cover = data?.hourly?.cloud_cover;
  if (!Array.isArray(times) || !Array.isArray(cover) || times.length !== cover.length || !times.length)
    throw new Error('Weather data is incomplete');
  cached = new Map(times.map((time, index) => [time, Number.isFinite(cover[index]) ? cover[index] : null]));
  cachedAt = Date.now();
  return cached;
}

export function localHourKey(hour, date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const part = type => parts.find(item => item.type === type).value;
  const keyDate = `${part('year')}-${part('month')}-${part('day')}`;
  return `${keyDate}T${String(Math.max(0, Math.min(23, Math.round(hour)))).padStart(2, '0')}:00`;
}

export function cloudCoverAt(hour, values) {
  if (!(values instanceof Map)) return null;
  const value = values.get(localHourKey(hour));
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null;
}
