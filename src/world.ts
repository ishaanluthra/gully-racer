import * as THREE from 'three'
import { dist, rng, type V2 } from './geo'
import { buildings, type Lod } from './facade'
import { leafCards, leafTexture } from './models'
import type { Area } from './osm'
import type { Photo } from './photo'
import { along, type Track } from './track'

export const SKY = 0xc9d3d6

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
    const key = `${Math.floor(p[0] / 110)},${Math.floor(p[1] / 110)}`, list = blocks.get(key)
    const tree = { p, c: [r, g, b] }
    if (list) list.push(tree); else blocks.set(key, [tree])
  }
  const leafShape = new THREE.IcosahedronGeometry(1, 1), at = leafShape.getAttribute('position')
  for (let i = 0; i < at.count; i++) {
    const k = 0.82 + 0.3 * Math.abs(Math.sin(at.getX(i) * 7 + at.getY(i) * 11 + at.getZ(i) * 5))
    at.setXYZ(i, at.getX(i) * k, at.getY(i) * k * 0.85, at.getZ(i) * k)
  }
  leafShape.computeVertexNormals()
  const trunkShape = new THREE.CylinderGeometry(0.13, 0.26, 4, 7, 1, true), cards = leafCards()
  const cardPaint = new THREE.MeshLambertMaterial({ map: leafTexture(), alphaTest: 0.4, side: THREE.DoubleSide })
  const leafPaint = new THREE.MeshLambertMaterial(), trunkPaint = new THREE.MeshLambertMaterial({ color: 0x5d4a3a })
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color(), up = new THREE.Vector3(0, 1, 0)
  return [...blocks].map(([key, list]): Lod => {
    const leaf = new THREE.InstancedMesh(leafShape, leafPaint, list.length), trunk = new THREE.InstancedMesh(trunkShape, trunkPaint, list.length)
    list.forEach((t, i) => {
      const s = 2.5 + rand() * 1.7
      q.setFromAxisAngle(up, rand() * 6)
      leaf.setMatrixAt(i, m.compose(new THREE.Vector3(t.p[0], 3 + s * 0.75, t.p[1]), q, new THREE.Vector3(s, s, s)))
      trunk.setMatrixAt(i, m.compose(new THREE.Vector3(t.p[0], 2, t.p[1]), q, new THREE.Vector3(1, 1, 1)))
      leaf.setColorAt(i, c.setRGB(t.c[0] / 255, t.c[1] / 255, t.c[2] / 255, THREE.SRGBColorSpace).multiplyScalar(1.7))
    })
    leaf.castShadow = leaf.receiveShadow = true
    const leaves = new THREE.InstancedMesh(cards, cardPaint, list.length)
    leaves.instanceMatrix = leaf.instanceMatrix; leaves.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(list.length * 3), 3)
    for (let i = 0; i < list.length; i++) { leaf.getColorAt(i, c); leaves.setColorAt(i, c.multiplyScalar(1.9)) }
    leaves.castShadow = true; trunk.castShadow = true
    const near = new THREE.Group(), far = new THREE.Group(), [bx, bz] = key.split(',').map(Number)
    near.add(leaves, trunk); far.add(leaf)
    return { at: [(bx + 0.5) * 110, (bz + 0.5) * 110], near, far }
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
  const roofMap = photo ? photoTexture(photo) : null
  const { meshes, lods } = buildings(area, photo, roofMap)
  if (photo) lods.push(...photoTrees(area, photo)); else world.add(...trees(area))
  for (const l of lods) { world.add(l.near); if (l.far) world.add(l.far) }
  world.add(edge.mesh(0x8b8578, 4), kerb.mesh(0xf2efe6, 5), road.mesh(0x55565a, 6), line.mesh(0xe9e6dc, 7), ...meshes)
  /** Shows doors, balconies and real leaves nearby, and simple shapes further off. */
  const focus = (p: V2, reach: number) => { for (const l of lods) { const near = dist(l.at, p) < (l.far ? reach * 0.6 : reach); l.near.visible = near; if (l.far) l.far.visible = !near } }
  focus([0, 0], 230)
  return { group: world, focus }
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


export function makeSky() {
  const sky = new THREE.Mesh(new THREE.SphereGeometry(800, 24, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms: { low: { value: new THREE.Color(SKY) }, high: { value: new THREE.Color(0x7fa6c4) }, sun: { value: new THREE.Vector3(70, 95, 45).normalize() } },
    vertexShader: 'varying vec3 d; void main() { d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 d; uniform vec3 low; uniform vec3 high; uniform vec3 sun;
float h(vec2 p) { p = fract(p * vec2(0.1031, 0.1137)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
void main() {
  vec3 v = normalize(d); float y = max(v.y, 0.0);
  vec3 c = mix(low, high, smoothstep(0.02, 0.6, y));
  vec2 p = v.xz / (y + 0.16) * 1.6; float cloud = n(p) * 0.5 + n(p * 2.1) * 0.3 + n(p * 4.3) * 0.2;
  c = mix(c, vec3(0.93, 0.94, 0.94), smoothstep(0.52, 0.8, cloud) * smoothstep(0.06, 0.3, y) * 0.7);
  c += vec3(1.0, 0.86, 0.62) * (pow(max(dot(v, sun), 0.0), 40.0) * 0.35);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`,
  }))
  sky.renderOrder = -10; sky.frustumCulled = false
  return sky
}
