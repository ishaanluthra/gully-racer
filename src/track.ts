import { dist, rng, type V2 } from './geo'
import type { Area } from './osm'

export interface Track { pts: V2[]; length: number; step: number }

interface Node { p: V2; edges: { to: number; d: number }[] }
const SKIP = new Set(['motorway', 'trunk', 'motorway_link', 'trunk_link'])
const EDGE_LIMIT = 740
const STEP = 4

export function roadGraph(area: Area) {
  const g = new Map<number, Node>()
  const add = (id: number, p: V2) => { let n = g.get(id); if (!n) g.set(id, (n = { p, edges: [] })); return n }
  for (const r of area.roads) {
    if (!r.drivable || SKIP.has(r.kind) || r.nodes.length !== r.pts.length) continue
    for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i]
      if (Math.hypot(...a) > EDGE_LIMIT || Math.hypot(...b) > EDGE_LIMIT) continue
      const d = dist(a, b)
      add(r.nodes[i - 1], a).edges.push({ to: r.nodes[i], d })
      add(r.nodes[i], b).edges.push({ to: r.nodes[i - 1], d })
    }
  }
  return largestPart(g)
}

function largestPart(g: Map<number, Node>) {
  const seen = new Set<number>()
  let best: number[] = []
  for (const start of g.keys()) {
    if (seen.has(start)) continue
    const part = [start]
    seen.add(start)
    for (let i = 0; i < part.length; i++) for (const e of g.get(part[i])!.edges) {
      if (!seen.has(e.to)) { seen.add(e.to); part.push(e.to) }
    }
    if (part.length > best.length) best = part
  }
  return new Map(best.map(id => [id, g.get(id)!]))
}

const edgeKey = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`)

function shortest(g: Map<number, Node>, from: number, to: number, used: Set<string>) {
  const cost = new Map([[from, 0]]), prev = new Map<number, number>()
  const heap: [number, number][] = [[0, from]]
  const push = (item: [number, number]) => {
    let i = heap.push(item) - 1
    while (i && heap[(i - 1) >> 1][0] > heap[i][0]) { const p = (i - 1) >> 1; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p }
  }
  const pop = () => {
    const top = heap[0], last = heap.pop()!
    if (heap.length) {
      heap[0] = last
      for (let i = 0; ;) {
        let c = 2 * i + 1
        if (c >= heap.length) break
        if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++
        if (heap[i][0] <= heap[c][0]) break
        ;[heap[i], heap[c]] = [heap[c], heap[i]]; i = c
      }
    }
    return top
  }
  while (heap.length) {
    const [d, id] = pop()
    if (id === to) break
    if (d > cost.get(id)!) continue
    for (const e of g.get(id)!.edges) {
      const nd = d + e.d * (used.has(edgeKey(id, e.to)) ? 6 : 1)
      if (nd < (cost.get(e.to) ?? Infinity)) { cost.set(e.to, nd); prev.set(e.to, id); push([nd, e.to]) }
    }
  }
  if (!prev.has(to)) return null
  const path = [to]
  while (path[0] !== from) path.unshift(prev.get(path[0])!)
  return path
}

function resample(pts: V2[], step: number) {
  const out: V2[] = [pts[0]]
  let left = step
  for (let i = 1; i < pts.length; i++) {
    let a = pts[i - 1]
    const b = pts[i]
    let d = dist(a, b)
    while (d >= left) {
      const t = left / d
      a = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
      out.push(a); d -= left; left = step
    }
    left -= d
  }
  return out
}

/** Picks a loop on real roads. Same area and seed always give the same track. */
export function makeTrack(area: Area, seed: number): Track {
  const g = roadGraph(area)
  if (g.size < 12) throw new Error('Not enough roads here for a race. Try somewhere busier.')
  const nodes = [...g]
  const nearest = (p: V2) => nodes.reduce((best, n) => (dist(n[1].p, p) < dist(best[1].p, p) ? n : best))[0]
  const start = nearest([0, 0]), s = g.get(start)!.p
  const rand = rng(seed * 7919 + 17)
  let best: { pts: V2[]; score: number } | null = null

  for (let tries = 0; tries < 14; tries++) {
    const angle = rand() * Math.PI * 2, r = 170 + rand() * 180
    const centre: V2 = [s[0] + Math.cos(angle) * r, s[1] + Math.sin(angle) * r]
    const stops = [start]
    for (const turn of [0.5, 1, 1.5]) {
      const a = angle + Math.PI + turn * Math.PI
      stops.push(nearest([centre[0] + Math.cos(a) * r, centre[1] + Math.sin(a) * r]))
    }
    stops.push(start)
    const used = new Set<string>(), path = [start]
    let repeated = 0, ok = true
    for (let i = 1; i < stops.length && ok; i++) {
      if (stops[i] === stops[i - 1]) continue
      const leg = shortest(g, stops[i - 1], stops[i], used)
      if (!leg) { ok = false; break }
      for (let k = 1; k < leg.length; k++) {
        const key = edgeKey(leg[k - 1], leg[k])
        if (used.has(key)) repeated += dist(g.get(leg[k - 1])!.p, g.get(leg[k])!.p)
        used.add(key); path.push(leg[k])
      }
    }
    if (!ok || path.length < 6) continue
    const pts = path.map(id => g.get(id)!.p)
    const length = pts.reduce((sum, p, i) => (i ? sum + dist(p, pts[i - 1]) : 0), 0)
    const score = repeated * 3 + Math.max(0, 1100 - length) * 2 + Math.max(0, length - 2600)
    if (!best || score < best.score) best = { pts, score }
  }
  if (!best) throw new Error('Could not find a loop here. Try another address.')
  const pts = resample(best.pts, STEP)
  return { pts, length: (pts.length - 1) * STEP, step: STEP }
}

/** Position and direction at a distance along the track. */
export function along(track: Track, s: number) {
  const max = track.pts.length - 1
  const f = Math.min(Math.max(s / track.step, 0), max - 0.001), i = Math.floor(f), t = f - i
  const a = track.pts[i], b = track.pts[i + 1]
  const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1
  return { p: [a[0] + dx * t, a[1] + dz * t] as V2, dir: [dx / l, dz / l] as V2 }
}

/** Moves progress forward only while the driver is near the line, so shortcuts don't count. */
export function advance(track: Track, s: number, p: V2, reach = 26) {
  const i0 = Math.max(0, Math.floor(s / track.step) - 4)
  const i1 = Math.min(track.pts.length - 1, i0 + 16)
  let best = i0, d = Infinity
  for (let i = i0; i <= i1; i++) { const q = dist(track.pts[i], p); if (q < d) { d = q; best = i } }
  return { s: d < reach ? Math.max(s, best * track.step) : s, off: d }
}
