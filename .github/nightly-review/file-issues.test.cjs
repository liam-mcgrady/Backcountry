const assert = require('node:assert/strict')
const test = require('node:test')
const { parse } = require('./file-issues.cjs')

const finding = { title: 'Wrong slope', evidence: 'uses {x} and `y`' }
const json = JSON.stringify({ findings: [finding] })

test('reads the last code block', () => {
  assert.deepEqual(parse('Draft:\n```json\n{"findings":[]}\n```\nFinal:\n```json\n' + json + '\n```\n'), [finding])
})
test('reads a bare object at the end', () => {
  assert.deepEqual(parse(`I read {a file}.\n\n${json}\n`), [finding])
  assert.deepEqual(parse(`Done.\n\n${JSON.stringify({ findings: [finding] }, null, 2)}\n`), [finding])
})
test('reads an object wrapped in "json"', () => {
  assert.deepEqual(parse('Done.\n\n{"json":{"findings":[]}}\n'), [])
  assert.deepEqual(parse(`Done.\n\n{"json":${json}}`), [finding])
})
test('rejects an answer it cannot read, instead of reporting no problems', () => {
  assert.throws(() => parse('I found nothing.'), /no JSON/)
  assert.throws(() => parse(json.slice(0, -5)), /no/)
  assert.throws(() => parse('```json\n{"findings":"none"}\n```'), /no list of findings/)
})
test('keeps at most three findings that have a title', () => {
  assert.equal(parse(JSON.stringify({ findings: [finding, finding, finding, finding] })).length, 3)
  assert.deepEqual(parse('{"findings":[{"title":" "}]}'), [])
})
