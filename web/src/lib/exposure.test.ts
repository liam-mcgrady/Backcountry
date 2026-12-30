import { expect, it, vi } from 'vitest'

const workers: { onerror?: () => void; onmessage?: (e: unknown) => void; sent: { id: number }[] }[] = []
vi.mock('maplibre-gl', () => ({ addProtocol: () => {} }))
vi.mock('./exposure.worker.ts?worker', () => ({
  default: class { sent: { id: number }[] = []; constructor() { workers.push(this) } postMessage(m: { id: number }) { this.sent.push(m) } terminate() {} },
}))

it('fails what was waiting when the worker crashes, then starts a new one', async () => {
  const { exposureForPoints } = await import('./exposure')
  const waiting = expect(exposureForPoints(20, [{ lng: 0, lat: 0 }])).rejects.toThrow('stopped')
  workers[0].onerror!()
  await waiting
  const next = exposureForPoints(20, [{ lng: 0, lat: 0 }])
  expect(workers).toHaveLength(2)
  workers[1].onmessage!({ data: { id: workers[1].sent[0].id, cls: Uint8Array.of(1) } })
  expect(await next).toEqual(Uint8Array.of(1))
})
