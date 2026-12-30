import { afterEach, describe, expect, it, vi } from 'vitest'
import { AGENCIES, LAND_NOT_LOADED, classify, landHTML, landSpans, landTotals, miles, pixelOf, routeLand } from './land'

const tile = (at: (c: number, r: number) => number[]) => {
  const px = new Uint8ClampedArray(256 * 256 * 4)
  for (let i = 0; i < 65536; i++) px.set(at(i % 256, i >> 8), i * 4)
  return px
}
const FS = [204, 235, 197, 255], BLM = [254, 230, 121, 255], NONE = [0, 0, 0, 0]
afterEach(() => { vi.unstubAllGlobals() })

describe('land ownership', () => {
  it('reads agencies from tile colors, and nothing drawn as private or unknown', () => {
    const c = classify(tile((x) => (x < 100 ? FS : x < 200 ? BLM : NONE)))
    expect([c[0], c[150], c[250]]).toEqual([1, 2, 0])
    for (let a = 1; a < AGENCIES.length; a++) expect(classify(tile(() => [...AGENCIES[a].src, 255]))[9]).toBe(a)
  })
  it('gives see-through and blended edge pixels to a side, never to a third agency', () => {
    const c = classify(tile((x) => (x < 100 ? FS : x === 100 ? [229, 233, 159, 255] : x < 200 ? BLM : x === 200 ? [203, 235, 195, 64] : NONE)))
    expect(new Set(c)).toEqual(new Set([0, 1, 2])); expect(c[100]).toBe(1); expect(c[200]).toBe(0)
  })
  it('measures stretches and totals', () => {
    const s = landSpans([0, 10, 20, 30, 40], Uint8Array.from([1, 1, 0, 0, LAND_NOT_LOADED]))
    expect(s).toEqual([{ agency: 1, from: 0, to: 15 }, { agency: 0, from: 15, to: 35 }, { agency: LAND_NOT_LOADED, from: 35, to: 40 }])
    expect(landTotals(s)[0]).toEqual({ agency: 0, meters: 20 })
  })
  it('says not checked when tiles fail, never public or private', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 503 }))
    const s = await routeLand([{ lng: -111.6, lat: 40.6, d: 0 }, { lng: -111.59, lat: 40.6, d: 850 }])
    expect(s).toEqual([{ agency: LAND_NOT_LOADED, from: 0, to: 850 }])
    expect(landHTML({ at: LAND_NOT_LOADED, near: [] })).toContain('not checked')
  })
  it('names the spot and a close boundary', () => {
    expect(landHTML({ at: 1, near: [0] })).toBe('<b>US Forest Service land</b><br>Close to a boundary with private or unknown land')
    expect(landHTML({ at: 0, near: [] })).toBe('<b>Private or unknown owner</b>')
  })
  it('finds the tile for a spot, and words distances', () => {
    expect(pixelOf(-111.638, 40.59)).toMatchObject({ x: 3111, y: 6167 })
    expect(miles(30)).toBe('100 ft'); expect(miles(1609.344 * 2.04)).toBe('2.0 mi')
  })
})
