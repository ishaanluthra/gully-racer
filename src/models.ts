import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { rng } from './geo'

type G = THREE.BufferGeometry
/** Gives a shape one colour and moves it into place. */
function tint(g: G, color: number, x = 0, y = 0, z = 0): G {
  const out = g.index ? g.toNonIndexed() : g
  out.deleteAttribute('uv')
  out.translate(x, y, z)
  const c = new THREE.Color(color), n = out.getAttribute('position').count
  out.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat(), 3))
  return out
}
const box = (w: number, h: number, d: number, color: number, x = 0, y = 0, z = 0) => tint(new THREE.BoxGeometry(w, h, d), color, x, y, z)
const ball = (rx: number, ry: number, rz: number, color: number, x: number, y: number, z: number) => tint(new THREE.SphereGeometry(1, 10, 7).scale(rx, ry, rz), color, x, y, z)
const rod = (r0: number, r1: number, h: number, color: number, x: number, y: number, z: number, tilt = 0) => tint(new THREE.CylinderGeometry(r0, r1, h, 8).rotateX(tilt), color, x, y, z)
const wheel = (r: number, w: number, x: number, y: number, z: number) => [tint(new THREE.CylinderGeometry(r, r, w, 16).rotateZ(Math.PI / 2), 0x1c1b1f, x, y, z), tint(new THREE.CylinderGeometry(r * 0.55, r * 0.55, w + 0.03, 10).rotateZ(Math.PI / 2), 0xb9bcc0, x, y, z)]

/** A side outline (z, y) pushed out to a width. */
function slab(outline: [number, number][], width: number, color: number, bevel = 0.05) {
  const s = new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(-z, y)))
  const g = new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2 })
  g.translate(0, 0, -(width - bevel * 2) / 2); g.rotateY(Math.PI / 2)
  return tint(g, color)
}
const join = (parts: G[]) => { const g = mergeGeometries(parts); g.computeBoundingSphere(); return g }
const paint = () => new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })

export interface Auto { root: THREE.Group; body: THREE.Group; front: THREE.Group; wheels: THREE.Object3D[] }

function autoBody(base: number, hood: number, driver = true): G {
  const outline: [number, number][] = [[-1.32, 0.42], [-1.38, 0.9], [-1.36, 1.15], [-1.3, 1.72], [-1.12, 1.96], [-0.6, 2.04], [0.2, 2.03], [0.62, 1.93], [0.98, 1.2], [1.24, 1.02], [1.36, 0.74], [1.3, 0.46]]
  const parts: G[] = [], w = 0.7
  // The skin runs over the back, roof, windscreen and nose.
  for (let i = 1; i < outline.length; i++) {
    const [z0, y0] = outline[i - 1], [z1, y1] = outline[i], glass = i === 8
    const g = new THREE.BoxGeometry(glass ? w * 2 - 0.16 : w * 2, 0.05, Math.hypot(z1 - z0, y1 - y0) + 0.03)
    g.rotateX(-Math.atan2(y1 - y0, z1 - z0))
    parts.push(tint(g, glass ? 0x9fc4cf : i >= 3 && i < 8 ? hood : base, 0, (y0 + y1) / 2, (z0 + z1) / 2))
  }
  for (const x of [-w, w]) {
    const t = 0.05
    parts.push(slab([[-1.34, 0.42], [-1.38, 1.12], [-0.42, 1.12], [-0.42, 0.42]], t, base, 0).translate(x, 0, 0))
    parts.push(slab([[-1.36, 1.12], [-1.28, 1.72], [-1.1, 1.95], [-0.7, 2.02], [-0.42, 1.9], [-0.55, 1.12]], t, hood, 0).translate(x, 0, 0))
    parts.push(slab([[-0.7, 2.03], [0.2, 2.02], [0.62, 1.92], [0.55, 1.8], [-0.5, 1.86]], t, hood, 0).translate(x, 0, 0))
    parts.push(slab([[0.55, 0.42], [0.7, 0.95], [0.98, 1.2], [1.24, 1.02], [1.34, 0.74], [1.28, 0.42]], t, base, 0).translate(x, 0, 0))
    parts.push(rod(0.025, 0.025, 0.85, 0x2b2b33, x, 1.56, 0.78, -0.45), rod(0.02, 0.02, 0.8, 0xc9ccd0, x, 1.45, -0.42))
    parts.push(box(0.06, 0.02, 1.9, 0xf4f4f2, x * 1.02, 0.95, -0.4), box(0.05, 0.1, 0.12, 0x2b2b33, x * 1.15, 1.35, 0.95))
    parts.push(box(0.2, 0.12, 0.04, 0xe02d2d, x * 0.8, 0.86, -1.41), box(0.2, 0.08, 0.04, 0xffa126, x * 0.8, 0.74, -1.4))
  }
  parts.push(box(1.36, 0.06, 2.4, 0x34343a, 0, 0.44, -0.05), box(1.3, 0.22, 0.5, 0x3a2f3a, 0, 0.72, -0.85), box(1.3, 0.55, 0.12, 0x3a2f3a, 0, 1.05, -1.15))
  parts.push(box(0.6, 0.3, 0.03, 0x28323a, 0, 1.45, -1.37), box(0.56, 0.15, 0.03, 0xf7d64a, 0, 0.6, -1.39), box(1.42, 0.09, 0.09, 0x2b2b33, 0, 0.44, -1.4))
  parts.push(box(0.5, 0.18, 0.45, 0x2b2b33, 0, 0.75, 0.1), rod(0.02, 0.02, 0.62, 0x2b2b33, 0, 1.05, 0.72, 0.4), box(0.6, 0.04, 0.04, 0x2b2b33, 0, 1.28, 0.6))
  parts.push(ball(0.15, 0.15, 0.09, 0xfff6d8, 0, 0.86, 1.33), rod(0.17, 0.17, 0.08, 0xc9ccd0, 0, 0.86, 1.29, Math.PI / 2))
  if (driver) {
    parts.push(ball(0.23, 0.32, 0.16, 0x9a7b4f, 0, 1.12, 0.1), ball(0.115, 0.14, 0.12, 0x7a4f33, 0, 1.56, 0.14), ball(0.125, 0.09, 0.13, 0x1d1712, 0, 1.64, 0.12))
    for (const x of [-0.22, 0.22]) parts.push(rod(0.045, 0.045, 0.5, 0x9a7b4f, x, 1.22, 0.34, 1.25), rod(0.07, 0.06, 0.5, 0x4a4238, x * 0.6, 0.8, 0.35, 1.3))
  }
  return join(parts)
}

/** An autorickshaw, front facing +z. */
export function makeAuto(base: number, hood: number): Auto {
  const root = new THREE.Group(), body = new THREE.Group(), front = new THREE.Group(), mat = paint(), wheels: THREE.Object3D[] = []
  const add = (g: G, to: THREE.Group) => { const m = new THREE.Mesh(g, mat); m.castShadow = true; to.add(m); return m }
  add(autoBody(base, hood), body)
  for (const x of [-0.6, 0.6]) { const m = add(join(wheel(0.27, 0.14, 0, 0, 0)), root); m.position.set(x, 0.27, -0.85); wheels.push(m) }
  wheels.push(add(join(wheel(0.27, 0.13, 0, 0, 0)), front))
  add(join([tint(new THREE.CylinderGeometry(0.34, 0.34, 0.2, 12, 1, true, 0, Math.PI).rotateZ(Math.PI / 2), base)]), front)
  front.position.set(0, 0.27, 1.08)
  root.add(body, front)
  return { root, body, front, wheels }
}

export type Kind = 'car' | 'auto' | 'bus' | 'bike' | 'person'
/** Shapes drawn many times. White parts take the colour given to each copy. */
export function shape(kind: Kind): G {
  if (kind === 'auto') return join([autoBody(0x1f8a4c, 0xffc72c), ...wheel(0.27, 0.14, -0.6, 0.27, -0.85), ...wheel(0.27, 0.14, 0.6, 0.27, -0.85), ...wheel(0.27, 0.13, 0, 0.27, 1.08)])
  if (kind === 'car') return join([
    slab([[-1.85, 0.32], [-1.9, 0.7], [-1.8, 0.94], [0.85, 0.94], [1.6, 0.84], [1.88, 0.68], [1.88, 0.32]], 1.66, 0xffffff, 0.06),
    slab([[-1.72, 0.94], [-1.42, 1.42], [0.18, 1.44], [0.88, 0.94]], 1.46, 0x1b242b, 0.03),
    slab([[-1.46, 1.4], [-1.36, 1.49], [0.1, 1.5], [0.24, 1.41]], 1.44, 0xffffff, 0.03),
    ...[-0.74, 0.74].flatMap(x => [slab([[-0.62, 0.94], [-0.62, 1.43], [-0.52, 1.43], [-0.52, 0.94]], 0.05, 0xffffff, 0).translate(x, 0, 0),
      ...[-1.18, 1.2].flatMap(z => wheel(0.29, 0.18, x, 0.29, z)),
      box(0.34, 0.14, 0.05, 0xfff6dc, x * 0.72, 0.68, 1.93), box(0.26, 0.18, 0.05, 0xd02222, x * 0.8, 0.76, -1.94), box(0.16, 0.1, 0.1, 0xffffff, x * 1.22, 1.0, 0.62)]),
    box(0.5, 0.12, 0.03, 0xf4f4f2, 0, 0.5, -1.95), box(0.5, 0.12, 0.03, 0xf4f4f2, 0, 0.44, 1.95), box(0.8, 0.12, 0.03, 0x22262a, 0, 0.62, 1.94),
  ])
  if (kind === 'bus') return join([
    slab([[-4.9, 0.4], [-4.95, 2.95], [-4.7, 3.1], [4.6, 3.1], [4.95, 2.6], [5, 0.4]], 2.4, 0xffffff, 0.05),
    ...[-1.21, 1.21].flatMap(x => [...Array.from({ length: 7 }, (_, i) => box(0.05, 0.85, 1.05, 0x1f2a31, x, 2.15, -4.1 + i * 1.22)), box(0.05, 1.9, 0.9, 0x26343c, x, 1.45, 4.25), box(0.05, 0.12, 9.4, 0xf4f4f2, x, 1.3, 0),
      ...[-3, 3.1].flatMap(z => wheel(0.46, 0.3, x * 0.92, 0.46, z)), box(0.3, 0.25, 0.05, 0xd02222, x * 0.8, 0.9, -5.02), box(0.3, 0.2, 0.05, 0xfff6dc, x * 0.75, 0.85, 5.06)]),
    box(2.1, 1.25, 0.06, 0x1f2a31, 0, 2.0, 5.0), box(1.6, 0.3, 0.06, 0xffa126, 0, 2.85, 4.9), box(2, 0.9, 0.05, 0x1f2a31, 0, 2.2, -5.0),
  ])
  const legs = kind === 'bike' ? [-0.13, 0.13].map(x => rod(0.07, 0.06, 0.55, 0x33384a, x, 0.72, 0.12, 1.1)) : [-0.09, 0.09].map(x => rod(0.07, 0.06, 0.8, 0x33384a, x, 0.4, x * 0.9, x * 1.6))
  const y = kind === 'bike' ? 0.05 : 0
  const person = [...legs, tint(new THREE.CylinderGeometry(0.21, 0.17, 0.6, 10).scale(1, 1, 0.62), 0xffffff, 0, 1.08 + y, 0), ball(0.21, 0.09, 0.13, 0xffffff, 0, 1.38 + y, 0), ball(0.1, 0.13, 0.11, 0x8a5c3c, 0, 1.54 + y, 0.01), ball(0.11, 0.09, 0.12, 0x17120f, 0, 1.61 + y, -0.01),
    ...[-0.23, 0.23].map(x => rod(0.045, 0.035, 0.6, kind === 'bike' ? 0xffffff : 0x8a5c3c, x, (kind === 'bike' ? 1.12 : 1.02) + y, kind === 'bike' ? 0.24 : x * 0.3, kind === 'bike' ? 1.2 : x))]
  if (kind === 'person') return join(person)
  return join([...person, ...wheel(0.29, 0.1, 0, 0.29, -0.62), ...wheel(0.29, 0.1, 0, 0.29, 0.66), slab([[-0.75, 0.62], [-0.7, 0.86], [0, 0.82], [0.3, 0.95], [0.48, 0.9], [0.35, 0.45], [-0.4, 0.38]], 0.24, 0x22242a, 0.03),
    rod(0.03, 0.03, 0.8, 0xb9bcc0, 0, 0.66, 0.58, -0.35), box(0.62, 0.04, 0.04, 0x22242a, 0, 1.06, 0.45), ball(0.09, 0.09, 0.06, 0xfff6dc, 0, 0.92, 0.58), ball(0.135, 0.13, 0.15, 0xc62828, 0, 1.63, 0)])
}
export const shapePaint = paint

export function makeCow(patch: number) {
  const hide = 0xe9e1d3, parts: G[] = [
    ball(0.42, 0.46, 0.88, hide, 0, 1.08, 0), ball(0.24, 0.24, 0.3, hide, 0, 1.5, 0.52), ball(0.3, 0.38, 0.42, hide, 0, 1.2, 0.72), ball(0.2, 0.22, 0.45, hide, 0, 1.42, 1.05),
    ball(0.17, 0.18, 0.32, hide, 0, 1.52, 1.4), ball(0.13, 0.11, 0.1, 0xc08d84, 0, 1.45, 1.67), ball(0.4, 0.3, 0.32, patch, 0.05, 1.24, -0.3), ball(0.12, 0.2, 0.26, hide, 0, 1.0, 1.0),
    ball(0.15, 0.12, 0.17, 0xd9a79d, 0, 0.72, -0.42), rod(0.03, 0.02, 0.75, hide, 0, 0.98, -0.9, 0.15), ball(0.05, 0.12, 0.05, 0x3b3029, 0, 0.58, -0.96),
  ]
  for (const x of [-0.22, 0.22]) {
    for (const z of [-0.58, 0.58]) parts.push(rod(0.1, 0.065, 0.72, hide, x, 0.42, z), rod(0.075, 0.085, 0.1, 0x3b3029, x, 0.05, z))
    parts.push(rod(0.012, 0.035, 0.3, 0x5b4a3a, x * 0.7, 1.8, 1.32, -0.3), ball(0.17, 0.06, 0.09, patch, x * 1.25, 1.58, 1.24), ball(0.03, 0.03, 0.03, 0x15100c, x * 0.68, 1.57, 1.5))
  }
  const cow = new THREE.Group(), m = new THREE.Mesh(join(parts), paint())
  m.castShadow = true; cow.add(m)
  return cow
}

/** Leaves drawn on cards, for trees close to the camera. */
export function leafTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256
  const g = c.getContext('2d')!, r = rng(4)
  for (let i = 0; i < 210; i++) {
    const a = r() * 7, d = Math.sqrt(r()) * 100, l = 45 + r() * 50
    g.fillStyle = `hsl(${70 + r() * 30} 22% ${l}%)`
    g.save(); g.translate(128 + Math.cos(a) * d, 128 + Math.sin(a) * d); g.rotate(r() * 7)
    g.beginPath(); g.ellipse(0, 0, 7 + r() * 7, 4 + r() * 3, 0, 0, 7); g.fill(); g.restore()
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace
  return t
}

export function leafCards(): G {
  const r = rng(12), parts: G[] = [], n = 30
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n, a = i * 2.4, k = Math.sqrt(1 - y * y), out = 0.5 + r() * 0.28
    const dir = new THREE.Vector3(Math.cos(a) * k, y, Math.sin(a) * k), g = new THREE.PlaneGeometry(1.15, 1.15).toNonIndexed()
    g.applyQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 6, r() * 6, r() * 6)))
    g.translate(dir.x * out, dir.y * out * 0.8, dir.z * out)
    // Normals point away from the middle, so the crown shades like one soft shape.
    const p = g.getAttribute('position'), nor = g.getAttribute('normal')
    for (let j = 0; j < p.count; j++) { const v = new THREE.Vector3(p.getX(j), p.getY(j) + 0.25, p.getZ(j)).normalize(); nor.setXYZ(j, v.x, v.y, v.z) }
    parts.push(g)
  }
  return mergeGeometries(parts)
}
