import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { dist } from '../src/geo'
import { Ground, speedOf, step, steerTowards, type Body } from '../src/drive'
import { parseArea, readPin, searchSteps, type Area } from '../src/osm'
import { barricadeSpots, parkedCars } from '../src/street'
import { advance, along, makeTrack } from '../src/track'

const load = (id: string): Area => {
  const d = JSON.parse(readFileSync(new URL(`../public/areas/${id}.json`, import.meta.url), 'utf8'))
  return parseArea(d, d.elements)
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
    name: 'box', lat: 0, lon: 0, water: [], green: [], trees: [], walls: [], pillars: [], gates: [], poles: [], rails: [], signs: [],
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
  expect(at('Sector 62, Noida')).toBeNull()
  expect(at('https://maps.app.goo.gl/abc123')).toBeNull()
})
