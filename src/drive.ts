import { clamp, closestOnSegment, SegmentGrid, type V2 } from './geo'
import type { Area } from './osm'

export interface Controls { gas: number; steer: number; drift: boolean }
export interface Body { p: V2; v: V2; heading: number; steer: number; slip: number; onRoad: boolean }

export const TOP_SPEED = 25
const CAR_RADIUS = 1.15

/** heading 0 faces south (+z). */
export const forward = (h: number): V2 => [Math.sin(h), Math.cos(h)]
export const speedOf = (b: Body) => { const f = forward(b.heading); return b.v[0] * f[0] + b.v[1] * f[1] }

export class Ground {
  private walls = new SegmentGrid<null>()
  private roads = new SegmentGrid<number>()
  private names = new SegmentGrid<string>(60)
  constructor(area: Area, solid: { p: V2; heading: number }[] = []) {
    for (const w of area.walls) this.walls.add(w.a, w.b, null)
    for (const c of solid) { const f = forward(c.heading); this.walls.add([c.p[0] - f[0] * 1.5, c.p[1] - f[1] * 1.5], [c.p[0] + f[0] * 1.5, c.p[1] + f[1] * 1.5], null) }
    for (const { ring } of area.buildings) ring.forEach((a, i) => this.walls.add(a, ring[(i + 1) % ring.length], null))
    for (const r of area.roads) if (r.drivable) for (let i = 1; i < r.pts.length; i++) { this.roads.add(r.pts[i - 1], r.pts[i], r.width / 2); this.names.add(r.pts[i - 1], r.pts[i], r.name ?? '') }
  }

  /** The closest road, for its name and for putting the driver back on it. */
  nearest(p: V2) {
    let best: { p: V2; dir: V2; name: string; d: number } | null = null
    for (const { a, b, data } of this.names.near(p)) {
      const q = closestOnSegment(p, a, b), d = Math.hypot(p[0] - q[0], p[1] - q[1]), l = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (l && (!best || d < best.d)) best = { p: q, dir: [(b[0] - a[0]) / l, (b[1] - a[1]) / l], name: data, d }
    }
    return best
  }

  onRoad(p: V2) {
    for (const { a, b, data } of this.roads.near(p)) {
      const q = closestOnSegment(p, a, b)
      if (Math.hypot(p[0] - q[0], p[1] - q[1]) < data + 0.6) return true
    }
    return false
  }

  /** Pushes the car out of walls. Returns how hard it hit. */
  collide(b: Body) {
    let hit = 0
    for (const { a, b: c } of this.walls.near(b.p)) {
      const q = closestOnSegment(b.p, a, c)
      hit = Math.max(hit, pushOut(b, q, CAR_RADIUS))
    }
    return hit
  }
}

export function pushOut(b: Body, from: V2, radius: number) {
  const dx = b.p[0] - from[0], dz = b.p[1] - from[1], d = Math.hypot(dx, dz)
  if (d >= radius || d === 0) return 0
  const n: V2 = [dx / d, dz / d]
  b.p = [from[0] + n[0] * radius, from[1] + n[1] * radius]
  const into = b.v[0] * n[0] + b.v[1] * n[1]
  if (into >= 0) return 0
  b.v = [(b.v[0] - 1.35 * into * n[0]) * 0.93, (b.v[1] - 1.35 * into * n[1]) * 0.93]
  return -into
}

export function step(b: Body, c: Controls, ground: Ground, dt: number) {
  b.onRoad = ground.onRoad(b.p)
  const top = b.onRoad ? TOP_SPEED : TOP_SPEED * 0.42
  let f = forward(b.heading)
  let vf = b.v[0] * f[0] + b.v[1] * f[1]

  b.steer += (c.steer - b.steer) * Math.min(1, dt * 9)
  const grip = Math.min(1, Math.abs(vf) / 6) / (1 + Math.abs(vf) / 34)
  b.heading -= b.steer * (c.drift ? 3.1 : 2.3) * grip * Math.sign(vf) * dt

  f = forward(b.heading)
  const right: V2 = [-f[1], f[0]]
  vf = b.v[0] * f[0] + b.v[1] * f[1]
  let vr = b.v[0] * right[0] + b.v[1] * right[1]

  if (c.gas > 0) vf += (vf < 0 ? 20 : 9.5 * Math.max(0, 1 - vf / top)) * c.gas * dt
  else if (c.gas < 0) vf = vf > 0.5 ? vf - 20 * dt : Math.max(-7, vf - 7 * dt)
  else vf *= Math.exp(-0.5 * dt)
  if (vf > top) vf += (top - vf) * Math.min(1, dt * 2.4)
  if (c.drift) vf *= Math.exp(-0.45 * dt)
  vr *= Math.exp(-(c.drift ? 1.7 : 7.5) * dt)

  b.slip = vr
  b.v = [f[0] * vf + right[0] * vr, f[1] * vf + right[1] * vr]
  b.p = [b.p[0] + b.v[0] * dt, b.p[1] + b.v[1] * dt]
  return ground.collide(b)
}

/** Steers towards a point. Used by the rivals' starting grid and by the self-driving test. */
export function steerTowards(b: Body, target: V2) {
  const want = Math.atan2(target[0] - b.p[0], target[1] - b.p[1])
  const d = Math.atan2(Math.sin(want - b.heading), Math.cos(want - b.heading))
  return clamp(-d * 2.2, -1, 1)
}
