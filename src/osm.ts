import { clamp, closestOnSegment, dist, SegmentGrid, segmentsCross, signedArea, type V2 } from './geo'

export const RADIUS = 800

export interface Place { name: string; lat: number; lon: number }
export interface Road { pts: V2[]; nodes: number[]; kind: string; width: number; drivable: boolean; oneway?: boolean; name?: string }
export interface Building { ring: V2[]; height: number; seed: number; kind?: string; name?: string }
export interface Wall { a: V2; b: V2; kind: 'wall' | 'fence' | 'hedge' }
export interface Area extends Place {
  walls: Wall[]; pillars: V2[]; gates: V2[]; poles: V2[]; rails: V2[][]; signals: V2[]; signs: { p: V2; text: string }[]
  roads: Road[]; buildings: Building[]; water: V2[][]; green: V2[][]; trees: V2[]
}

interface LatLon { lat: number; lon: number }
export interface OsmElement {
  type: string; id: number; lat?: number; lon?: number
  nodes?: number[]; geometry?: (LatLon | null)[]; tags?: Record<string, string>
}

const WIDTHS: Record<string, number> = {
  motorway: 13, trunk: 12, primary: 12, secondary: 11, tertiary: 9.5, motorway_link: 7, trunk_link: 7,
  primary_link: 7, secondary_link: 7, tertiary_link: 7, unclassified: 8, residential: 7.5,
  living_street: 6.5, service: 6, road: 7,
}
const GATES = new Set(['gate', 'lift_gate', 'swing_gate', 'toll_booth', 'sliding_gate'])
const LINES: Record<string, Wall['kind']> = { wall: 'wall', city_wall: 'wall', retaining_wall: 'wall', jersey_barrier: 'wall', fence: 'fence', guard_rail: 'fence', handrail: 'fence', hedge: 'hedge' }
const WALLED = new Set(['school', 'college', 'university', 'hospital', 'place_of_worship', 'industrial', 'commercial', 'institutional', 'residential', 'military'])
const GREEN = new Set(['park', 'garden', 'pitch', 'grass', 'forest', 'recreation_ground', 'village_green', 'golf_course'])

export function buildingHeight(tags: Record<string, string>, footprint: number, id: number) {
  const metres = parseFloat(tags.height ?? '')
  if (metres > 0) return clamp(metres, 3, 200)
  const levels = parseFloat(tags['building:levels'] ?? '')
  if (levels > 0) return clamp(levels, 1, 60) * 3.2
  // Most Indian buildings have no height in the map, so guess from size.
  const r = (Math.imul(id, 2654435761) >>> 0) / 4294967296
  const floors = footprint < 50 ? 1 + r * 1.5 : footprint < 400 ? 2 + r * 3 : 3 + r * 5
  return Math.round(floors) * 3.2
}

export function parseArea(place: Place, elements: OsmElement[]): Area {
  const kx = 111320 * Math.cos((place.lat * Math.PI) / 180)
  const flat = (p: LatLon): V2 => [(p.lon - place.lon) * kx, (place.lat - p.lat) * 111320]
  const area: Area = { ...place, roads: [], buildings: [], water: [], green: [], trees: [], walls: [], pillars: [], gates: [], poles: [], rails: [], signals: [], signs: [] }
  const lines: { pts: V2[]; kind: Wall['kind'] }[] = []

  for (const e of elements) {
    const tags = e.tags ?? {}
    if (e.type === 'node') {
      if (e.lat == null || e.lon == null) continue
      const p = flat({ lat: e.lat, lon: e.lon })
      if (tags.natural === 'tree') area.trees.push(p)
      else if (GATES.has(tags.barrier)) area.gates.push(p)
      else if (tags.highway === 'traffic_signals') area.signals.push(p)
      else if (tags.power === 'pole' || tags.highway === 'street_lamp') area.poles.push(p)
      if (tags.name && !tags.highway) area.signs.push({ p, text: tags['name:en'] ?? tags.name })
      continue
    }
    if (!e.geometry || e.geometry.some(p => !p) || e.geometry.length < 2) continue
    const pts = (e.geometry as LatLon[]).map(flat)

    if (tags.railway) {
      if (!tags.tunnel && ['subway', 'rail', 'light_rail'].includes(tags.railway)) area.rails.push(pts)
      continue
    }
    if (tags.barrier) {
      if (LINES[tags.barrier]) lines.push({ pts, kind: LINES[tags.barrier] })
      continue
    }
    if (tags.highway) {
      if (tags.area === 'yes' || (tags.tunnel && tags.tunnel !== 'no')) continue
      const width = WIDTHS[tags.highway]
      area.roads.push({ pts, nodes: e.nodes ?? [], kind: tags.highway, width: width ?? 2.2, drivable: !!width, oneway: tags.oneway === 'yes' || tags.junction === 'roundabout', name: tags['name:en'] ?? tags.name })
      continue
    }
    if (pts.length < 4 || dist(pts[0], pts[pts.length - 1]) > 0.01) continue
    const ring = pts.slice(0, -1)
    const name = tags['name:en'] ?? tags.name
    if (name && !tags.natural && !(tags.landuse && !tags.amenity)) area.signs.push({ p: [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length], text: name })
    // Campuses, schools and housing societies here nearly always have a boundary wall, even when nobody mapped it.
    if (!tags.building && (WALLED.has(tags.amenity) || WALLED.has(tags.landuse))) lines.push({ pts, kind: 'wall' })
    else if (tags.leisure === 'park' || tags.leisure === 'garden') lines.push({ pts, kind: 'fence' })
    if (tags.building && tags.building !== 'no') {
      const a = signedArea(ring)
      if (Math.abs(a) < 6) continue
      if (a < 0) ring.reverse()
      area.buildings.push({ ring, height: buildingHeight(tags, Math.abs(a), e.id), seed: e.id })
    } else if (tags.natural === 'water') area.water.push(ring)
    else if (GREEN.has(tags.leisure) || GREEN.has(tags.landuse)) area.green.push(ring)
  }

  area.buildings = dropBlockingBuildings(area)
  cutWalls(area, lines)
  return area
}

/** Opens walls wherever a road or path goes through, and puts gate pillars at the opening. */
function cutWalls(area: Area, lines: { pts: V2[]; kind: Wall['kind'] }[]) {
  const ways = new SegmentGrid<number>(), done = new SegmentGrid<number>(), STEP = 2
  for (const r of area.roads) for (let i = 1; i < r.pts.length; i++) ways.add(r.pts[i - 1], r.pts[i], r.drivable ? r.width / 2 + 1.7 : 1.4)
  const within = (grid: SegmentGrid<number>, p: V2) => {
    for (const { a, b, data } of grid.near(p)) if (dist(p, closestOnSegment(p, a, b)) < data) return true
    return false
  }
  for (const { pts, kind } of lines) {
    const added: Wall[] = []
    let from: V2 | null = null, last: V2 | null = null
    const close = (cut: boolean) => {
      if (from && last && dist(from, last) > 0.5) { added.push({ a: from, b: last, kind }); if (cut && kind === 'wall') area.pillars.push(last) }
      from = last = null
    }
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], steps = Math.max(1, Math.ceil(dist(a, b) / STEP))
      for (let s = 0; s <= steps; s++) {
        const p: V2 = [a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps]
        if (within(ways, p) || within(done, p) || Math.hypot(...p) > RADIUS) { close(true); continue }
        if (!from) { from = p; if (s && kind === 'wall') area.pillars.push(p) }
        last = p
      }
      close(false)
    }
    for (const w of added) { area.walls.push(w); done.add(w.a, w.b, 4) }
  }
}

/** The map sometimes draws a building across a road (gates, flyovers). Those would be walls, so drop them. */
export function dropBlockingBuildings({ roads, buildings }: Pick<Area, 'roads' | 'buildings'>) {
  const grid = new SegmentGrid<null>()
  for (const r of roads) if (r.drivable) for (let i = 1; i < r.pts.length; i++) grid.add(r.pts[i - 1], r.pts[i], null)
  return buildings.filter(({ ring }) => !ring.some((a, i) => {
    const b = ring[(i + 1) % ring.length]
    const steps = Math.ceil(dist(a, b) / 25)
    for (let s = 0; s <= steps; s++) {
      const p: V2 = [a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps]
      for (const it of grid.near(p)) if (segmentsCross(a, b, it.a, it.b)) return true
    }
    return false
  }))
}

/** What to search for, most exact first. Many Indian buildings are not in the map, but their area is. */
export function searchSteps(query: string) {
  const words = query.replace(/,/g, ' ').split(/\s+/).filter(Boolean)
  const steps = [query.trim()]
  for (let i = 1; i < words.length - 1 && steps.length < 4; i++) steps.push(words.slice(i).join(' '))
  return steps
}

/** Reads plain coordinates or a full Google Maps link. The dropped pin wins over the middle of the screen. */
export function readPin(text: string): Place | null {
  let t = text.trim()
  try { t = decodeURIComponent(t) } catch { /* not encoded */ }
  const n = '(-?\\d{1,3}(?:\\.\\d+)?)'
  const m = t.match(new RegExp(`!3d${n}!4d${n}`)) ?? t.match(new RegExp(`[?&](?:q|query|ll)=(?:loc:)?${n},\\s*${n}`))
    ?? t.match(new RegExp(`@${n},${n}`)) ?? t.match(new RegExp(`^\\(?${n}\\s*,\\s*${n}\\)?$`))
  if (!m) return null
  const lat = Number(m[1]), lon = Number(m[2])
  // Links to a named place carry its name. Links to a bare point carry its coordinates there instead.
  const label = t.match(/\/place\/([^/@]+)/)?.[1].replace(/\+/g, ' ').split(',').slice(0, 2).join(',').trim() ?? ''
  const name = /\p{L}{3}/u.test(label) && !label.includes('°') ? label.slice(0, 60) : 'Your pin'
  return Math.abs(lat) <= 85 && Math.abs(lon) <= 180 ? { name, lat, lon } : null
}

export async function findPlace(query: string): Promise<Place> {
  const pin = readPin(query)
  if (pin) return pin
  if (/^https?:\/\//.test(query)) throw new Error('That link hides its location. In Google Maps, right-click the spot, copy the numbers and paste them here.')
  for (const [i, q] of searchSteps(query).entries()) {
    if (i) await new Promise(r => setTimeout(r, 1100)) // the search service allows one request a second
    const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`)
    if (!res.ok) throw new Error('Address search is busy. Try again in a minute.')
    const [hit] = await res.json()
    if (hit) return { name: String(hit.display_name).split(',').slice(0, 2).join(','), lat: +hit.lat, lon: +hit.lon }
  }
  throw new Error(`Couldn't find "${query}". Try the area and city, or paste a Google Maps link.`)
}

export async function whereAmI(): Promise<Place> {
  const paste = 'In Google Maps, right-click your street, copy the numbers and paste them above.'
  if (!navigator.geolocation) throw new Error(`This browser can't share a location. ${paste}`)
  const ask = (o: PositionOptions) => new Promise<GeolocationPosition>((done, fail) => navigator.geolocation.getCurrentPosition(done, fail, o))
  try {
    // Exact first. Computers without GPS often only manage the rough one.
    const p = await ask({ enableHighAccuracy: true, timeout: 10000 }).catch((e: GeolocationPositionError) => {
      if (e.code === e.PERMISSION_DENIED) throw e
      return ask({ enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 })
    })
    if (p.coords.accuracy > 3000) throw new Error(`This computer only knows your city, not your street. ${paste}`)
    return { name: 'Your streets', lat: p.coords.latitude, lon: p.coords.longitude }
  } catch (e) {
    if (e instanceof Error) throw e
    const blocked = (e as GeolocationPositionError).code === 1
    throw new Error(`${blocked ? 'This browser is blocking location.' : "This computer can't work out where it is."} ${paste}`)
  }
}

const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter']

export async function loadArea(place: Place): Promise<Area> {
  const at = `(around:${RADIUS},${place.lat},${place.lon})`
  const ways = ['building', 'highway', 'natural=water', 'leisure', 'landuse', 'amenity', 'barrier', 'railway'].map(k => `way[${k}]${at};`).join('')
  const nodes = ['natural=tree', 'barrier', 'power=pole', 'highway=street_lamp', 'highway=traffic_signals', 'shop', 'amenity', 'office'].map(k => `node[${k}]${at};`).join('')
  const query = `[out:json][timeout:40];(${ways}${nodes});out body geom;`
  const more = extras(place) // starts now, so that it downloads alongside the roads
  for (const server of SERVERS) {
    try {
      const res = await fetch(server, {
        method: 'POST', body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(45000),
      })
      if (!res.ok) continue
      return await fuller(parseArea(place, (await res.json()).elements), more)
    } catch { /* try the next server */ }
  }
  throw new Error('The map servers are busy. Try again in a minute.')
}

export async function loadBundled(id: string): Promise<Area> {
  const res = await fetch(`${import.meta.env.BASE_URL}areas/${id}.json`)
  if (!res.ok) throw new Error('Could not load the map.')
  const data = await res.json()
  return fuller(parseArea({ name: data.name, lat: data.lat, lon: data.lon }, data.elements), extras(data, `${import.meta.env.BASE_URL}areas/${id}.heights`))
}

/** Building outlines and measured heights. The game still works when either is missing. */
function extras(place: Place, saved?: string) {
  const soft = async <T>(job: Promise<T>) => { try { return await job } catch (e) { console.warn('Some map data is not available', e); return null } }
  return Promise.all([
    soft(import('./overture').then(m => m.loadBuildings(place))),
    soft(import('./heights').then(m => (saved ? m.savedHeights(place, saved) : Promise.race([m.loadHeights(place, RADIUS + 50), new Promise<null>(r => setTimeout(r, 30000, null))])))),
  ])
}

/** Swaps in the fuller building set. If it can't be reached, the OpenStreetMap buildings stay. */
async function fuller(area: Area, more: ReturnType<typeof extras>): Promise<Area> {
  const [found, heights] = await more
  if (found) {
    const kept = dropBlockingBuildings({ roads: area.roads, buildings: found })
    if (kept.length > area.buildings.length) area.buildings = kept
    for (const b of area.buildings) if (b.name) area.signs.push({ p: b.ring[0], text: b.name })
  }
  if (heights) {
    const { measure } = await import('./heights')
    for (const b of area.buildings) { const h = measure(b, heights); if (h) b.height = Math.max(3, h) }
  }
  return area
}
