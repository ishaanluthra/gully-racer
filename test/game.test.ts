import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { dist } from '../src/geo'
import { Ground, speedOf, step, steerTowards, type Body } from '../src/drive'
import { measure, sampler, toUtm } from '../src/heights'
import { parseArea, readPin, searchSteps, type Area } from '../src/osm'
import { barricadeSpots, parkedCars, Signals, Traffic } from '../src/street'
import { advance, along, makeTrack } from '../src/track'

const load = (id: string): Area => {
  const d = JSON.parse(readFileSync(new URL(`../public/areas/${id}.json`, import.meta.url), 'utf8'))
  return parseArea(d, d.elements)
}
const heights = (id: string, a: Area) => {
  const z = inflateSync(readFileSync(new URL(`../public/areas/${id}.heights`, import.meta.url)))
  const buf = new Uint8Array(z).buffer, [zone, x0, y1, w, h] = new Float64Array(buf, 0, 5)
  return sampler(a, { zone, x0, y1, w, h, data: new Uint8Array(buf, 40) })
}
const areas = { jiit62: load('jiit62'), cp: load('cp') }
const car = (p: [number, number], heading = 0): Body => ({ p, v: [0, 0], heading, steer: 0, slip: 0, onRoad: true })

describe.each(Object.entries(areas))('%s', (_, area) => {
  it('has roads and buildings', () => {
    expect(area.roads.length).toBeGreaterThan(50)
    expect(area.buildings.length).toBeGreaterThan(150)
  })

  it('makes the same connected track every time', () => {
    for (const seed of [1, 2, 3]) {
      const t = makeTrack(area, seed)
      expect(makeTrack(area, seed).pts).toEqual(t.pts)
      expect(t.length).toBeGreaterThan(700)
      expect(t.length).toBeLessThan(4000)
      for (let i = 1; i < t.pts.length; i++) expect(dist(t.pts[i], t.pts[i - 1])).toBeLessThanOrEqual(t.step + 0.01)
    }
  })

  it('keeps barricades off the route', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const t = makeTrack(area, seed)
      for (const { p } of barricadeSpots(t)) expect(Math.min(...t.pts.map(q => dist(p, q)))).toBeGreaterThanOrEqual(5)
    }
  })

  it('can be driven start to finish without getting stuck', () => {
    const ground = new Ground(area, parkedCars(area))
    for (const seed of [1, 2, 3]) {
      const track = makeTrack(area, seed)
      const from = along(track, 0)
      const b = car(from.p, Math.atan2(from.dir[0], from.dir[1]))
      let s = 0, time = 0
      while (s < track.length - 6 && time < 400) {
        s = advance(track, s, b.p).s
        const steer = steerTowards(b, along(track, s + 9).p)
        step(b, { gas: Math.abs(steer) > 0.6 && speedOf(b) > 7 ? -1 : speedOf(b) < 15 ? 1 : 0, steer, drift: false }, ground, 1 / 60)
        time += 1 / 60
      }
      expect(s, `seed ${seed} got to ${s} of ${track.length}`).toBeGreaterThanOrEqual(track.length - 6)
    }
  })
})

describe('driving', () => {
  const box: Area = {
    name: 'box', lat: 0, lon: 0, water: [], green: [], trees: [], walls: [], pillars: [], gates: [], poles: [], rails: [], signals: [], signs: [],
    roads: [{ pts: [[0, -50], [0, 50]], nodes: [1, 2], kind: 'residential', width: 8, drivable: true }],
    buildings: [{ ring: [[-10, 20], [10, 20], [10, 30], [-10, 30]], height: 6, seed: 1 }],
  }
  it('stops at walls instead of passing through', () => {
    const ground = new Ground(box), b = car([0, 0])
    for (let i = 0; i < 600; i++) step(b, { gas: 1, steer: 0, drift: false }, ground, 1 / 60)
    expect(b.p[1]).toBeLessThan(20)
  })
  it('turns right (west) when facing south', () => {
    const ground = new Ground(box), b = car([0, -40])
    for (let i = 0; i < 60; i++) step(b, { gas: 1, steer: 1, drift: false }, ground, 1 / 60)
    expect(b.p[0]).toBeLessThan(0)
  })
  it('ignores shortcuts', () => {
    const t = makeTrack(areas.jiit62, 1)
    expect(advance(t, 0, along(t, t.length / 2).p).s).toBe(0)
  })
})

it('falls back from a building to its area, but never to the city alone', () => {
  expect(searchSteps('Some Kunj, Hauz Khas, Delhi')).toEqual(['Some Kunj, Hauz Khas, Delhi', 'Kunj Hauz Khas Delhi', 'Hauz Khas Delhi', 'Khas Delhi'])
  expect(searchSteps('Delhi')).toEqual(['Delhi'])
})

it('reads coordinates and Google Maps links', () => {
  const at = (s: string) => { const p = readPin(s); return p && [p.lat, p.lon] }
  expect(at('28.6304, 77.3721')).toEqual([28.6304, 77.3721])
  expect(at('(-33.8568, 151.2153)')).toEqual([-33.8568, 151.2153])
  expect(at('https://www.google.com/maps/@28.6304,77.3721,17z')).toEqual([28.6304, 77.3721])
  expect(at('https://www.google.com/maps/place/JIIT/@28.63,77.37,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d28.6304!4d77.3721')).toEqual([28.6304, 77.3721])
  expect(at('https://www.google.com/maps?q=28.6304%2C77.3721')).toEqual([28.6304, 77.3721])
  expect(readPin('https://www.google.co.in/maps/place/India+Gate,+Kartavya+Path,+New+Delhi/@28.61,77.22,17z/data=!8m2!3d28.612912!4d77.2295097')).toEqual({ name: 'India Gate, Kartavya Path', lat: 28.612912, lon: 77.2295097 })
  expect(readPin(`https://www.google.com/maps/place/28%C2%B037'49.4%22N+77%C2%B022'19.6%22E/@28.6304,77.3721,17z`)?.name).toBe('Your pin')
  expect(at('Sector 62, Noida')).toBeNull()
  expect(at('https://maps.app.goo.gl/abc123')).toBeNull()
})

it('converts to map-grid metres', () => {
  // Reference point: the middle of zone 43 on the equator, and one degree north of it.
  expect(toUtm(0, 75, 43)).toEqual([500000, 0])
  expect(Math.abs(toUtm(1, 75, 43)[1] - 110530)).toBeLessThan(15)
})

it('measures taller buildings as taller', () => {
  // Buildings whose real height is written in the map are the check on the satellite readings.
  const known = JSON.parse(readFileSync(new URL('../public/areas/jiit62.json', import.meta.url), 'utf8')).elements.filter((e: any) => e.tags?.building && +e.tags['building:levels'] > 0)
  const at = heights('jiit62', areas.jiit62)
  const pairs = areas.jiit62.buildings.flatMap(b => { const e = known.find((k: any) => k.id === b.seed); const h = e && measure(b, at); return h ? [[+e.tags['building:levels'], h]] : [] })
  const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length
  const low = pairs.filter(p => p[0] <= 4).map(p => p[1]), tall = pairs.filter(p => p[0] >= 10).map(p => p[1])
  console.log('levels vs metres', JSON.stringify(pairs.map(p => [p[0], Math.round(p[1])])))
  expect(low.length && tall.length).toBeTruthy()
  expect(mean(tall)).toBeGreaterThan(mean(low) * 2)
})

it('never gives crossing roads a green light together, and traffic stops at red', () => {
  const signals = new Signals(areas.cp), traffic = new Traffic(areas.cp)
  expect(signals.list.length).toBeGreaterThan(3)
  const side = new Map<string, number>(), passed = { green: 0, amber: 0, red: 0 }
  for (let i = 0; i < 90 * 30; i++) {
    signals.step(1 / 30); traffic.step(1 / 30, signals)
    expect(signals.light(true) === 'green' && signals.light(false) === 'green').toBe(false)
    traffic.movers.forEach((v, k) => {
      if (v.kind === 'person') return
      const f = [Math.sin(v.heading), Math.cos(v.heading)]
      signals.list.forEach((s, j) => {
        const dx = s.p[0] - v.p[0], dz = s.p[1] - v.p[1], id = `${k},${j}`
        if (Math.hypot(dx, dz) > 15 || s.dir[0] * f[0] + s.dir[1] * f[1] < 0.7) { side.delete(id); return }
        const ahead = dx * f[0] + dz * f[1] - 4, was = side.get(id)
        if (was !== undefined && was > 0 && ahead <= 0) passed[signals.light(s.ns)]++
        side.set(id, ahead)
      })
    })
  }
  console.log('crossed the line on', JSON.stringify(passed))
  expect(passed.green).toBeGreaterThan(10)
  expect(passed.red).toBeLessThan(passed.green * 0.1)
})
