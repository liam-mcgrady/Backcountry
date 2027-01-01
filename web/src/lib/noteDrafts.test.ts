import { beforeEach, expect, it, vi } from 'vitest'
import type { FieldNote } from './notes'

const note = (p: Partial<FieldNote> = {}): FieldNote => ({
  id: 'n1', createdAt: 1, lat: null, lng: null, accuracyM: null, locationSource: 'none', kind: 'general', title: '', text: '', redFlags: [], photoIds: [], ...p,
})
let D: typeof import('./noteDrafts'), store: Record<string, string>, full: boolean
const load = async () => { vi.resetModules(); D = await import('./noteDrafts') }
beforeEach(async () => {
  store = {}; full = false
  vi.stubGlobal('localStorage', { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { if (full) throw new Error('quota'); store[k] = v } })
  await load()
})

it('keeps a half-written note across a restart until it is dropped', async () => {
  D.keepDraft(note({ text: 'Shooting' })); D.keepDraft(note({ text: 'Shooting cracks' })); D.keepDraft(note({ id: 'n2', title: 'Pit' }))
  await load()
  expect(D.noteDrafts().map((n) => [n.id, n.text, n.title])).toEqual([['n2', '', 'Pit'], ['n1', 'Shooting cracks', '']])
  D.dropDraft('n1'); await load()
  expect(D.noteDrafts().map((n) => n.id)).toEqual(['n2'])
})
it('still keeps it while the app is open when the phone is full', () => {
  full = true
  D.keepDraft(note({ text: 'Whumpf' }))
  expect(D.noteDrafts()).toHaveLength(1)
})
it('counts a new note as unsaved only once something is written', () => {
  expect(D.unsaved(note({ lat: 40.6, lng: -111.6, locationSource: 'gps' }), undefined)).toBe(false)
  expect(D.unsaved(note({ tempF: -5 }), undefined)).toBe(true)
  expect(D.unsaved(note({ kind: 'redflag' }), undefined)).toBe(true)
  expect(D.unsaved(note({ kind: 'summit', locationSource: 'map' }), undefined)).toBe(false) // a tapped spot, nothing filled in
  expect(D.unsaved(note({ photoIds: ['p'] }), undefined)).toBe(true)
})
it('counts a saved note as unsaved only when it differs', () => {
  const saved = note({ text: 'Cracks' })
  expect(D.unsaved(note({ text: 'Cracks', test: '' }), saved)).toBe(false)
  expect(D.unsaved(note({ text: 'Cracks', kind: 'redflag' }), saved)).toBe(true)
})
