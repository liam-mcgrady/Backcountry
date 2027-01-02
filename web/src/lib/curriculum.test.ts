import { expect, it } from 'vitest'
import { CURRICULUM } from './curriculum'

it('gives the same survival times as the rescue guide (rescue.ts: 91% within 10 minutes, 31% from 10 to 30)', () => {
  const l = CURRICULUM.flatMap((t) => t.lessons).find((x) => x.id === 'rescue')!
  const text = [l.body, ...l.quiz.flatMap((q) => [q.q, ...q.options, q.why])].join('\n')
  expect(l.body).toContain('about **91%** survived if rescued within 10 minutes, falling to about **31%** between 10 and 30 minutes')
  expect(text).not.toMatch(/18 minutes|35 minutes|92%/)
  expect(l.quiz[0].options[l.quiz[0].answer]).toBe('About 91%')
})
