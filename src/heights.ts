import { fromUrl } from 'geotiff'
import type { V2 } from './geo'
import type { Building, Place } from './osm'

/** Which index files Google publishes for each map zone. Covers Africa, South and South-East Asia and Latin America. */
const ZONES: Record<string, string[]> = {'32723':['01','07'],'32724':['01','07'],'32726':['01'],'32728':['03','05'],'32729':['03','05'],'32730':['05'],'32725':['07'],'32626':['09'],'32627':['09','0d','0f'],'32628':['0d','0f'],'32629':['0d','0f'],'32630':['0d','0f'],'32631':['11','13'],'32632':['11','13'],'32633':['11','13'],'32634':['11','13','15','17'],'32635':['15','17'],'32636':['15','17'],'32637':['15','17'],'32638':['17','3d'],'32734':['19','1b','1d','1f'],'32735':['19','1f'],'32736':['19','1f'],'32737':['19','1f'],'32738':['19','1f','21','23'],'32731':['1b'],'32732':['1b'],'32733':['1b','1d'],'32739':['21','23'],'32740':['21','23'],'32741':['23'],'32742':['25'],'32743':['25'],'32749':['2d','2f'],'32750':['2d'],'32751':['2d'],'32752':['2d'],'32753':['2d','69'],'32747':['2f'],'32748':['2f'],'32646':['31','37'],'32647':['31','37'],'32648':['31','37'],'32649':['31','33'],'32650':['33'],'32651':['33','35'],'32652':['33'],'32653':['33','67'],'32642':['39','3b','3f'],'32643':['39','3b'],'32644':['39','3b'],'32645':['39','3b'],'32639':['3d'],'32641':['3f'],'32754':['69'],'32611':['81','83'],'32612':['81','83','85','87'],'32613':['85','87'],'32614':['85','87'],'32615':['85'],'32616':['89','8f'],'32617':['89','8f'],'32618':['89','8f'],'32619':['89','8d','8f'],'32620':['8d'],'32621':['8d'],'32622':['8d'],'32623':['8d'],'32716':['91'],'32717':['91'],'32718':['91'],'32719':['91','93']}

/** Longitude and latitude to metres on the zone's own grid. */
export function toUtm(lat: number, lon: number, zone: number): V2 {
  const a = 6378137, e2 = 0.00669438, k0 = 0.9996, f = (lat * Math.PI) / 180, ep = e2 / (1 - e2)
  const s = Math.sin(f), c = Math.cos(f), t = Math.tan(f) ** 2, C = ep * c * c
  const A = c * (((lon - (zone * 6 - 183)) * Math.PI) / 180), N = a / Math.sqrt(1 - e2 * s * s)
  const M = a * ((1 - e2 / 4 - (3 * e2 ** 2) / 64) * f - ((3 * e2) / 8 + (3 * e2 ** 2) / 32) * Math.sin(2 * f) + ((15 * e2 ** 2) / 256) * Math.sin(4 * f))
  return [500000 + k0 * N * (A + ((1 - t + C) * A ** 3) / 6 + ((5 - 18 * t + t * t + 72 * C - 58 * ep) * A ** 5) / 120),
    (lat < 0 ? 1e7 : 0) + k0 * (M + N * Math.tan(f) * (A * A / 2 + ((5 - t + 9 * C + 4 * C * C) * A ** 4) / 24 + ((61 - 58 * t + t * t + 600 * C - 330 * ep) * A ** 6) / 720))]
}

type Heights = (p: V2) => number
/** One reading every 2 m, in half metres. */
export interface Grid { zone: number; x0: number; y1: number; w: number; h: number; data: Uint8Array }

export function sampler(place: Place, g: Grid): Heights {
  const kx = 111320 * Math.cos((place.lat * Math.PI) / 180)
  return p => {
    const [x, y] = toUtm(place.lat - p[1] / 111320, place.lon + p[0] / kx, g.zone), i = Math.floor((x - g.x0) / 2), j = Math.floor((g.y1 - y) / 2)
    return i >= 0 && j >= 0 && i < g.w && j < g.h ? g.data[j * g.w + i] / 2 : 0
  }
}

/** Heights stored with the two built-in places, so that the first screen loads fast. */
export async function savedHeights(place: Place, url: string): Promise<Heights | null> {
  const res = await fetch(url)
  if (!res.ok) return null
  const buf = await new Response(res.body!.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()
  return sampler(place, unpack(buf))
}

/** Reads 64 kB at a time, not 1 kB. The library supports this, but its types leave it out. */
const BLOCKS = { blockSize: 65536 } as object

/** Google's storage API lets any website read public files. The plain download address does not. */
const fileUrl = (path: string) => `https://storage.googleapis.com/storage/v1/b/open-buildings-temporal-data/o/${encodeURIComponent(path)}?alt=media`

interface Source { uris: string[]; affineTransform: { translateX: number; translateY: number }; dimensions: { width: number } }

/**
 * Measured building heights from Google Open Buildings (2023), read from satellite pictures. Good to a few metres.
 */
export async function loadHeights(place: Place, half: number): Promise<Heights | null> {
  // A place's heights never change, so keep them in the browser for the next visit.
  const store = await globalThis.caches?.open('gully-heights').catch(() => null), key = `/saved-heights/${place.lat.toFixed(5)},${place.lon.toFixed(5)}`
  const old = await store?.match(key)
  if (old) return sampler(place, unpack(await old.arrayBuffer()))
  const g = await fetchGrid(place, half)
  if (g && store) {
    const keys = await store.keys()
    for (const k of keys.slice(0, Math.max(0, keys.length - 19))) await store.delete(k)
    await store.put(key, new Response(new Blob([new Float64Array([g.zone, g.x0, g.y1, g.w, g.h]), g.data as Uint8Array<ArrayBuffer>]))).catch(() => {})
  }
  return g && sampler(place, g)
}

function unpack(buf: ArrayBuffer): Grid {
  const [zone, x0, y1, w, h] = new Float64Array(buf, 0, 5)
  return { zone, x0, y1, w, h, data: new Uint8Array(buf, 40) }
}

export async function fetchGrid(place: Place, half: number): Promise<Grid | null> {
  const zone = Math.floor((place.lon + 180) / 6) + 1, epsg = String((place.lat < 0 ? 32700 : 32600) + zone)
  const kx = 111320 * Math.cos((place.lat * Math.PI) / 180), STEP = 2
  const utm = (p: V2) => toUtm(place.lat - p[1] / 111320, place.lon + p[0] / kx, zone)
  const corners = ([[-half, -half], [half, -half], [half, half], [-half, half]] as V2[]).map(utm)
  const x0 = Math.min(...corners.map(p => p[0])), x1 = Math.max(...corners.map(p => p[0])), y0 = Math.min(...corners.map(p => p[1])), y1 = Math.max(...corners.map(p => p[1]))
  const w = Math.ceil((x1 - x0) / STEP), h = Math.ceil((y1 - y0) / STEP), grid = new Float32Array(w * h)
  let any = false

  await Promise.all((ZONES[epsg] ?? []).map(async prefix => {
    const res = await fetch(fileUrl(`v1/manifests/${prefix}_EPSG_${epsg}_2023_06_30.json`))
    if (!res.ok) return
    const m = await res.json(), folder = String(m.uriPrefix).replace('gs://open-buildings-temporal-data/', '')
    const band = (m.bands as { id: string }[]).findIndex(b => b.id === 'building_height')
    const hits = (m.tilesets[0].sources as Source[]).filter(({ affineTransform: t, dimensions: d }) =>
      t.translateX < x1 && t.translateX + d.width / 2 > x0 && t.translateY > y0 && t.translateY - d.width / 2 < y1)
    await Promise.all(hits.map(async s => {
      const tiff = await fromUrl(fileUrl(folder + s.uris[0]), BLOCKS)
      const { translateX: tx, translateY: ty } = s.affineTransform, size = s.dimensions.width / 2
      const box = [Math.max(x0, tx), Math.max(y0, ty - size), Math.min(x1, tx + size), Math.min(y1, ty)]
      const cw = Math.round((box[2] - box[0]) / STEP), ch = Math.round((box[3] - box[1]) / STEP)
      if (cw < 1 || ch < 1) return
      const [data] = await tiff.readRasters({ bbox: box, width: cw, height: ch, samples: [band], fillValue: 0 }) as unknown as [Float32Array]
      const ox = Math.round((box[0] - x0) / STEP), oy = Math.round((y1 - box[3]) / STEP)
      for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
        const v = data[j * cw + i], at = (j + oy) * w + i + ox
        if (v > 0 && v < 150 && i + ox < w && j + oy < h) { grid[at] = Math.max(grid[at], v); any = true }
      }
    }))
  }))
  return any ? { zone, x0, y1, w, h, data: Uint8Array.from(grid, v => Math.min(255, Math.round(v * 2))) } : null
}

/** Measured height of one building: the upper part of the readings inside it, since edges read low. */
export function measure(b: Building, at: (p: V2) => number) {
  const c: V2 = [b.ring.reduce((s, p) => s + p[0], 0) / b.ring.length, b.ring.reduce((s, p) => s + p[1], 0) / b.ring.length]
  const seen: number[] = [at(c)]
  b.ring.forEach((p, i) => { const q = b.ring[(i + 1) % b.ring.length]; for (const t of [0.4, 0.7, 0.85]) for (const m of [p, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]]) seen.push(at([c[0] + (m[0] - c[0]) * t, c[1] + (m[1] - c[1]) * t])) })
  const good = seen.filter(v => v > 1.5).sort((x, y) => x - y)
  return good.length >= seen.length * 0.3 ? good[Math.floor(good.length * 0.7)] : 0
}
