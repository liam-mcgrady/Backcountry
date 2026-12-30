import { expect, it, vi } from 'vitest'
import { boundsOf } from './myTracks'
vi.mock('./resorts', () => ({ FONT_B: [] }))

it('fits a season of tours (more points than a function call can take)', () => {
  const line = Array.from({ length: 100_000 }, (_, i): [number, number] => [-111 - i / 1e6, 40 + i / 1e6])
  expect(boundsOf([line, line, [[-112, 41]]])).toEqual([[-112, 40], [-111, 41]])
})
