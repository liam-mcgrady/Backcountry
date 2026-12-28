import { beforeEach, describe, expect, it, vi } from 'vitest'
import { exposureForPoints } from './exposure'

vi.mock('./exposure', () => ({ exposureForPoints: vi.fn(), DEFAULT_RUNOUT: { alpha: 20 } }))
vi.stubGlobal('localStorage', { getItem: () => 'off', setItem: () => {} })
const { alertLevel, alertNoData, checkFix, resetAlerts } = await import('./alerts')

/** One GPS fix: the class under you, then the ring around you. */
const fix = async (here: number, ring = here) => {
  vi.mocked(exposureForPoints).mockResolvedValueOnce(Uint8Array.from([here, ...Array(8).fill(ring)]))
  await checkFix(-111.6, 40.6, 5)
}

describe('alerts when avalanche data is missing', () => {
  beforeEach(() => resetAlerts())

  it('says there is no data instead of clear', async () => {
    await fix(3)
    expect([alertLevel(), alertNoData()]).toEqual([null, true])
    await fix(0)
    expect([alertLevel(), alertNoData()]).toEqual([0, false])
  })

  it('does not ease off a warning on missing data', async () => {
    await fix(2)
    for (let i = 0; i < 5; i++) await fix(3)
    expect([alertLevel(), alertNoData()]).toEqual([3, true])
  })

  it('still warns about avalanche terrain it can see', async () => {
    await fix(0)
    await fix(3, 2)
    await fix(3, 2)
    expect(alertLevel()).toBe(1)
  })

  it('shows no data when the check itself fails', async () => {
    vi.mocked(exposureForPoints).mockRejectedValueOnce(new Error('worker failed'))
    await checkFix(-111.6, 40.6, 5)
    expect(alertNoData()).toBe(true)
  })
})
