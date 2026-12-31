import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { dist, rng, type V2 } from './geo'
import type { Area, Building } from './osm'
import type { Photo } from './photo'
import { along, type Track } from './track'

export const SKY = 0xc9d3d6
const WALLS = [0xf2b8a0, 0xf4d58d, 0xa9d6c5, 0xe8a598, 0xbcd4e6, 0xf3e3c3, 0xd9b8d4, 0xc8d6a0, 0xe9c46a, 0xf0ddd0]

/** Fine speckle, so that the ground still has texture up close, where the photo runs out of detail. */
function grain(mat: THREE.MeshLambertMaterial) {
  mat.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vGround;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = position.xz;')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
varying vec2 vGround;
float h2(vec2 p) { p = fract(p * vec2(0.1031, 0.1137)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
float near = 1.0 - smoothstep(12.0, 70.0, vFogDepth);
diffuseColor.rgb *= 1.0 + near * (0.34 * (n2(vGround * 14.0) - 0.5) + 0.26 * (n2(vGround * 2.3) - 0.5));`)
  }
}

class Flat {
  pos: number[] = []
  tri(a: V2, b: V2, c: V2) {
    const up = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1])
    for (const p of up > 0 ? [a, b, c] : [a, c, b]) this.pos.push(p[0], 0, p[1])
  }
  polygon(ring: V2[]) {
    const v = ring.map(p => new THREE.Vector2(p[0], p[1]))
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(v, [])) this.tri(ring[a], ring[b], ring[c])
  }
  strip(pts: V2[], width: number, round = true) {
    const w = width / 2
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], l = dist(a, b)
      if (!l) continue
      const nx = (-(b[1] - a[1]) / l) * w, nz = ((b[0] - a[0]) / l) * w
      const q: V2[] = [[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]]
      this.tri(q[0], q[1], q[2]); this.tri(q[0], q[2], q[3])
    }
    if (round && width > 1) for (const p of pts) for (let k = 0; k < 8; k++) {
      const t = (k / 8) * Math.PI * 2, u = ((k + 1) / 8) * Math.PI * 2
      this.tri(p, [p[0] + Math.cos(t) * w, p[1] + Math.sin(t) * w], [p[0] + Math.cos(u) * w, p[1] + Math.sin(u) * w])
    }
  }
  /** Ground layers share one height, so they are painted in order after the buildings and never write depth. */
  mesh(color: number, order: number, opacity = 1) {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3))
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color, depthWrite: false, transparent: opacity < 1, opacity }))
    if (opacity < 1) m.position.y = 0.06
    m.renderOrder = order + 1
    if (opacity === 1) grain(m.material)
    m.receiveShadow = true
    return m
  }
}

function photoTexture(photo: Photo) {
  const t = new THREE.CanvasTexture(photo.canvas)
  t.flipY = false
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

function photoGround(photo: Photo, order: number) {
  const h = photo.half, flat = new Flat()
  flat.polygon([[-h, -h], [h, -h], [h, h], [-h, h]])
  const m = flat.mesh(0xffffff, order)
  const uv: number[] = []
  for (let i = 0; i < flat.pos.length; i += 3) uv.push(...photo.uv([flat.pos[i], flat.pos[i + 2]]))
  m.geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  m.material.map = photoTexture(photo)
  return m
}

type Face = 'plain' | 'balcony' | 'glass'

/** One storey of one bay. Repeats across the wall. */
function windowTexture(face: Face) {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = c.getContext('2d')!
  const r = (col: string, x: number, y: number, w: number, h: number) => { g.fillStyle = col; g.fillRect(x, y, w, h) }
  r('#fff', 0, 0, 128, 128)
  if (face === 'glass') {
    r('#5f7f92', 0, 14, 128, 96); r('#7fa0b2', 0, 14, 60, 50); r('#4d6b7d', 66, 62, 62, 48)
    for (const x of [0, 62, 124]) r('#d9dde0', x, 14, 4, 96)
  } else if (face === 'balcony') {
    r('#a89f92', 14, 18, 100, 92); r('#3c4654', 26, 26, 34, 84); r('#566577', 66, 26, 36, 52)
    r('#ddd5c8', 6, 104, 116, 12); r('#5a4a42', 8, 74, 112, 4)
    for (let x = 10; x < 120; x += 9) r('#5a4a42', x, 76, 3, 30)
  } else {
    r('#e2dbcf', 0, 118, 128, 10); r('#cfc6b8', 24, 24, 72, 66); r('#434e5e', 30, 30, 60, 54); r('#6d7f95', 30, 30, 28, 54)
    r('#c9bfb0', 57, 30, 4, 54); r('#b3a898', 20, 88, 80, 7); r('#f3f3f0', 100, 60, 24, 18); r('#8b8f92', 103, 63, 12, 12)
  }
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

/** Average roof colour in the photo, lifted towards plaster, as a guess for the walls. */
function wallColour(ring: V2[], photo: Photo, out: THREE.Color) {
  let r = 0, g = 0, b = 0, n = 0
  const mid: V2 = [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length]
  for (const p of ring) for (const t of [0.35, 0.7]) {
    const c = photo.colour([mid[0] + (p[0] - mid[0]) * t, mid[1] + (p[1] - mid[1]) * t])
    r += c[0]; g += c[1]; b += c[2]; n++
  }
  out.setRGB(r / n / 255, g / n / 255, b / n / 255, THREE.SRGBColorSpace)
  return out.lerp(new THREE.Color(0xe6dccb), 0.45)
}

function buildings(area: Area, photo: Photo | null) {
  const paint = Object.fromEntries((['plain', 'balcony', 'glass'] as Face[]).map(f => [f, new THREE.MeshLambertMaterial({ map: windowTexture(f), vertexColors: true, side: THREE.DoubleSide })]))
  // The map has no photos of walls, so the face is a guess: flats get balconies, some tall blocks get glass.
  const faceOf = (b: Building): Face => (b.height > 24 ? (b.seed % 3 ? 'balcony' : 'glass') : b.height > 9 ? (b.seed % 2 ? 'balcony' : 'plain') : 'plain')
  const blocks = new Map<string, Building[]>()
  for (const b of area.buildings) {
    const key = `${Math.floor(b.ring[0][0] / 260)},${Math.floor(b.ring[0][1] / 260)},${faceOf(b)}`, list = blocks.get(key)
    if (list) list.push(b); else blocks.set(key, [b])
  }
  const roofPaint = new THREE.MeshLambertMaterial({ vertexColors: true, map: photo ? photoTexture(photo) : null })
  return [...blocks.values()].flatMap(list => buildingBlock(list, photo, paint[faceOf(list[0])], roofPaint))
}

function buildingBlock(list: Building[], photo: Photo | null, wallPaint: THREE.Material, roofPaint: THREE.Material) {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = []
  const rpos: number[] = [], rcol: number[] = [], ruv: number[] = []
  const color = new THREE.Color()
  for (const b of list) {
    const r = rng(b.seed)
    color.setHex(WALLS[Math.floor(r() * WALLS.length)]).multiplyScalar(0.88 + r() * 0.14)
    if (photo) wallColour(b.ring, photo, color).lerp(new THREE.Color(WALLS[b.seed % WALLS.length]), 0.35)
    const floors = Math.max(1, Math.round(b.height / 3.2)), h = b.height
    b.ring.forEach((a, i) => {
      const c = b.ring[(i + 1) % b.ring.length], l = dist(a, c)
      if (l < 0.05) return
      const nx = (c[1] - a[1]) / l, nz = -(c[0] - a[0]) / l, u = Math.max(l > 2 ? 1 : 0, Math.round(l / 3.4))
      // Rings run so that this order faces outwards.
      for (const [p, y, s, t] of [[a, 0, 0, 0], [a, h, 0, floors], [c, h, u, floors], [a, 0, 0, 0], [c, h, u, floors], [c, 0, u, 0]] as [V2, number, number, number][]) {
        pos.push(p[0], y, p[1]); nor.push(nx, 0, nz); uv.push(s, t); col.push(color.r, color.g, color.b)
      }
    })
    const roof = new Flat()
    roof.polygon(b.ring)
    for (let i = 0; i < roof.pos.length; i += 3) {
      rpos.push(roof.pos[i], h, roof.pos[i + 2])
      if (photo) { rcol.push(1, 1, 1); ruv.push(...photo.uv([roof.pos[i], roof.pos[i + 2]])) } else rcol.push(color.r * 0.8, color.g * 0.78, color.b * 0.76)
    }
  }
  const attr = (a: number[], n: number) => new THREE.Float32BufferAttribute(a, n)
  const wall = new THREE.BufferGeometry()
  wall.setAttribute('position', attr(pos, 3)); wall.setAttribute('normal', attr(nor, 3))
  wall.setAttribute('uv', attr(uv, 2)); wall.setAttribute('color', attr(col, 3))
  const roof = new THREE.BufferGeometry()
  roof.setAttribute('position', attr(rpos, 3)); roof.setAttribute('color', attr(rcol, 3))
  roof.setAttribute('normal', attr(rpos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3))
  if (photo) roof.setAttribute('uv', attr(ruv, 2))
  const walls = new THREE.Mesh(wall, wallPaint)
  const roofs = new THREE.Mesh(roof, roofPaint)
  for (const m of [walls, roofs]) { m.castShadow = m.receiveShadow = true }
  return [walls, roofs]
}

/** Plants a tree wherever the photo shows dark green, which is how canopy looks from above. */
function photoTrees(area: Area, photo: Photo) {
  const rand = rng(area.buildings.length + 5), gap = 6.5, reach = 780
  const taken = new Set<number>()
  const cell = (p: V2) => Math.floor((p[0] + 1000) / 3) * 1000 + Math.floor((p[1] + 1000) / 3)
  for (const r of area.roads) if (r.drivable) for (let i = 1; i < r.pts.length; i++) {
    const a = r.pts[i - 1], b = r.pts[i], l = dist(a, b), w = r.width / 2 + 1.5
    if (l) for (let d = 0; d <= l; d += 2) for (let s = -w; s <= w; s += 2) {
      taken.add(cell([a[0] + ((b[0] - a[0]) * d - (b[1] - a[1]) * s) / l, a[1] + ((b[1] - a[1]) * d + (b[0] - a[0]) * s) / l]))
    }
  }
  for (const { ring } of area.buildings) {
    const xs = ring.map(p => p[0]), zs = ring.map(p => p[1])
    for (let x = Math.min(...xs); x <= Math.max(...xs) + 3; x += 3) for (let z = Math.min(...zs); z <= Math.max(...zs) + 3; z += 3) if (inside([x, z], ring)) taken.add(cell([x, z]))
  }
  const blocks = new Map<string, { p: V2; c: number[] }[]>()
  for (let x = -reach; x < reach; x += gap) for (let z = -reach; z < reach; z += gap) {
    const p: V2 = [x + rand() * gap, z + rand() * gap]
    const [r, g, b] = photo.colour(p)
    if (g < r * 1.03 || g < b * 1.12 || r + g + b > 300 || taken.has(cell(p))) continue
    const key = `${Math.floor(p[0] / 160)},${Math.floor(p[1] / 160)}`, list = blocks.get(key)
    const tree = { p, c: [r, g, b] }
    if (list) list.push(tree); else blocks.set(key, [tree])
  }
  const leafShape = new THREE.IcosahedronGeometry(1, 1), at = leafShape.getAttribute('position')
  for (let i = 0; i < at.count; i++) {
    const k = 0.82 + 0.3 * Math.abs(Math.sin(at.getX(i) * 7 + at.getY(i) * 11 + at.getZ(i) * 5))
    at.setXYZ(i, at.getX(i) * k, at.getY(i) * k * 0.85, at.getZ(i) * k)
  }
  leafShape.computeVertexNormals()
  const trunkShape = new THREE.CylinderGeometry(0.16, 0.26, 3.4, 5, 1, true)
  const leafPaint = new THREE.MeshLambertMaterial(), trunkPaint = new THREE.MeshLambertMaterial({ color: 0x5d4a3a })
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color(), up = new THREE.Vector3(0, 1, 0)
  return [...blocks.values()].flatMap(list => {
    const leaf = new THREE.InstancedMesh(leafShape, leafPaint, list.length), trunk = new THREE.InstancedMesh(trunkShape, trunkPaint, list.length)
    list.forEach((t, i) => {
      const s = 2.5 + rand() * 1.7
      q.setFromAxisAngle(up, rand() * 6)
      leaf.setMatrixAt(i, m.compose(new THREE.Vector3(t.p[0], 3 + s * 0.75, t.p[1]), q, new THREE.Vector3(s, s, s)))
      trunk.setMatrixAt(i, m.compose(new THREE.Vector3(t.p[0], 1.7, t.p[1]), q, new THREE.Vector3(1, 1, 1)))
      leaf.setColorAt(i, c.setRGB(t.c[0] / 255, t.c[1] / 255, t.c[2] / 255, THREE.SRGBColorSpace).multiplyScalar(1.7))
    })
    leaf.castShadow = leaf.receiveShadow = true
    return [leaf, trunk]
  })
}

function trees(area: Area) {
  const spots = [...area.trees]
  const rand = rng(area.buildings.length + 5)
  // Few trees are mapped, so plant some in parks and along bigger roads.
  for (const ring of area.green) {
    const xs = ring.map(p => p[0]), zs = ring.map(p => p[1])
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]
    const want = Math.min(40, ((x1 - x0) * (z1 - z0)) / 260)
    for (let i = 0; i < want; i++) {
      const p: V2 = [x0 + rand() * (x1 - x0), z0 + rand() * (z1 - z0)]
      if (inside(p, ring)) spots.push(p)
    }
  }
  for (const r of area.roads) if (['secondary', 'tertiary', 'primary', 'residential'].includes(r.kind)) for (let i = 1; i < r.pts.length; i++) {
    const a = r.pts[i - 1], b = r.pts[i], l = dist(a, b)
    for (let d = 12; d < l; d += 30) if (rand() < 0.45) {
      const side = (r.width / 2 + 2.2) * (rand() < 0.5 ? 1 : -1)
      spots.push([a[0] + ((b[0] - a[0]) * d) / l - ((b[1] - a[1]) / l) * side, a[1] + ((b[1] - a[1]) * d) / l + ((b[0] - a[0]) / l) * side])
    }
  }
  const roads = area.roads.filter(r => r.drivable)
  const free = spots.filter(p => Math.hypot(...p) < 900 && !area.buildings.some(b => Math.abs(b.ring[0][0] - p[0]) < 80 && Math.abs(b.ring[0][1] - p[1]) < 80 && inside(p, b.ring))
    && !roads.some(r => r.pts.some((q, i) => i > 0 && near(p, r.pts[i - 1], q, r.width / 2 + 1)))).slice(0, 1400)
  const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18, 0.28, 2.6, 5), new THREE.MeshLambertMaterial({ color: 0x7a5a40 }), free.length)
  const leaf = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.9, 0), new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), free.length)
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color()
  free.forEach((p, i) => {
    const s = 0.8 + rand() * 0.8
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand() * 6)
    trunk.setMatrixAt(i, m.compose(new THREE.Vector3(p[0], 1.3 * s, p[1]), q, new THREE.Vector3(s, s, s)))
    leaf.setMatrixAt(i, m.compose(new THREE.Vector3(p[0], 3.6 * s, p[1]), q, new THREE.Vector3(s, s * 0.95, s)))
    leaf.setColorAt(i, c.setHSL(0.25 + rand() * 0.08, 0.38, 0.34 + rand() * 0.1))
  })
  for (const t of [trunk, leaf]) { t.castShadow = true; t.frustumCulled = false }
  return [trunk, leaf]
}

function inside(p: V2, ring: V2[]) {
  let c = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j]
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c
  }
  return c
}

function near(p: V2, a: V2, b: V2, r: number) {
  if (p[0] < Math.min(a[0], b[0]) - r || p[0] > Math.max(a[0], b[0]) + r || p[1] < Math.min(a[1], b[1]) - r || p[1] > Math.max(a[1], b[1]) + r) return false
  const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1
  const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2))
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t) < r
}

export function buildWorld(area: Area, photo: Photo | null, far: Photo | null) {
  const world = new THREE.Group()
  const ground = new Flat(), green = new Flat(), water = new Flat(), edge = new Flat(), road = new Flat(), path = new Flat(), line = new Flat(), kerb = new Flat()
  ground.polygon([[-6000, -6000], [6000, -6000], [6000, 6000], [-6000, 6000]])
  area.green.forEach(r => green.polygon(r))
  area.water.forEach(r => water.polygon(r))
  for (const r of area.roads) {
    if (!r.drivable) { path.strip(r.pts, r.width); continue }
    edge.strip(r.pts, r.width + 1.2)
    road.strip(r.pts, r.width)
    if (r.width < 8) continue
    // Black and white kerbs. Drawn under the asphalt, so junctions stay clear.
    if (r.width >= 9) for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i], l = dist(a, b), at = (d: number): V2 => [a[0] + ((b[0] - a[0]) * d) / l, a[1] + ((b[1] - a[1]) * d) / l]
      for (let d = 0; d + 1.2 < l; d += 2.4) kerb.strip([at(d), at(d + 1.2)], r.width + 0.9, false)
    }
    for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i], l = dist(a, b), at = (d: number): V2 => [a[0] + ((b[0] - a[0]) * d) / l, a[1] + ((b[1] - a[1]) * d) / l]
      for (let d = 2; d + 3 < l; d += 9) line.strip([at(d), at(d + 3)], 0.16)
    }
  }
  world.add(ground.mesh(photo ? 0x77745f : 0xd9b98a, 0))
  if (far) world.add(photoGround(far, 1))
  if (photo) world.add(photoGround(photo, 2))
  else world.add(green.mesh(0x9db56a, 1), water.mesh(0x5f9ea8, 2), path.mesh(0xcdb092, 3))
  world.add(edge.mesh(0x8b8578, 4), kerb.mesh(0xf2efe6, 5), road.mesh(0x55565a, 6), line.mesh(0xe9e6dc, 7), ...buildings(area, photo), ...(photo ? photoTrees(area, photo) : trees(area)))
  return world
}

export function trackLine(track: Track) {
  const group = new THREE.Group()
  const arrows = new Flat()
  for (let s = 14; s < track.length - 8; s += 9) {
    const { p, dir: d } = along(track, s), side: V2 = [-d[1], d[0]]
    const at = (f: number, w: number): V2 => [p[0] + d[0] * f + side[0] * w, p[1] + d[1] * f + side[1] * w]
    arrows.tri(at(1.6, 0), at(-0.4, 1.3), at(0.3, 0)); arrows.tri(at(1.6, 0), at(0.3, 0), at(-0.4, -1.3))
  }
  const arrowMesh = arrows.mesh(0xffd23f, 20, 0.9)
  group.add(arrowMesh)

  const { p, dir } = along(track, track.length - 4)
  const gate = new THREE.Group()
  const pole = new THREE.CylinderGeometry(0.16, 0.16, 6.4, 8), mat = new THREE.MeshLambertMaterial({ color: 0xe63946 })
  for (const x of [-6, 6]) { const m = new THREE.Mesh(pole, mat); m.position.set(x, 3.2, 0); gate.add(m) }
  const c = document.createElement('canvas'); c.width = 512; c.height = 80
  const g = c.getContext('2d')!
  for (let i = 0; i < 26; i++) for (let j = 0; j < 4; j++) { g.fillStyle = (i + j) % 2 ? '#1d1b2a' : '#fff'; g.fillRect(i * 20, j * 20, 20, 20) }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(12, 1.8), new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide }))
  flag.position.y = 5.6; gate.add(flag)
  gate.position.set(p[0], 0, p[1]); gate.rotation.y = Math.atan2(dir[0], dir[1])
  gate.traverse(o => { o.castShadow = true })
  group.add(gate)
  /** Shows only the arrows just ahead, because a loop can cross itself. */
  const showFrom = (s: number) => arrowMesh.geometry.setDrawRange(Math.max(0, Math.floor((s - 14) / 9)) * 6, 13 * 6)
  showFrom(0)
  return { group, showFrom }
}

const box = (w: number, h: number, d: number, color: number, x = 0, y = 0, z = 0) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color }))
  m.position.set(x, y, z)
  return m
}

const PAINT = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })

/** Joins the solid parts of a model into one mesh, so each model costs one draw call instead of twenty. */
function fuse(g: THREE.Group) {
  g.updateMatrixWorld(true)
  const home = g.matrixWorld.clone().invert(), parts: THREE.BufferGeometry[] = []
  g.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return
    const geo = (o.geometry as THREE.BufferGeometry).toNonIndexed().applyMatrix4(home.clone().multiply(o.matrixWorld))
    const c = (o.material as THREE.MeshLambertMaterial).color, n = geo.getAttribute('position').count
    geo.deleteAttribute('uv')
    geo.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat(), 3))
    parts.push(geo)
    o.geometry.dispose()
  })
  g.clear()
  const mesh = new THREE.Mesh(mergeGeometries(parts), PAINT.clone())
  mesh.castShadow = true
  g.add(mesh)
}

export interface Auto { root: THREE.Group; body: THREE.Group; front: THREE.Group; wheels: THREE.Object3D[] }

/** An autorickshaw, front facing +z. */
export function makeAuto(base: number, hood: number): Auto {
  const root = new THREE.Group(), body = new THREE.Group(), front = new THREE.Group(), wheels: THREE.Object3D[] = []
  root.add(body, front)
  body.add(box(1.5, 0.55, 1.7, base, 0, 0.72, -0.45), box(1.1, 0.35, 0.8, base, 0, 0.62, 0.65))
  const nose = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.58, 0.95, 10, 1, false, -Math.PI / 2, Math.PI), new THREE.MeshLambertMaterial({ color: base, side: THREE.DoubleSide }))
  nose.position.set(0, 0.95, 0.95); body.add(nose)
  body.add(box(1.5, 0.12, 2.1, hood, 0, 2.02, -0.25), box(1.5, 0.95, 0.1, hood, 0, 1.52, -1.3))
  body.add(box(1.36, 0.16, 0.6, hood, 0, 1.9, 0.72))
  for (const x of [-0.7, 0.7]) body.add(box(0.07, 1.0, 0.07, 0x2b2b33, x, 1.5, 0.75), box(0.08, 0.5, 1.0, hood, x, 1.78, -0.8))
  const glass = box(1.2, 0.72, 0.05, 0xbfe3ee, 0, 1.52, 0.98); glass.rotation.x = -0.14; body.add(glass)
  body.add(box(1.2, 0.5, 0.18, 0x3a3340, 0, 1.2, -0.85), box(0.46, 0.55, 0.3, 0xc8553d, 0, 1.28, 0.2))
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), new THREE.MeshLambertMaterial({ color: 0x8d5a3b })); head.position.set(0, 1.7, 0.2); body.add(head)
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), new THREE.MeshBasicMaterial({ color: 0xfff3c4 })); lamp.position.set(0, 1.0, 1.5); body.add(lamp)
  body.add(box(0.2, 0.12, 0.05, 0xff3b3b, -0.55, 0.85, -1.32), box(0.2, 0.12, 0.05, 0xff3b3b, 0.55, 0.85, -1.32), box(0.55, 0.16, 0.04, 0xffffff, 0, 0.62, -1.32))
  const tyre = new THREE.CylinderGeometry(0.3, 0.3, 0.18, 12); tyre.rotateZ(Math.PI / 2)
  const wheel = (x: number, z: number, to: THREE.Group) => {
    const m = new THREE.Mesh(tyre, new THREE.MeshLambertMaterial({ color: 0x24222b })); m.position.set(x, 0.3, z)
    m.add(box(0.2, 0.34, 0.07, 0xb8b8c0)); to.add(m); wheels.push(m)
  }
  wheel(-0.68, -0.85, root); wheel(0.68, -0.85, root); wheel(0, 0, front)
  front.position.z = 1.2
  fuse(body)
  root.traverse(o => { o.castShadow = true })
  return { root, body, front, wheels }
}

export function makeCow(patch: number) {
  const cow = new THREE.Group(), hide = 0xf1ebe0
  cow.add(box(0.75, 0.75, 1.6, hide, 0, 1.05, 0), box(0.77, 0.45, 0.55, patch, 0, 1.18, -0.25), box(0.45, 0.45, 0.6, hide, 0, 1.45, 1.05),
    box(0.34, 0.24, 0.2, 0xd99a94, 0, 1.36, 1.42), box(0.3, 0.3, 0.42, hide, 0, 1.55, 0.05), box(0.08, 0.7, 0.08, hide, 0, 0.95, -0.85))
  for (const x of [-0.25, 0.25]) {
    for (const z of [-0.6, 0.6]) cow.add(box(0.17, 0.72, 0.17, hide, x, 0.36, z))
    cow.add(box(0.07, 0.26, 0.07, 0x5b4a3a, x * 0.75, 1.8, 0.95), box(0.26, 0.1, 0.12, patch, x * 1.35, 1.56, 0.9))
  }
  fuse(cow)
  return cow
}
