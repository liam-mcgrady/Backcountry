import { expect, it, vi } from 'vitest'
import { avoidsSteep, parseRequest } from './askplan'

vi.mock('./exposure', () => ({}))
vi.mock('./resorts', () => ({ RESORTS_URL: 'x' }))

it('never reads avoiding steep ground as asking for it', () => {
  for (const t of ['avoid steep slopes', 'nothing steep please', 'not too steep, near Brighton', 'no couloirs or steep chutes', 'I don’t want anything steep', 'steep terrain is not wanted', 'steep isn’t for us', 'fun tour, nothing steeper than 30 degrees']) {
    expect(parseRequest(t), t).toMatchObject({ level: 'beginner', fun: false })
    expect(avoidsSteep(t)).toBe(true)
  }
  expect(parseRequest('intermediate tour, avoid steep slopes').level).toBe('intermediate')
  expect(parseRequest('expert skiers, nothing steep today')).toMatchObject({ level: 'intermediate', fun: false })
  expect(parseRequest('we’re not experts, lake tour').level).toBe('intermediate')
})
it('still reads a request for steep ground', () => {
  for (const t of ['steep couloir', 'advanced tour', 'not far, steep lines', 'not a lap but steep', 'steep is not a problem']) {
    expect(parseRequest(t).level, t).toBe('advanced')
    expect(avoidsSteep(t), t).toBe(false)
  }
})
