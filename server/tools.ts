import { piTool } from './pi.ts'

/** Something an agent can do besides talk. Add new ones to TOOLS and name them in agent.json. */
export interface Tool {
  name: string
  description: string
  parameters: object
  /** Returns text for the model, plus an optional notice to show the person */
  run(args: Record<string, unknown>, signal: AbortSignal): Promise<string | { text: string; notice: string }>
}

/** The first connection after a quiet spell sometimes stalls, so try again rather than wait. */
async function getJson(url: string, signal: AbortSignal) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) })
      if (!res.ok) throw new Error(`the weather service returned ${res.status}`)
      return await res.json()
    } catch (err) {
      if (signal.aborted || attempt === 3) throw err
    }
  }
}

interface Place {
  name: string
  admin1?: string
  country?: string
  latitude: number
  longitude: number
}

/** The service only searches by town name, so "Cork, Ireland" uses the second part to pick a match. */
async function findPlace(query: string, signal: AbortSignal): Promise<Place | undefined> {
  const [town, ...rest] = query.split(',').map((part) => part.trim())
  const url = `https://geocoding-api.open-meteo.com/v1/search?count=10&language=en&name=${encodeURIComponent(town)}`
  const places: Place[] = (await getJson(url, signal)).results ?? []
  const area = rest.join(' ').toLowerCase()
  const inArea = (p: Place) => [p.admin1, p.country].some((a) => a && area.includes(a.toLowerCase()))
  return (area && places.find(inArea)) || places[0]
}

const SKY: [number, string][] = [
  [0, 'clear'], [1, 'mostly clear'], [2, 'partly cloudy'], [3, 'overcast'], [48, 'fog'], [57, 'drizzle'], [67, 'rain'],
  [77, 'snow'], [82, 'rain showers'], [86, 'snow showers'], [99, 'thunderstorm'],
]
const sky = (code: number) => SKY.find(([max]) => code <= max)?.[1] ?? 'unknown'

const weather: Tool = {
  name: 'get_weather',
  description: 'Gets the current weather, the next 24 hours and a seven day forecast for a town.',
  parameters: {
    type: 'object',
    properties: { place: { type: 'string', description: 'Town or city, ideally with its country, such as "Cork, Ireland"' } },
    required: ['place'],
  },
  async run(args, signal) {
    const query = String(args.place ?? '').trim()
    if (!query) return 'No town was given. Ask which town to look up.'
    const place = await findPlace(query, signal)
    if (!place) return `No town called "${query}" was found. Ask the person to check the spelling or name a larger town nearby.`

    const params = new URLSearchParams({
      latitude: String(place.latitude),
      longitude: String(place.longitude),
      timezone: 'auto',
      forecast_days: '7',
      forecast_hours: '24',
      current: 'temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m',
      hourly: 'temperature_2m,precipitation_probability,precipitation,weather_code,wind_speed_10m',
      daily:
        'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_gusts_10m_max,sunrise,sunset',
    })
    const { current: c, hourly: h, daily: d } = await getJson(`https://api.open-meteo.com/v1/forecast?${params}`, signal)

    const hours = h.time.flatMap((time: string, i: number) =>
      i % 2 === 0
        ? [`${time.replace('T', ' ')}: ${sky(h.weather_code[i])}, ${h.temperature_2m[i]}C, rain chance ${h.precipitation_probability[i]}%, ${h.precipitation[i]}mm, wind ${h.wind_speed_10m[i]}km/h`]
        : [],
    )
    const days = d.time.map((date: string, i: number) => {
      const weekday = new Date(`${date}T12:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })
      return `${weekday} ${date}: ${sky(d.weather_code[i])}, ${d.temperature_2m_min[i]} to ${d.temperature_2m_max[i]}C, rain chance ${d.precipitation_probability_max[i]}%, ${d.precipitation_sum[i]}mm, gusts ${d.wind_gusts_10m_max[i]}km/h, sun ${d.sunrise[i].slice(11)} to ${d.sunset[i].slice(11)}`
    })
    return [
      `Weather for ${[place.name, place.admin1, place.country].filter(Boolean).join(', ')}. Times are local to that place.`,
      `Now (${c.time.replace('T', ' ')}): ${sky(c.weather_code)}, ${c.temperature_2m}C, feels like ${c.apparent_temperature}C, rain ${c.precipitation}mm, wind ${c.wind_speed_10m}km/h`,
      `Next 24 hours:\n${hours.join('\n')}`,
      `Next seven days:\n${days.join('\n')}`,
    ].join('\n\n')
  },
}

export const TOOLS: Record<string, Tool> = { weather, pi: piTool }
