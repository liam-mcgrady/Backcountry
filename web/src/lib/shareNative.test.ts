import { afterAll, expect, it, vi } from 'vitest'
import { routeLink, tourLink, toursLink } from './share'

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }))
vi.stubGlobal('location', { origin: 'capacitor://localhost', search: '', hash: '' })
afterAll(() => { vi.unstubAllGlobals() })

it('links from the iPhone app open the website, not the phone they were made on', () => {
  const tour = { name: 'Example tour', points: [{ t: 0, lat: 40.6, lng: -111.6, ele: 2500, hr: null }, { t: 5000, lat: 40.601, lng: -111.6, ele: 2510, hr: null }] }
  const site = /^https:\/\/liam-mcgrady\.github\.io\/Backcountry\//
  expect(routeLink('Example', [[-111.6, 40.6], [-111.59, 40.61]])).toMatch(site)
  expect(tourLink(tour)).toMatch(site)
  expect(toursLink([tour, tour])).toMatch(site)
})
