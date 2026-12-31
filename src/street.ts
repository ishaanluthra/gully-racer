import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { closestOnSegment, dist, rng, SegmentGrid, type V2 } from './geo'
import type { Area, Road } from './osm'
import { along, type Track } from './track'

type RGB = [number, number, number]
const hex = (h: number): RGB => { const c = new THREE.Color(h); return [c.r, c.g, c.b] }

/** Collects coloured boxes, split into blocks so that far ones are skipped when drawing. */
class Boxes {
  private blocks = new Map<string, { pos: number[]; nor: number[]; col: number[] }>()
  /** A box from a to b along the ground, between heights y0 and y1. */
  beam(a: V2, b: V2, width: number, y0: number, y1: number, c: RGB) {
    const l = dist(a, b) || 1, w = width / 2, nx = (-(b[1] - a[1]) / l), nz = (b[0] - a[0]) / l
    const p: V2[] = [[a[0] + nx * w, a[1] + nz * w], [b[0] + nx * w, b[1] + nz * w], [b[0] - nx * w, b[1] - nz * w], [a[0] - nx * w, a[1] - nz * w]]
    const key = `${Math.floor(a[0] / 200)},${Math.floor(a[1] / 200)}`
    let g = this.blocks.get(key)
    if (!g) this.blocks.set(key, (g = { pos: [], nor: [], col: [] }))
    const quad = (v: number[][], n: number[]) => { for (const i of [0, 1, 2, 0, 2, 3]) { g.pos.push(...v[i]); g.nor.push(...n); g.col.push(...c) } }
    const dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l
    const at = (i: number, y: number) => [p[i][0], y, p[i][1]]
    quad([at(0, y0), at(1, y0), at(1, y1), at(0, y1)], [nx, 0, nz])
    quad([at(2, y0), at(3, y0), at(3, y1), at(2, y1)], [-nx, 0, -nz])
    quad([at(1, y0), at(2, y0), at(2, y1), at(1, y1)], [dx, 0, dz])
    quad([at(3, y0), at(0, y0), at(0, y1), at(3, y1)], [-dx, 0, -dz])
    quad([at(0, y1), at(1, y1), at(2, y1), at(3, y1)], [0, 1, 0])
  }
  post(p: V2, size: number, y0: number, y1: number, c: RGB) { this.beam([p[0] - size / 2, p[1]], [p[0] + size / 2, p[1]], size, y0, y1, c) }
  meshes() {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })
    return [...this.blocks.values()].map(b => {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3))
      g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3))
      g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3))
      const m = new THREE.Mesh(g, mat)
      m.castShadow = m.receiveShadow = true
      return m
    })
  }
}

const BIG = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary'])
const left = (a: V2, b: V2): V2 => { const l = dist(a, b) || 1; return [(b[1] - a[1]) / l, -(b[0] - a[0]) / l] }

function* walk(r: Road, gap: number) {
  for (let i = 1; i < r.pts.length; i++) {
    const a = r.pts[i - 1], b = r.pts[i], l = dist(a, b)
    for (let d = gap / 2; d < l; d += gap) yield { p: [a[0] + ((b[0] - a[0]) * d) / l, a[1] + ((b[1] - a[1]) * d) / l] as V2, side: left(a, b), a, b }
  }
}

/** A small hatchback, front facing +z. */
function carShape() {
  const part = (w: number, h: number, d: number, y: number, z: number, shade: number) => {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed(); g.translate(0, y, z); g.deleteAttribute('uv')
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(g.getAttribute('position').count * 3).fill(shade), 3))
    return g
  }
  return mergeGeometries([part(1.6, 0.6, 3.7, 0.62, 0, 1), part(1.4, 0.55, 1.9, 1.18, -0.25, 0.12), part(1.36, 0.06, 1.7, 1.48, -0.25, 1),
    ...[-0.72, 0.72].flatMap(x => [-1.15, 1.15].map(z => part(0.2, 0.56, 0.56, 0.28, z, 0.03).translate(x, 0, 0)))])
}
const PAINTS = [0xf4f4f2, 0xf4f4f2, 0xd5d8da, 0x8d9296, 0x2b2d31, 0x9e2a2b, 0x274c77, 0xf2c230]

export interface Parked { p: V2; heading: number }
/** Cars left at the roadside, half on the kerb. Not mapped, but every street here has them. */
export function parkedCars(area: Area): Parked[] {
  const rand = rng(area.roads.length + 11), out: Parked[] = []
  const roads = new SegmentGrid<number>()
  for (const r of area.roads) if (r.drivable) for (let i = 1; i < r.pts.length; i++) roads.add(r.pts[i - 1], r.pts[i], r.width / 2 + 0.6)
  for (const r of area.roads) if (['residential', 'tertiary', 'unclassified', 'secondary'].includes(r.kind)) for (const w of walk(r, 7)) {
    if (rand() > 0.3 || out.length > 900) continue
    const s = rand() < 0.5 ? 1 : -1, off = r.width / 2 + 0.9, p: V2 = [w.p[0] + w.side[0] * off * s, w.p[1] + w.side[1] * off * s]
    let clear = true
    for (const it of roads.near(p)) if (dist(p, closestOnSegment(p, it.a, it.b)) < it.data) { clear = false; break }
    if (clear) out.push({ p, heading: Math.atan2(w.b[0] - w.a[0], w.b[1] - w.a[1]) + (s < 0 ? Math.PI : 0) })
  }
  return out
}

/** Real shop and building names from the map, on boards facing the nearest road. */
function signBoards(area: Area, boxes: Boxes) {
  const COLS = 4, ROWS = 64
  const roads = new SegmentGrid<number>(60)
  for (const r of area.roads) if (r.drivable) for (let i = 1; i < r.pts.length; i++) roads.add(r.pts[i - 1], r.pts[i], r.width / 2)
  const canvas = document.createElement('canvas')
  canvas.width = 2048; canvas.height = 4096
  const g = canvas.getContext('2d')!, cw = 2048 / COLS, ch = 4096 / ROWS
  const pos: number[] = [], uv: number[] = [], used: V2[] = []
  const colours = ['#0b5394', '#a61c1c', '#1c6b3c', '#f1c232', '#5b2a86', '#d9581b']
  const seen = new Set<string>()
  let n = 0
  for (const s of area.signs) {
    if (n >= COLS * ROWS) break
    const text = s.text.slice(0, 34), id = text + Math.round(s.p[0] / 60) + Math.round(s.p[1] / 60)
    if (seen.has(id) || Math.hypot(...s.p) > 780) continue
    let best: V2 | null = null, d = Infinity, half = 0
    for (const it of roads.near(s.p)) { const q = closestOnSegment(s.p, it.a, it.b), e = dist(q, s.p); if (e < d) { d = e; best = q; half = it.data } }
    if (!best || d < 1) continue
    const out: V2 = [(best[0] - s.p[0]) / d, (best[1] - s.p[1]) / d], back = half + 2.6
    const p: V2 = [best[0] - out[0] * back, best[1] - out[1] * back]
    if (used.some(u => dist(u, p) < 7)) continue
    let blocked = false
    for (const it of roads.near(p)) if (dist(p, closestOnSegment(p, it.a, it.b)) < it.data + 1) { blocked = true; break }
    if (blocked) continue
    seen.add(id); used.push(p)
    const c = n % COLS, r = Math.floor(n / COLS), bg = colours[n % colours.length]
    g.fillStyle = bg; g.fillRect(c * cw, r * ch, cw, ch)
    g.fillStyle = bg === '#f1c232' ? '#1d1b2a' : '#fff'
    g.font = '700 42px "Baloo 2", "Noto Sans Devanagari", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'
    g.fillText(text, (c + 0.5) * cw, (r + 0.54) * ch, cw - 24)
    const w = Math.min(3.8, 1.8 + text.length * 0.08), t: V2 = [out[1], -out[0]], y0 = 2.7, y1 = 2.7 + w * 0.25
    const L: V2 = [p[0] - t[0] * w, p[1] - t[1] * w], R: V2 = [p[0] + t[0] * w, p[1] + t[1] * w]
    const u0 = c / COLS, u1 = (c + 1) / COLS, v0 = 1 - (r + 1) / ROWS, v1 = 1 - r / ROWS
    const f = 0.09
    for (const [q, y, u, v] of [[L, y0, u0, v0], [R, y0, u1, v0], [R, y1, u1, v1], [L, y0, u0, v0], [R, y1, u1, v1], [L, y1, u0, v1]] as [V2, number, number, number][]) {
      pos.push(q[0] + out[0] * f, y, q[1] + out[1] * f); uv.push(u, v)
    }
    boxes.beam(L, R, 0.12, y0 - 0.06, y1 + 0.06, hex(0x34343a))
    for (const q of [L, R]) boxes.post(q, 0.12, 0, y0, hex(0x55555c))
    n++
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  const map = new THREE.CanvasTexture(canvas); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide }))
}

export function buildStreet(area: Area, parked: Parked[]) {
  const group = new THREE.Group(), boxes = new Boxes(), rand = rng(area.walls.length + 3)
  const plaster = [hex(0xcdbfa6), hex(0xb9553f), hex(0xd8d2c4), hex(0xc2a27c)], coping = hex(0x8f8778), metal = hex(0x3d4a44), hedge = hex(0x4d6638)
  for (const w of area.walls) {
    if (w.kind === 'hedge') { boxes.beam(w.a, w.b, 0.9, 0, 1.2, hedge); continue }
    if (w.kind === 'fence') {
      boxes.beam(w.a, w.b, 0.25, 0, 0.35, coping)
      for (const y of [0.8, 1.4]) boxes.beam(w.a, w.b, 0.05, y, y + 0.06, metal)
      const l = dist(w.a, w.b)
      for (let d = 0; d <= l; d += 1.5) boxes.post([w.a[0] + ((w.b[0] - w.a[0]) * d) / l, w.a[1] + ((w.b[1] - w.a[1]) * d) / l], 0.07, 0.3, 1.6, metal)
      continue
    }
    const c = plaster[Math.abs(Math.round(w.a[0] / 90) + Math.round(w.a[1] / 90)) % plaster.length]
    boxes.beam(w.a, w.b, 0.24, 0, 1.9, c)
    boxes.beam(w.a, w.b, 0.36, 1.9, 2.02, coping)
  }
  for (const p of area.pillars) { boxes.post(p, 0.7, 0, 2.7, hex(0xb9553f)); boxes.post(p, 0.86, 2.7, 2.86, hex(0xe6dfcf)) }

  // Mapped gates: red and white booms, raised so that the road stays open, with a guard hut.
  for (const p of area.gates) {
    let best: Road | null = null, seg: [V2, V2] | null = null, d = 9
    for (const r of area.roads) if (r.drivable) for (let i = 1; i < r.pts.length; i++) {
      const e = dist(p, closestOnSegment(p, r.pts[i - 1], r.pts[i])); if (e < d) { d = e; best = r; seg = [r.pts[i - 1], r.pts[i]] }
    }
    if (!best || !seg) continue
    const s = left(...seg), w = best.width / 2 + 1.5, at = (k: number): V2 => [p[0] + s[0] * k, p[1] + s[1] * k]
    for (const k of [-w, w]) {
      boxes.post(at(k), 0.35, 0, 1.2, hex(0xf2c230))
      for (let i = 0; i < 7; i++) boxes.post(at(k - Math.sign(k) * i * 0.13), 0.13, 1.1 + i * 0.6, 1.7 + i * 0.6, hex(i % 2 ? 0xf4f4f2 : 0xc62828))
    }
    boxes.post(at(w + 2), 1.8, 0, 2.3, hex(0xe6dfcf)); boxes.post(at(w + 2), 2.2, 2.3, 2.45, hex(0x274c77))
  }

  // Streetlights on bigger roads.
  const lamps = [...area.poles]
  for (const r of area.roads) if (BIG.has(r.kind)) for (const w of walk(r, 32)) {
    const p: V2 = [w.p[0] + w.side[0] * (r.width / 2 + 1), w.p[1] + w.side[1] * (r.width / 2 + 1)]
    boxes.post(p, 0.16, 0, 8, hex(0x8b9196))
    boxes.beam(p, [p[0] - w.side[0] * 2.2, p[1] - w.side[1] * 2.2], 0.12, 7.9, 8.05, hex(0x8b9196))
  }
  for (const p of lamps) { boxes.post(p, 0.2, 0, 7.5, hex(0x9a958c)); boxes.beam([p[0] - 0.8, p[1]], [p[0] + 0.8, p[1]], 0.1, 6.9, 7.05, hex(0x5a554c)) }

  // The metro runs on a raised deck.
  for (const pts of area.rails) for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], l = dist(a, b), s = left(a, b)
    if (!l) continue
    boxes.beam(a, b, 5, 9.5, 10.8, hex(0xb4b0a6))
    for (const k of [-2.5, 2.5]) boxes.beam([a[0] + s[0] * k, a[1] + s[1] * k], [b[0] + s[0] * k, b[1] + s[1] * k], 0.2, 10.8, 11.9, hex(0xc4c0b6))
    for (let d = 14; d < l; d += 28) boxes.post([a[0] + ((b[0] - a[0]) * d) / l, a[1] + ((b[1] - a[1]) * d) / l], 1.7, 0, 9.5, hex(0xa8a49a))
  }

  group.add(signBoards(area, boxes), ...boxes.meshes())

  const cars = new THREE.InstancedMesh(carShape(), new THREE.MeshLambertMaterial({ vertexColors: true }), Math.max(1, parked.length))
  cars.count = parked.length
  const m = new THREE.Matrix4(), c = new THREE.Color()
  parked.forEach((k, i) => { cars.setMatrixAt(i, m.makeRotationY(k.heading).setPosition(k.p[0], 0, k.p[1])); cars.setColorAt(i, c.setHex(PAINTS[Math.floor(rand() * PAINTS.length)])) })
  cars.castShadow = cars.receiveShadow = true
  group.add(cars)
  return group
}

/** Moving traffic, keeping left. */
export class Traffic {
  mesh: THREE.InstancedMesh
  cars: { p: V2; road: Road; i: number; d: number; dir: 1 | -1; speed: number }[] = []
  private m = new THREE.Matrix4()
  constructor(area: Area) {
    const rand = rng(area.roads.length + 29)
    const roads = area.roads.filter(r => BIG.has(r.kind) && r.pts.some(p => Math.hypot(...p) < 700))
    const spots = roads.flatMap(r => r.pts.slice(1).map((_, i) => ({ r, i, l: dist(r.pts[i], r.pts[i + 1]) })))
    const total = spots.reduce((s, x) => s + x.l, 0), count = Math.min(140, Math.floor(total / 90))
    for (let k = 0; k < count; k++) {
      let at = rand() * total
      const s = spots.find(x => (at -= x.l) <= 0) ?? spots[0]
      this.cars.push({ p: [0, 0], road: s.r, i: s.i, d: rand() * s.l, dir: s.r.oneway || rand() < 0.5 ? 1 : -1, speed: 7 + rand() * 5 })
    }
    this.mesh = new THREE.InstancedMesh(carShape(), new THREE.MeshLambertMaterial({ vertexColors: true }), Math.max(1, count))
    this.mesh.count = count; this.mesh.castShadow = true; this.mesh.frustumCulled = false
    const c = new THREE.Color()
    for (let k = 0; k < count; k++) this.mesh.setColorAt(k, c.setHex(PAINTS[Math.floor(rand() * PAINTS.length)]))
    this.step(0)
  }
  step(dt: number) {
    this.cars.forEach((c, k) => {
      const pts = c.road.pts
      c.d += c.speed * c.dir * dt
      let l = dist(pts[c.i], pts[c.i + 1])
      while (c.d > l || c.d < 0) {
        if (c.d > l) { c.d -= l; c.i++; if (c.i > pts.length - 2) c.i = 0 } else { c.i--; if (c.i < 0) c.i = pts.length - 2; c.d += dist(pts[c.i], pts[c.i + 1]) }
        l = dist(pts[c.i], pts[c.i + 1])
        if (!l) { c.d = 0; break }
      }
      const a = pts[c.i], b = pts[c.i + 1], s = left(a, b), off = c.road.width * 0.27 * c.dir, t = c.d / (l || 1)
      c.p = [a[0] + (b[0] - a[0]) * t + s[0] * off, a[1] + (b[1] - a[1]) * t + s[1] * off]
      this.mesh.setMatrixAt(k, this.m.makeRotationY(Math.atan2((b[0] - a[0]) * c.dir, (b[1] - a[1]) * c.dir)).setPosition(c.p[0], 0, c.p[1]))
    })
    this.mesh.instanceMatrix.needsUpdate = true
  }
}

/** Yellow barricades on the outside of sharp turns on the race route. */
export function barricades(track: Track) {
  const spots = barricadeSpots(track), boxes = new Boxes()
  for (const { p: c, n } of spots) {
    const L: V2 = [c[0] - n[0] * 1.1, c[1] - n[1] * 1.1], R: V2 = [c[0] + n[0] * 1.1, c[1] + n[1] * 1.1]
    for (const [y, h] of [[0.35, 0xf2c230], [0.75, 0xc62828], [1.05, 0xf2c230]]) boxes.beam(L, R, 0.08, y, y + 0.27, hex(h))
    for (const q of [L, R]) boxes.post(q, 0.09, 0, 1.4, hex(0xf2c230))
  }
  const group = new THREE.Group()
  group.add(...boxes.meshes())
  return { group, spots: spots.map(s => s.p) }
}

export function barricadeSpots(track: Track) {
  const spots: { p: V2; n: V2 }[] = [], route = new SegmentGrid<null>()
  for (let i = 1; i < track.pts.length; i++) route.add(track.pts[i - 1], track.pts[i], null)
  const onRoute = (p: V2) => { for (const { a, b } of route.near(p)) if (dist(p, closestOnSegment(p, a, b)) < 5) return true; return false }
  for (let s = 24; s < track.length - 24; s += 4) {
    const a = along(track, s - 8).dir, { p } = along(track, s), b = along(track, s + 10).dir
    if (a[0] * b[0] + a[1] * b[1] > 0.55 || spots.some(q => dist(q.p, p) < 16)) continue
    const turn = Math.sign(a[0] * b[1] - a[1] * b[0]), n: V2 = [-a[1], a[0]]
    for (const k of [-2.6, 0, 2.6]) {
      const c: V2 = [p[0] + a[0] * 7.5 - n[0] * turn * (1.5 + k), p[1] + a[1] * 7.5 - n[1] * turn * (1.5 + k)]
      // The route can pass here again on another stretch, so never close it.
      if (!onRoute(c)) spots.push({ p: c, n })
    }
  }
  return spots
}
