/** Ground position in metres: x is east, z is south. */
export type V2 = [number, number]

export const dist = (a: V2, b: V2) => Math.hypot(a[0] - b[0], a[1] - b[1])
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Small seeded random generator, so a shared link gives everyone the same track. */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function signedArea(ring: V2[]) {
  let s = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length]
    s += a[0] * b[1] - b[0] * a[1]
  }
  return s / 2
}

export function closestOnSegment(p: V2, a: V2, b: V2): V2 {
  const dx = b[0] - a[0], dz = b[1] - a[1]
  const l2 = dx * dx + dz * dz
  const t = l2 ? clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2, 0, 1) : 0
  return [a[0] + dx * t, a[1] + dz * t]
}

export function segmentsCross(a: V2, b: V2, c: V2, d: V2) {
  const side = (p: V2, q: V2, r: V2) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0
}

/** Looks up line segments near a point without checking all of them. */
export class SegmentGrid<T> {
  private cells = new Map<number, { a: V2; b: V2; data: T }[]>()
  constructor(private size = 25) {}
  private key(i: number, j: number) { return (i + 5000) * 10000 + j + 5000 }

  add(a: V2, b: V2, data: T) {
    const s = this.size, item = { a, b, data }
    const [i0, i1] = [Math.floor(Math.min(a[0], b[0]) / s), Math.floor(Math.max(a[0], b[0]) / s)]
    const [j0, j1] = [Math.floor(Math.min(a[1], b[1]) / s), Math.floor(Math.max(a[1], b[1]) / s)]
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = this.key(i, j), cell = this.cells.get(k)
      if (cell) cell.push(item); else this.cells.set(k, [item])
    }
  }

  *near(p: V2) {
    const i = Math.floor(p[0] / this.size), j = Math.floor(p[1] / this.size)
    const seen = new Set<object>()
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      for (const it of this.cells.get(this.key(i + di, j + dj)) ?? []) {
        if (seen.has(it)) continue
        seen.add(it)
        yield it
      }
    }
  }
}
