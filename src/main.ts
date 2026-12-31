import '@fontsource/baloo-2/600.css'
import '@fontsource/baloo-2/700.css'
import '@fontsource/baloo-2/800.css'
import './style.css'
import * as THREE from 'three'
import { forward, Ground, pushOut, speedOf, step, steerTowards, type Body, type Controls } from './drive'
import { clamp, dist, rng, type V2 } from './geo'
import { findPlace, loadArea, loadBundled, whereAmI, type Area } from './osm'
import { loadPhoto } from './photo'
import { Sound } from './sound'
import { barricades, buildStreet, parkedCars, Traffic } from './street'
import { advance, along, makeTrack, type Track } from './track'
import { buildWorld, makeAuto, makeCow, SKY, trackLine, type Auto } from './world'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
type State = 'menu' | 'count' | 'race' | 'done'

// ---------- scene ----------
const view = $<HTMLCanvasElement>('view')
const renderer = new THREE.WebGLRenderer({ canvas: view, antialias: true, powerPreference: 'high-performance' })
renderer.shadowMap.enabled = true
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
const scene = new THREE.Scene()
scene.background = new THREE.Color(SKY)
scene.fog = new THREE.Fog(SKY, 160, 620)
const camera = new THREE.PerspectiveCamera(62, 1, 0.3, 900)
scene.add(new THREE.HemisphereLight(0xe8f0f5, 0x8f8a78, 2.4))
const sun = new THREE.DirectionalLight(0xfff0d6, 2.8)
sun.castShadow = true
sun.shadow.mapSize.set(1024, 1024)
sun.shadow.normalBias = 0.12
Object.assign(sun.shadow.camera, { left: -70, right: 70, top: 70, bottom: -70, near: 1, far: 320 })
scene.add(sun, sun.target)
const SUN = new THREE.Vector3(70, 95, 45)

function resize() {
  renderer.setSize(innerWidth, innerHeight, false)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
}
addEventListener('resize', resize)
resize()

// ---------- game state ----------
const sound = new Sound()
const player: Body = { p: [0, 0], v: [0, 0], heading: 0, steer: 0, slip: 0, onRoad: true }
const playerAuto = makeAuto(0x1f8a4c, 0xffc72c)
scene.add(playerAuto.root)

interface Rival { name: string; auto: Auto; s: number; speed: number; lane: number; pace: number; p: V2; heading: number; done?: number }
const rivals: Rival[] = [
  { name: 'Bunty', auto: makeAuto(0xe63946, 0xfff1d0), pace: 14.6 },
  { name: 'Pinky', auto: makeAuto(0xd6518f, 0x2b2b3a), pace: 13.6 },
  { name: 'Sharma ji', auto: makeAuto(0x2f6fb0, 0xffa630), pace: 12.5 },
].map(r => ({ ...r, s: 0, speed: 0, lane: 0, p: [0, 0] as V2, heading: 0 }))
rivals.forEach(r => scene.add(r.auto.root))

let state: State = 'menu'
let area: Area | null = null
let ground: Ground
let track: Track
let seed = 1
let world: THREE.Group | null = null
let line: ReturnType<typeof trackLine> | null = null
let cows: { p: V2; s: number; lane: number; mesh: THREE.Group; mooed: number }[] = []
let progress = 0, clock = 0, countdown = 0, offTrack = 0, shake = 0
let target: number | null = null
let mapImage: HTMLCanvasElement
let traffic: Traffic | null = null
let street: THREE.Group | null = null
let barriers: ReturnType<typeof barricades> | null = null

const auto = import.meta.env.DEV && new URLSearchParams(location.search).has('auto')

function setState(s: State) { state = s; document.body.dataset.state = s; $('result').hidden = s !== 'done' }
const format = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`
const bestKey = () => `gully:best:${area!.lat.toFixed(4)},${area!.lon.toFixed(4)}:${seed}`

function drop(g: THREE.Object3D | null) {
  if (!g) return
  scene.remove(g)
  g.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return
    o.geometry.dispose()
    const m = o.material as THREE.MeshLambertMaterial
    if (o instanceof THREE.InstancedMesh) o.dispose()
    m.map?.dispose(); m.dispose()
  })
}

async function useArea(next: Area, nextSeed = 1) {
  makeTrack(next, nextSeed) // throws before anything is replaced if there is no track here
  const [photo, far] = await Promise.all([loadPhoto(next, 18, 850), loadPhoto(next, 15, 3000)])
  area = next
  const parked = parkedCars(next)
  ground = new Ground(next, parked)
  drop(world)
  scene.add((world = buildWorld(next, photo, far)))
  drop(street); drop(traffic?.mesh ?? null)
  scene.add((street = buildStreet(next, parked)))
  traffic = new Traffic(next)
  scene.add(traffic.mesh)
  mapImage = drawMap(next)
  useTrack(nextSeed)
}

function useTrack(n: number) {
  seed = n
  track = makeTrack(area!, seed)
  drop(line?.group ?? null)
  line = trackLine(track)
  scene.add(line.group)
  drop(barriers?.group ?? null)
  barriers = barricades(track)
  scene.add(barriers.group)
  cows.forEach(c => drop(c.mesh))
  cows = []
  const rand = rng(seed * 31 + 3)
  for (let s = 90; s < track.length - 50; s += 65 + rand() * 70) {
    const { p, dir } = along(track, s), lane = (1.5 + rand() * 1.5) * (rand() < 0.5 ? 1 : -1)
    const mesh = makeCow([0x6b4a35, 0x33302f, 0xb07d4f][Math.floor(rand() * 3)])
    const at: V2 = [p[0] - dir[1] * lane, p[1] + dir[0] * lane]
    mesh.position.set(at[0], 0, at[1]); mesh.rotation.y = rand() * 6
    scene.add(mesh); cows.push({ p: at, s, lane, mesh, mooed: -9 })
  }
  lineUp()
}

function lineUp() {
  const place = (s: number, lane: number) => {
    const { p, dir } = along(track, s)
    return { p: [p[0] - dir[1] * lane, p[1] + dir[0] * lane] as V2, heading: Math.atan2(dir[0], dir[1]) }
  }
  Object.assign(player, place(2, 1.3), { v: [0, 0], steer: 0, slip: 0 })
  rivals.forEach((r, i) => Object.assign(r, { s: 2 + (i + 1) * 3.4, lane: i % 2 ? 1.3 : -1.3, speed: 0, done: undefined }, place(2 + (i + 1) * 3.4, i % 2 ? 1.3 : -1.3)))
  progress = clock = offTrack = 0
  camReady = false
}

function startRace() {
  sound.start()
  lineUp()
  countdown = 3.2
  setState('count')
  ;(document.activeElement as HTMLElement | null)?.blur()
}

function finish() {
  const place = 1 + rivals.filter(r => r.done !== undefined).length
  const best = Number(localStorage.getItem(bestKey())) || Infinity
  if (clock < best) localStorage.setItem(bestKey(), clock.toFixed(2))
  const verdicts = ['King of the gully!', 'So close!', 'Third is a medal.', 'Even Sharma ji won.']
  $('verdict').textContent = target && clock < target ? 'Challenge beaten!' : verdicts[place - 1]
  $('time').textContent = `${format(clock)} · ${['1st', '2nd', '3rd', '4th'][place - 1]}`
  $('best').textContent = target ? `Time to beat: ${format(target)}` : clock < best ? 'New best on this track' : `Your best: ${format(best)}`
  $('share').textContent = 'Copy challenge link'
  if (place === 1) sound.win(); else sound.beep(true)
  setState('done')
  $('again').focus()
}

// ---------- input ----------
const keys = new Set<string>()
const names: Record<string, string> = { ArrowUp: 'gas', KeyW: 'gas', ArrowDown: 'brake', KeyS: 'brake', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', Space: 'drift' }
const coarse = matchMedia('(pointer: coarse)').matches
addEventListener('keydown', e => {
  if (e.target instanceof HTMLInputElement || state === 'menu' || state === 'done') return
  if (names[e.code]) { keys.add(names[e.code]); e.preventDefault() }
  if (e.repeat) return
  if (e.code === 'KeyH') sound.horn()
  if (e.code === 'KeyM') sound.toggle()
  if (e.code === 'KeyR' && state === 'race') backToTrack()
  if (e.code === 'Escape') setState('menu')
})
addEventListener('keyup', e => keys.delete(names[e.code]))
addEventListener('blur', () => keys.clear())
for (const b of document.querySelectorAll<HTMLButtonElement>('#touch button')) {
  const k = b.dataset.key!
  b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); keys.add(k); b.classList.add('on') })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(type, () => { keys.delete(k); b.classList.remove('on') })
}

function controls(): Controls {
  if (auto) {
    const steer = steerTowards(player, along(track, progress + 9).p), v = speedOf(player)
    return { gas: Math.abs(steer) > 0.6 && v > 7 ? -1 : v < 16 ? 1 : 0, steer, drift: false }
  }
  const gas = keys.has('brake') ? -1 : keys.has('gas') || coarse ? 1 : 0
  return { gas, steer: Number(keys.has('right')) - Number(keys.has('left')), drift: keys.has('drift') }
}

function backToTrack() {
  const { p, dir } = along(track, progress)
  Object.assign(player, { p, v: [0, 0], heading: Math.atan2(dir[0], dir[1]), steer: 0, slip: 0 })
  offTrack = 0
}

// ---------- simulation ----------
function tick(dt: number) {
  if (state === 'count') {
    const before = Math.ceil(countdown - 0.2)
    countdown -= dt
    const now = Math.ceil(countdown - 0.2)
    if (now !== before) sound.beep(now === 0)
    if (countdown <= 0.2) setState('race')
    return
  }
  if (state !== 'race' && state !== 'done') return
  clock += state === 'race' ? dt : 0
  const input = state === 'race' ? controls() : { gas: -0.4 * Math.sign(Math.max(0, speedOf(player) - 0.6)), steer: 0, drift: false }
  let hit = step(player, input, ground, dt)

  for (const c of cows) {
    if (dist(c.p, player.p) > 6) continue
    const h = pushOut(player, c.p, 1.9)
    if (h > 1 && clock - c.mooed > 1.2) { c.mooed = clock; sound.moo() }
    hit = Math.max(hit, h)
  }
  traffic?.step(dt)
  for (const c of traffic?.cars ?? []) hit = Math.max(hit, pushOut(player, c.p, 2.1))
  for (const p of barriers?.spots ?? []) hit = Math.max(hit, pushOut(player, p, 1.7))
  for (const r of rivals) {
    const h = pushOut(player, r.p, 1.9)
    if (h > 0) { r.speed *= 0.9; hit = Math.max(hit, h) }
    driveRival(r, dt)
  }
  if (hit > 3) { sound.bump(hit); shake = Math.min(0.6, hit / 22) }
  sound.drive(speedOf(player), Math.max(0, input.gas), state === 'race')

  const a = advance(track, progress, player.p)
  progress = a.s
  offTrack = a.off > 26 ? offTrack + dt : 0
  if (state === 'race' && progress >= track.length - track.step * 1.5) finish()
}

function driveRival(r: Rival, dt: number) {
  if (r.s >= track.length - 1) { r.done ??= clock; return }
  const here = along(track, r.s).dir, soon = along(track, r.s + 10).dir
  const bend = 1 - (here[0] * soon[0] + here[1] * soon[1])
  // Rivals ease off when far ahead and push when behind, so races stay close.
  const want = clamp(r.pace * (1 + clamp((progress - r.s) / 260, -0.16, 0.2)) * (1 - bend * 0.75), 5, 20)
  r.speed += clamp(want - r.speed, -14 * dt, 6.5 * dt)
  r.s += r.speed * dt
  const cow = cows.find(c => c.s > r.s - 3 && c.s < r.s + 24)
  const lane = cow ? -Math.sign(cow.lane) * 1.5 : Math.sin(r.s / 40 + r.pace) * 1.3
  r.lane += clamp(lane - r.lane, -2.6 * dt, 2.6 * dt)
  const { p, dir } = along(track, r.s)
  const next: V2 = [p[0] - dir[1] * r.lane, p[1] + dir[0] * r.lane]
  r.p = [r.p[0] + (next[0] - r.p[0]) * Math.min(1, dt * 10), r.p[1] + (next[1] - r.p[1]) * Math.min(1, dt * 10)]
  const h = Math.atan2(dir[0], dir[1])
  r.heading += Math.atan2(Math.sin(h - r.heading), Math.cos(h - r.heading)) * Math.min(1, dt * 7)
}

// ---------- drawing ----------
function pose(a: Auto, p: V2, heading: number, speed: number, steer: number, slip: number, t: number, dt: number) {
  a.root.position.set(p[0], 0, p[1])
  a.root.rotation.y = heading
  a.front.rotation.y = -steer * 0.5
  const fast = Math.min(1, Math.abs(speed) / 14)
  a.body.rotation.z += (steer * fast * 0.13 + clamp(slip, -6, 6) * 0.018 - a.body.rotation.z) * Math.min(1, dt * 8)
  a.body.position.y = Math.sin(t * 31 + p[0]) * 0.012 * (0.4 + fast)
  for (const w of a.wheels) w.rotation.x += (speed / 0.3) * dt
}

let camReady = false
const camAt = new THREE.Vector3(), look = new THREE.Vector3()
function moveCamera(t: number, dt: number) {
  if (state === 'menu') {
    const a = t * 0.05
    camera.position.set(Math.sin(a) * 190, 120, Math.cos(a) * 190)
    // Keep the middle of the map clear of the menu panel.
    camera.setViewOffset(innerWidth, innerHeight, innerWidth > 800 ? -innerWidth * 0.16 : 0, 0, innerWidth, innerHeight)
    camera.lookAt(0, 0, 0)
    sun.position.copy(SUN); sun.target.position.set(0, 0, 0)
    camReady = false
    return
  }
  camera.clearViewOffset()
  const f = forward(player.heading), v = speedOf(player)
  camAt.set(player.p[0] - f[0] * (6.6 + v * 0.07), 3.3 + v * 0.02, player.p[1] - f[1] * (6.6 + v * 0.07))
  look.set(player.p[0] + f[0] * 7, 1.3, player.p[1] + f[1] * 7)
  if (!camReady) camera.position.copy(camAt); else camera.position.lerp(camAt, 1 - Math.exp(-dt * 7))
  camReady = true
  shake *= Math.exp(-dt * 7)
  camera.position.y += Math.sin(t * 70) * shake * 0.3
  camera.lookAt(look)
  const fov = 60 + clamp(v, 0, 26) * 0.55
  if (Math.abs(fov - camera.fov) > 0.1) { camera.fov += (fov - camera.fov) * Math.min(1, dt * 4); camera.updateProjectionMatrix() }
  sun.target.position.set(player.p[0] + f[0] * 25, 0, player.p[1] + f[1] * 25)
  sun.position.copy(sun.target.position).add(SUN)
}

const MAP_SCALE = 0.9
function drawMap(a: Area) {
  const c = document.createElement('canvas')
  c.width = c.height = 1700 * MAP_SCALE
  const g = c.getContext('2d')!
  g.scale(MAP_SCALE, MAP_SCALE); g.translate(850, 850)
  const path = (pts: V2[]) => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))) }
  g.fillStyle = '#48435a'
  for (const b of a.buildings) { path(b.ring); g.fill() }
  g.strokeStyle = '#a7a1b8'; g.lineCap = g.lineJoin = 'round'
  for (const r of a.roads) if (r.drivable) { g.lineWidth = r.width; path(r.pts); g.stroke() }
  return c
}

const mapCtx = $<HTMLCanvasElement>('map').getContext('2d')!
function drawMinimap() {
  const g = mapCtx, zoom = 1.25
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.clearRect(0, 0, 320, 320)
  g.translate(160, 200); g.rotate(player.heading + Math.PI); g.scale(zoom, zoom); g.translate(-player.p[0], -player.p[1])
  g.drawImage(mapImage, -850, -850, 1700, 1700)
  g.strokeStyle = '#ffd23f'; g.lineWidth = 6; g.lineJoin = 'round'
  g.beginPath()
  for (let s = progress; s <= Math.min(track.length, progress + 420); s += 8) { const { p } = along(track, s); g.lineTo(p[0], p[1]) }
  g.stroke()
  const dot = (p: V2, r: number, color: string) => { g.fillStyle = color; g.strokeStyle = '#1d1b2a'; g.lineWidth = 2.5; g.beginPath(); g.arc(p[0], p[1], r, 0, 7); g.fill(); g.stroke() }
  dot(along(track, track.length).p, 8, '#fff')
  for (const r of rivals) dot(r.p, 6.5, '#e63946')
  dot(player.p, 9, '#38c172')
}

const hud = { pos: $('pos').querySelector('strong')!, speed: $('speed').querySelector('strong')!, clock: $('clock'), hint: $('hint'), count: $('count') }
const put = (el: Element, text: string) => { if (el.textContent !== text) el.textContent = text }
function drawHud() {
  put(hud.pos, String(1 + rivals.filter(r => r.s > progress + 1).length))
  put(hud.speed, String(Math.round(Math.abs(speedOf(player)) * 3.6)))
  put(hud.clock, format(clock))
  const ahead = along(track, progress).dir, f = forward(player.heading)
  const backwards = speedOf(player) > 4 && ahead[0] * f[0] + ahead[1] * f[1] < -0.6
  put(hud.hint, offTrack > 0.8 ? (coarse ? 'Follow the yellow arrows' : 'Off the track. Press R to go back') : backwards ? 'Wrong way' : '')
  put(hud.count, state === 'count' ? String(Math.max(1, Math.ceil(countdown - 0.2))) : state === 'race' && clock < 0.7 ? 'GO' : '')
}

let last = performance.now(), pile = 0, frames = 0, slow = 0
function frame(now: number) {
  requestAnimationFrame(frame)
  const dt = Math.min(0.1, (now - last) / 1000), t = now / 1000
  last = now
  if (!area) return
  pile = Math.min(pile + dt, 0.1)
  while (pile >= 1 / 60) { tick(1 / 60); pile -= 1 / 60 }
  const showCars = state !== 'menu'
  playerAuto.root.visible = showCars
  pose(playerAuto, player.p, player.heading, speedOf(player), player.steer, player.slip, t, dt)
  for (const r of rivals) { r.auto.root.visible = showCars; pose(r.auto, r.p, r.heading, r.speed, 0, 0, t, dt) }
  line?.showFrom(progress)
  moveCamera(t, dt)
  drawHud()
  if (showCars) drawMinimap()
  renderer.render(scene, camera)
  // On slow machines, trade sharpness for smoothness.
  if (dt > 1 / 40) slow++
  if (++frames >= 90) {
    if (slow > 45 && renderer.getPixelRatio() > 0.75) { renderer.setPixelRatio(Math.max(0.75, renderer.getPixelRatio() * 0.8)); resize() }
    frames = slow = 0
  }
}

// ---------- menu ----------
const status = (text: string, bad = false) => { $('status').textContent = text; $('status').classList.toggle('bad', bad) }
const go = $<HTMLButtonElement>('go')
async function load(job: () => Promise<Area>, message: string, startSeed = 1) {
  go.disabled = true; go.textContent = 'Loading map'
  status(message)
  try {
    await useArea(await job(), startSeed)
    status(area!.name)
  } catch (e) {
    status(e instanceof Error && !(e instanceof TypeError) ? e.message : 'No connection to the map. Check your internet and try again.', true)
  }
  go.disabled = !area; go.textContent = area ? 'Start race' : 'Pick a place first'
}

$('search').addEventListener('submit', e => {
  e.preventDefault()
  const q = $<HTMLInputElement>('place').value.trim()
  if (!q || go.disabled && area) return
  target = null; $('challenge').hidden = true
  void load(async () => loadArea(await findPlace(q)), 'Building your streets. This can take 10 seconds.')
})
$('near').addEventListener('click', () => {
  if (go.disabled && area) return
  target = null; $('challenge').hidden = true
  void load(async () => loadArea(await whereAmI()), 'Finding your streets. This can take 10 seconds.')
})
go.addEventListener('click', startRace)
$('again').addEventListener('click', startRace)
$('next').addEventListener('click', () => { target = null; useTrack(seed + 1); startRace() })
$('move').addEventListener('click', () => { setState('menu'); $('place').focus() })
$('share').addEventListener('click', async () => {
  const q = new URLSearchParams({ at: `${area!.lat.toFixed(5)},${area!.lon.toFixed(5)}`, n: area!.name, s: String(seed), t: clock.toFixed(1) })
  const url = `${location.origin}${location.pathname}?${q}`
  try { await navigator.clipboard.writeText(url); $('share').textContent = 'Link copied' } catch { prompt('Copy this link', url) }
})

function sharedRace() {
  const q = new URLSearchParams(location.search)
  const [lat, lon] = (q.get('at') ?? '').split(',').map(Number)
  if (!q.has('at') || !(Math.abs(lat) <= 85) || !(Math.abs(lon) <= 180)) return null
  const t = Number(q.get('t')), s = Math.floor(Number(q.get('s')))
  return { place: { lat, lon, name: (q.get('n') ?? 'Shared track').slice(0, 80) }, seed: s > 0 && s < 1e6 ? s : 1, time: t > 5 && t < 3600 ? t : null }
}

const shared = sharedRace()
if (shared) {
  target = shared.time
  if (target) { $('challenge').textContent = `A friend dares you to beat ${format(target)}`; $('challenge').hidden = false }
  // The two built-in areas load from this site; everything else comes from OpenStreetMap.
  const builtIn = ({ '28.63040,77.37210': 'jiit62', '28.63150,77.21670': 'cp' } as Record<string, string>)[`${shared.place.lat.toFixed(5)},${shared.place.lon.toFixed(5)}`]
  void load(() => (builtIn ? loadBundled(builtIn) : loadArea(shared.place)), 'Loading the track', shared.seed)
} else void load(() => loadBundled('jiit62'), 'Loading the map')
requestAnimationFrame(frame)

if (import.meta.env.DEV) Object.assign(window, {
  gully: { renderer, player, rivals, get: () => ({ state, progress, clock, length: track?.length, cows: cows.length, calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, lost: renderer.getContext().isContextLost(), ratio: renderer.getPixelRatio() }), run: (seconds: number) => { for (let i = 0; i < seconds * 60 && state !== 'done'; i++) tick(1 / 60) } },
})
