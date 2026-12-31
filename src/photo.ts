import type { V2 } from './geo'
import type { Place } from './osm'

const TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile'

/** A satellite photo laid flat over the game's ground plane. */
export interface Photo {
  canvas: HTMLCanvasElement
  /** Ground position to picture position, both 0 to 1, from the top left. */
  uv(p: V2): V2
  half: number
  colour(p: V2): [number, number, number]
}

export async function loadPhoto(place: Place, zoom: number, half: number): Promise<Photo | null> {
  const n = 2 ** zoom, kx = 111320 * Math.cos((place.lat * Math.PI) / 180)
  const tileX = (x: number) => ((place.lon + x / kx + 180) / 360) * n
  const tileY = (z: number) => ((1 - Math.asinh(Math.tan(((place.lat - z / 111320) * Math.PI) / 180)) / Math.PI) / 2) * n
  const x0 = Math.floor(tileX(-half)), x1 = Math.floor(tileX(half)), y0 = Math.floor(tileY(-half)), y1 = Math.floor(tileY(half))
  const cols = x1 - x0 + 1, rows = y1 - y0 + 1
  const canvas = document.createElement('canvas')
  canvas.width = cols * 256; canvas.height = rows * 256
  const g = canvas.getContext('2d', { willReadFrequently: true })!
  g.fillStyle = '#6b6a58'; g.fillRect(0, 0, canvas.width, canvas.height)

  const jobs = Array.from({ length: cols * rows }, (_, i) => [i % cols, Math.floor(i / cols)])
  let good = 0
  await Promise.all(Array.from({ length: 12 }, async () => {
    for (let job = jobs.pop(); job; job = jobs.pop()) {
      const [c, r] = job
      try {
        const res = await fetch(`${TILES}/${zoom}/${y0 + r}/${x0 + c}`, { signal: AbortSignal.timeout(12000) })
        if (!res.ok) continue
        g.drawImage(await createImageBitmap(await res.blob()), c * 256, r * 256)
        good++
      } catch { /* leave a plain patch where a tile is missing */ }
    }
  }))
  if (good < cols * rows * 0.6) return null

  const px = g.getImageData(0, 0, canvas.width, canvas.height).data
  const uv = (p: V2): V2 => [(tileX(p[0]) - x0) / cols, (tileY(p[1]) - y0) / rows]
  return {
    canvas, uv, half,
    colour(p) {
      const [u, v] = uv(p)
      const i = (Math.min(canvas.height - 1, Math.max(0, Math.floor(v * canvas.height))) * canvas.width + Math.min(canvas.width - 1, Math.max(0, Math.floor(u * canvas.width)))) * 4
      return [px[i], px[i + 1], px[i + 2]]
    },
  }
}
