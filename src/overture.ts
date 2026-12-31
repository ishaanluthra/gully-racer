import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { PMTiles } from 'pmtiles'
import { signedArea, type V2 } from './geo'
import { buildingHeight, type Building, type Place, RADIUS } from './osm'

/** Old releases are deleted after about two months, so ask which one is current. */
async function release() {
  const res = await fetch('https://stac.overturemaps.org/catalog.json', { signal: AbortSignal.timeout(8000) })
  const c = await res.json()
  const ids = (c.links as { rel: string; href: string }[]).filter(l => l.rel === 'child').map(l => l.href.match(/\d{4}-\d\d-\d\d\.\d+/)?.[0]).filter(Boolean).sort()
  return ids[ids.length - 1]
}

/** Buildings from OpenStreetMap, Google and Microsoft together. Far more complete than OpenStreetMap alone. */
export async function loadBuildings(place: Place): Promise<Building[]> {
  const file = new PMTiles(`https://tiles.overturemaps.org/${await release()}/buildings.pmtiles`)
  const z = 14, n = 2 ** z, kx = 111320 * Math.cos((place.lat * Math.PI) / 180)
  const tx = (x: number) => ((place.lon + x / kx + 180) / 360) * n
  const ty = (s: number) => ((1 - Math.asinh(Math.tan(((place.lat - s / 111320) * Math.PI) / 180)) / Math.PI) / 2) * n
  const jobs: [number, number][] = []
  for (let x = Math.floor(tx(-RADIUS)); x <= Math.floor(tx(RADIUS)); x++) for (let y = Math.floor(ty(-RADIUS)); y <= Math.floor(ty(RADIUS)); y++) jobs.push([x, y])

  const found = new Map<string, Building & { area: number }>()
  await Promise.all(jobs.map(async ([x, y]) => {
    const tile = await file.getZxy(z, x, y)
    const layer = tile && new VectorTile(new PbfReader(new Uint8Array(tile.data))).layers.building
    if (!layer) return
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i), q = f.properties
      if (q.is_underground === true) continue
      for (const [k, loop] of f.loadGeometry().entries()) {
        const ring = loop.slice(0, -1).map((p): V2 => {
          const lon = ((x + p.x / f.extent) / n) * 360 - 180
          const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + p.y / f.extent)) / n))) * 180) / Math.PI
          return [(lon - place.lon) * kx, (place.lat - lat) * 111320]
        })
        const a = signedArea(ring)
        // Inner rings are courtyards and run the other way round.
        if (ring.length < 3 || a < 8 || Math.hypot(...ring[0]) > RADIUS + 60) continue
        const id = `${q.id}:${k}`, old = found.get(id)
        if (old && old.area >= a) continue
        let seed = 7
        for (const ch of id) seed = (Math.imul(seed, 31) + ch.charCodeAt(0)) >>> 0
        const tags = { height: String(q.height ?? ''), 'building:levels': String(q.num_floors ?? '') }
        found.set(id, { ring, height: buildingHeight(tags, a, seed), seed, area: a, kind: `${q.class ?? ''} ${q.subtype ?? ''}`, name: q['@name'] ? String(q['@name']) : undefined })
      }
    }
  }))
  return [...found.values()]
}
