import * as THREE from 'three'
import { closestOnSegment, dist, rng, SegmentGrid, type V2 } from './geo'
import type { Area, Building } from './osm'
import type { Photo } from './photo'

type Look = 'house' | 'flats' | 'office' | 'school'
type Ground = 'home' | 'shop' | 'lobby' | 'stilt'
const FLOOR = 3.2, BAY = 3.4
const WALLS = [0xe8d5b5, 0xe3c39a, 0xd9b48f, 0xf0e8da, 0xe6cfc0, 0xcfd8d4, 0xd7c7a8, 0xe9ddc6, 0xc98f6f, 0xdfe3e1, 0xe5b98f, 0xc9d3b8]

function canvasTexture(draw: (r: (c: string, x: number, y: number, w: number, h: number) => void, g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas'); c.width = c.height = 256
  const g = c.getContext('2d')!, rand = rng(9)
  const r = (col: string, x: number, y: number, w: number, h: number) => { g.fillStyle = col; g.fillRect(x, y, w, h) }
  r('#fff', 0, 0, 256, 256)
  // Rain stains and patchy plaster.
  for (let i = 0; i < 60; i++) r(`rgba(90,75,60,${0.015 + rand() * 0.035})`, rand() * 256, rand() * 200, 2 + rand() * 26, 20 + rand() * 90)
  draw(r, g)
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8
  return t
}
type Rect = (c: string, x: number, y: number, w: number, h: number) => void
function pane(r: Rect, x: number, y: number, w: number, h: number, frame: string, parts = 2, grill = false) {
  r('rgba(40,30,20,.35)', x - 5, y - 5, w + 10, h + 12); r(frame, x - 3, y - 3, w + 6, h + 6)
  r('#26313a', x, y, w, h); r('#4d6170', x, y, w, h * 0.34); r('rgba(225,235,240,.16)', x + w * 0.12, y, w * 0.16, h)
  for (let i = 1; i < parts; i++) r(frame, x + (w * i) / parts - 2, y, 4, h)
  if (grill) { for (let i = 8; i < w; i += 11) r('#3a3a3e', x + i, y, 2, h); for (let i = 16; i < h; i += 26) r('#3a3a3e', x, y + i, w, 2) }
}
const LOOKS: Record<Look, (r: Rect) => void> = {
  house: r => { pane(r, 62, 62, 104, 108, '#e9e4da', 3, true); r('#b8ab98', 54, 174, 120, 8); r('rgba(80,70,60,.22)', 0, 246, 256, 10) },
  flats: r => { r('rgba(60,50,40,.35)', 24, 26, 168, 226); r('#5b4636', 34, 40, 62, 212); r('#6d5543', 40, 48, 50, 90); r('#4a382b', 40, 146, 50, 100); pane(r, 112, 56, 70, 104, '#d9d5cc', 2); pane(r, 212, 78, 28, 40, '#d9d5cc', 1) },
  office: r => { r('#22303a', 0, 52, 256, 148); r('#476070', 0, 52, 256, 52); r('rgba(230,240,245,.12)', 30, 52, 40, 148); for (const x of [0, 62, 126, 190, 252]) r('#a9b0b4', x, 52, 4, 148); r('#a9b0b4', 0, 120, 256, 4) },
  school: r => { for (const x of [18, 142]) pane(r, x, 54, 92, 130, '#f0ece2', 3); r('#a7583f', 0, 212, 256, 22); r('#a7583f', 122, 0, 10, 256) },
}
const GROUNDS: Record<Ground, (r: Rect) => void> = {
  home: r => { pane(r, 70, 74, 104, 98, '#e9e4da', 3, true); r('#9c8c78', 0, 220, 256, 36); r('rgba(60,45,30,.25)', 0, 205, 256, 15) },
  shop: r => {
    r('#6e6a64', 0, 0, 256, 256)
    r('#8f959a', 8, 66, 112, 184); for (let y = 66; y < 250; y += 9) r('#6c7277', 8, y, 112, 3); r('#4b4f53', 54, 236, 22, 8)
    r('#2a211a', 136, 66, 112, 184); r('#f3cf86', 142, 72, 100, 30)
    const goods = ['#c0392b', '#e8b23a', '#2e7d5b', '#3464a4', '#e9e2d2', '#a34e88']
    for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) r(goods[(x * 3 + y * 5) % 6], 143 + x * 12.4, 108 + y * 25, 10, 18)
    r('#7a5a3c', 140, 210, 104, 40); r('#d9d2c4', 120, 0, 16, 256)
  },
  lobby: r => { r('#26343d', 0, 26, 256, 226); r('#5b7686', 0, 26, 256, 70); r('#c8b48a', 60, 110, 130, 60); for (const x of [0, 82, 168, 252]) r('#c4c9cc', x, 26, 5, 226); r('#7d7468', 0, 250, 256, 6) },
  stilt: r => { r('#1f1d1b', 34, 24, 222, 232); r('#39342f', 34, 180, 222, 76); r('#6d747a', 70, 176, 120, 40); r('#2c3338', 92, 158, 76, 22); r('#cfc4b2', 0, 0, 34, 256); r('#e0b93a', 0, 206, 34, 12); r('#2b2b2b', 0, 218, 34, 12) },
}

/** Small boxes and tanks, copied many times and only drawn near the camera. */
class Kit {
  blocks = new Map<string, { box: number[]; boxC: number[]; tank: number[]; tankC: number[] }>()
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private up = new THREE.Vector3(0, 1, 0); private c = new THREE.Color()
  private put(kind: 'box' | 'tank', p: V2, y: number, angle: number, s: [number, number, number], color: number | THREE.Color) {
    const key = `${Math.floor(p[0] / 130)},${Math.floor(p[1] / 130)}`
    let b = this.blocks.get(key)
    if (!b) this.blocks.set(key, (b = { box: [], boxC: [], tank: [], tankC: [] }))
    this.m.compose(new THREE.Vector3(p[0], y, p[1]), this.q.setFromAxisAngle(this.up, angle), new THREE.Vector3(...s))
    b[kind].push(...this.m.elements)
    this.c.set(color); b[`${kind}C`].push(this.c.r, this.c.g, this.c.b)
  }
  /** Width runs along the wall, depth away from it. */
  box(p: V2, y: number, angle: number, w: number, h: number, d: number, color: number | THREE.Color) { this.put('box', p, y, angle, [w, h, d], color) }
  tank(p: V2, y: number, r: number, h: number, color: number) { this.put('tank', p, y, 0, [r, h, r], color) }
  build() {
    const cube = new THREE.BoxGeometry(1, 1, 1), can = new THREE.CylinderGeometry(0.92, 1, 1, 12), mat = new THREE.MeshLambertMaterial()
    return [...this.blocks].map(([key, b]) => {
      const group = new THREE.Group()
      for (const [geo, at, col] of [[cube, b.box, b.boxC], [can, b.tank, b.tankC]] as [THREE.BufferGeometry, number[], number[]][]) {
        if (!at.length) continue
        const mesh = new THREE.InstancedMesh(geo, mat, at.length / 16)
        mesh.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(at), 16)
        mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(col), 3)
        mesh.castShadow = mesh.receiveShadow = true
        group.add(mesh)
      }
      const [i, j] = key.split(',').map(Number)
      return { at: [(i + 0.5) * 130, (j + 0.5) * 130] as V2, near: group }
    })
  }
}

function lookOf(b: Building, size: number, road: number): [Look, Ground] {
  const k = b.kind ?? ''
  if (/school|college|university|education|hospital|medical|civic|public|government/.test(k)) return ['school', 'home']
  if (/apart|dormitory|hotel/.test(k)) return ['flats', b.height > 14 ? 'stilt' : 'home']
  if (/retail|shop|supermarket|kiosk/.test(k)) return ['house', 'shop']
  if (/office|commercial/.test(k)) return ['office', b.height < 16 && road < 20 ? 'shop' : 'lobby']
  if (b.height > 21) return b.seed % 4 ? ['flats', 'stilt'] : ['office', 'lobby']
  if (size > 1400) return b.seed % 2 ? ['school', 'home'] : ['office', 'lobby']
  if (road < 14 && b.seed % 5 < 2) return ['house', 'shop']
  return [b.height > 9 && b.seed % 3 === 0 ? 'flats' : 'house', b.height > 9 && b.seed % 4 === 0 ? 'stilt' : 'home']
}

const inside = (p: V2, ring: V2[]) => {
  let c = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j]
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c
  }
  return c
}

export interface Lod { at: V2; near: THREE.Object3D; far?: THREE.Object3D }

export function buildings(area: Area, photo: Photo | null, roofMap: THREE.Texture | null) {
  const roads = new SegmentGrid<number>(45)
  for (const r of area.roads) if (r.drivable) for (let i = 1; i < r.pts.length; i++) roads.add(r.pts[i - 1], r.pts[i], r.width / 2)
  const paints = new Map<string, THREE.MeshLambertMaterial>()
  for (const [k, d] of [...Object.entries(LOOKS), ...Object.entries(GROUNDS)]) paints.set(k, new THREE.MeshLambertMaterial({ map: canvasTexture(d), vertexColors: true, side: THREE.DoubleSide }))
  paints.set('roof', new THREE.MeshLambertMaterial({ map: roofMap, vertexColors: true, side: THREE.DoubleSide }))
  const bins = new Map<string, { pos: number[]; nor: number[]; uv: number[]; col: number[] }>()
  const kit = new Kit(), color = new THREE.Color(), trim = new THREE.Color()

  for (const b of area.buildings) {
    const { ring } = b, rand = rng(b.seed), mid: V2 = [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length]
    let size = 0
    ring.forEach((a, i) => { const c = ring[(i + 1) % ring.length]; size += (a[0] * c[1] - c[0] * a[1]) / 2 })
    color.setHex(WALLS[Math.floor(rand() * WALLS.length)])
    if (photo) {
      let r = 0, g = 0, bl = 0
      for (const p of ring) { const c = photo.colour([mid[0] + (p[0] - mid[0]) * 0.6, mid[1] + (p[1] - mid[1]) * 0.6]); r += c[0]; g += c[1]; bl += c[2] }
      const k = 1 / ring.length / 255
      color.lerp(trim.setRGB(r * k, g * k, bl * k, THREE.SRGBColorSpace), 0.35)
    }
    trim.copy(color).lerp(new THREE.Color(0xffffff), 0.35)

    // How each side meets the street. The door goes on the side closest to a road.
    const sides = ring.map((a, i) => {
      const c = ring[(i + 1) % ring.length], l = dist(a, c), m: V2 = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2], n: V2 = l ? [(c[1] - a[1]) / l, -(c[0] - a[0]) / l] : [0, 0]
      let road = Infinity
      if (l > 2) for (const it of roads.near(m)) { const q = closestOnSegment(m, it.a, it.b), d = dist(q, m); if (d - it.data < road && (q[0] - m[0]) * n[0] + (q[1] - m[1]) * n[1] > d * 0.35) road = d - it.data }
      return { a, c, l, m, n, road }
    })
    let door = sides.reduce((x, y) => (y.road < x.road ? y : x))
    if (door.road === Infinity) door = sides.reduce((x, y) => (y.l > x.l ? y : x))
    const floors = Math.max(1, Math.round(b.height / FLOOR)), fh = b.height / floors, [look, ground] = lookOf(b, size, door.road)
    const key = `${Math.floor(ring[0][0] / 260)},${Math.floor(ring[0][1] / 260)}`
    const bin = (name: string) => { const k = `${key}|${name}`; let x = bins.get(k); if (!x) bins.set(k, (x = { pos: [], nor: [], uv: [], col: [] })); return x }

    for (const { a, c, l, m, n, road } of sides) {
      if (l < 0.05) continue
      const bays = Math.max(l > 2 ? 1 : 0, Math.round(l / BAY))
      const quad = (name: string, y0: number, y1: number, v: number) => {
        const x = bin(name)
        for (const [p, y, s, t] of [[a, y0, 0, 0], [a, y1, 0, v], [c, y1, bays, v], [a, y0, 0, 0], [c, y1, bays, v], [c, y0, bays, 0]] as [V2, number, number, number][]) {
          x.pos.push(p[0], y, p[1]); x.nor.push(n[0], 0, n[1]); x.uv.push(s, t); x.col.push(color.r, color.g, color.b)
        }
      }
      // Shop fronts only face the street.
      quad(ground === 'shop' && road > 25 ? 'home' : ground, 0, fh, 1)
      if (floors > 1) quad(look, fh, b.height, floors - 1)

      const turn = Math.atan2(n[0], n[1]), t: V2 = [(c[0] - a[0]) / l, (c[1] - a[1]) / l]
      const at = (along: number, out: number): V2 => [a[0] + t[0] * along + n[0] * out, a[1] + t[1] * along + n[1] * out]
      if (l > 0.6 && b.height < 90) kit.box([m[0] - n[0] * 0.08, m[1] - n[1] * 0.08], b.height + 0.45, turn, l, 0.9, 0.16, trim)
      if (l < 2.4 || road > 45) continue
      const w = l / bays
      if (ground === 'shop' && road <= 25) {
        const c1 = [0xb5312a, 0x1f5fa8, 0xe0a526, 0x237a4b, 0x6b3a8c][b.seed % 5]
        for (let i = 0; i < bays; i++) {
          kit.box(at((i + 0.5) * w, 0.1), fh - 0.35, turn, w * 0.94, 0.62, 0.16, i % 2 ? c1 : [0xf2efe6, 0xe0a526, 0x1f5fa8][(b.seed + i) % 3])
          if (rand() < 0.6) kit.box(at((i + 0.5) * w, 0.62), fh - 0.78, turn, w * 0.9, 0.05, 1.2, [0x2f6f9e, 0xb5312a, 0xd8d2c2, 0x2d7a50][Math.floor(rand() * 4)])
        }
      }
      for (let f = 1; f < Math.min(floors, 14); f++) {
        const y = f * fh
        if (look === 'office' || look === 'school') { kit.box(at(l / 2, 0.12), y + 0.02, turn, l, 0.22, 0.3, trim); continue }
        for (let i = 0; i < bays; i++) {
          const x = (i + 0.5) * w
          if (look === 'flats') {
            const mid = x - w * 0.08, bw = w * 0.72
            kit.box(at(mid, 0.6), y + 0.06, turn, bw, 0.12, 1.2, trim)
            kit.box(at(mid, 1.17), y + 1.05, turn, bw, 0.06, 0.06, 0x4a4643)
            for (let k = 0; k <= 5; k++) kit.box(at(mid - bw / 2 + (bw * k) / 5, 1.17), y + 0.58, turn, 0.04, 0.95, 0.04, 0x4a4643)
            if (rand() < 0.25) kit.box(at(mid - bw * 0.2, 1.1), y + 0.75, turn, bw * 0.4, 0.7, 0.03, [0xb5483c, 0xe9e4da, 0x46729a, 0xd9a441][Math.floor(rand() * 4)])
          } else kit.box(at(x - w * 0.05, 0.28), y + fh * 0.79, turn, w * 0.52, 0.07, 0.56, trim)
          if (rand() < 0.16) { kit.box(at(x + w * 0.36, 0.2), y + 0.75, turn, 0.82, 0.55, 0.34, 0xe8e8e4); kit.box(at(x + w * 0.36, 0.38), y + 0.75, turn, 0.42, 0.42, 0.02, 0x4b4f52) }
        }
      }
      if (look === 'house' && rand() < 0.5) kit.box(at(l * 0.04 + 0.1, 0.08), b.height / 2, turn, 0.1, b.height, 0.1, 0x9a948a)
    }

    // Front door, with a frame, step and porch.
    if (door.l > 1.6) {
      const { a, l, n } = door, t: V2 = [(door.c[0] - a[0]) / l, (door.c[1] - a[1]) / l], turn = Math.atan2(n[0], n[1])
      const wide = ground === 'lobby' || look === 'school' ? Math.min(3, l * 0.7) : Math.min(1.25, l * 0.6), tall = Math.min(2.25, fh - 0.4), bays = Math.max(1, Math.round(l / BAY))
      const x = ground === 'shop' ? 0.75 : Math.min(l - wide / 2 - 0.1, (Math.floor(bays / 2) * l) / bays + (bays > 1 ? 0 : l * 0.5))
      const at = (along: number, out: number): V2 => [a[0] + t[0] * along + n[0] * out, a[1] + t[1] * along + n[1] * out]
      const wood = ground === 'lobby' ? 0x2c3d47 : [0x6b4226, 0x7d4e2d, 0x3f5a4a, 0x47576b, 0x8a3b2c][b.seed % 5]
      kit.box(at(x, 0.05), tall / 2 + 0.1, turn, wide + 0.3, tall + 0.3, 0.12, trim)
      const leaves = wide > 1.6 ? 2 : 1
      for (let k = 0; k < leaves; k++) {
        const lx = x + (k - (leaves - 1) / 2) * (wide / leaves), lw = wide / leaves - 0.05
        kit.box(at(lx, 0.12), tall / 2 + 0.08, turn, lw, tall, 0.08, wood)
        for (const py of [0.28, 0.72]) kit.box(at(lx, 0.17), tall * py + 0.08, turn, lw * 0.68, tall * 0.32, 0.03, new THREE.Color(wood).multiplyScalar(1.35))
        kit.box(at(lx + lw * (k ? -0.38 : 0.38), 0.2), 1.05, turn, 0.05, 0.22, 0.06, 0xd9b95c)
      }
      kit.box(at(x, 0.45), 0.08, turn, wide + 0.9, 0.16, 0.9, 0xa39a8c)
      kit.box(at(x, 0.55), tall + 0.42, turn, wide + 1, 0.12, 1.1, trim)
    }

    // Rooftops: stair room, black water tanks.
    const roof = bin('roof'), v = ring.map(p => new THREE.Vector2(p[0], p[1]))
    for (const f of THREE.ShapeUtils.triangulateShape(v, [])) for (const i of [f[0], f[2], f[1]]) {
      const p = ring[i]
      roof.pos.push(p[0], b.height, p[1]); roof.nor.push(0, 1, 0); roof.uv.push(...(photo ? photo.uv(p) : [0, 0] as V2))
      if (photo) roof.col.push(1, 1, 1); else roof.col.push(color.r * 0.8, color.g * 0.8, color.b * 0.8)
    }
    if (size > 45 && b.height > 5 && inside(mid, ring)) {
      const turn = Math.atan2(door.n[0], door.n[1])
      kit.box(mid, b.height + 1.25, turn, 2.6, 2.5, 3, trim)
      const tanks = Math.min(5, 1 + Math.floor(size / 130))
      for (let k = 0; k < tanks; k++) {
        const p: V2 = [mid[0] + (rand() - 0.5) * Math.sqrt(size) * 0.6, mid[1] + (rand() - 0.5) * Math.sqrt(size) * 0.6]
        if (inside(p, ring) && dist(p, mid) > 2.4) { kit.box(p, b.height + 0.25, turn, 1.5, 0.5, 1.5, 0x9b9185); kit.tank(p, b.height + 1.15, 0.6, 1.3, k % 3 ? 0x1d1d20 : 0xe9e9e4) }
      }
    }
  }

  const meshes = [...bins].map(([k, x]) => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(x.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(x.nor, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(x.uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(x.col, 3))
    const m = new THREE.Mesh(g, paints.get(k.split('|')[1])!)
    m.castShadow = m.receiveShadow = true
    return m
  })
  return { meshes, lods: kit.build() as Lod[] }
}
