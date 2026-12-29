// Turns the reviewer's answer into issues. The answer is untrusted model output, so check its shape.
const MAX_ISSUES = 3

const text = (value, limit) =>
  String(value ?? '').slice(0, limit).trim().replace(/@(?=\w)/g, '@\u200b') || 'Not given'

// Copilot is asked for a ```json block, but sometimes ends with the bare object or wraps it in {"json": ...}.
function lastJson(answer) {
  const blocks = [...answer.matchAll(/```json\s*\n([\s\S]*?)\n```/g)]
  if (blocks.length) return JSON.parse(blocks.at(-1)[1])
  for (let i = answer.indexOf('{'); i >= 0; i = answer.indexOf('{', i + 1)) {
    try { return JSON.parse(answer.slice(i)) } catch { /* not where the object starts */ }
  }
  throw new Error("The reviewer's answer has no JSON.")
}

function parse(answer) {
  const data = lastJson(answer)
  const findings = data.findings ?? data.json?.findings
  if (!Array.isArray(findings)) throw new Error("The reviewer's answer has no list of findings.")
  return findings.slice(0, MAX_ISSUES).filter((f) => typeof f?.title === 'string' && f.title.trim())
}

function toIssue(f) {
  const files = (Array.isArray(f.files) ? f.files : []).slice(0, 10).map((p) => `- ${text(p, 200)}`)
  return {
    title: `[review] ${text(f.title, 150).replace(/\s+/g, ' ')}`,
    labels: ['agent:ready'],
    body: [
      `**Type:** ${text(f.type, 40)}\n**Risk:** ${text(f.risk, 40)}`,
      `### Evidence\n\n${text(f.evidence, 4000)}`,
      `### How to reproduce\n\n${text(f.reproduce, 3000)}`,
      `### Done when\n\n${text(f.done_when, 1500)}`,
      `### Files likely touched\n\n${files.join('\n') || '- Not given'}`,
      "_Filed by Copilot's daily review. Claude Code checks it before changing anything._",
    ].join('\n\n'),
  }
}

module.exports = async ({ github, context, core, answer }) => {
  const { owner, repo } = context.repo
  const findings = parse(answer)
  const open = await github.paginate(github.rest.issues.listForRepo, {
    owner, repo, state: 'open', per_page: 100,
  })
  const titles = new Set(open.map((i) => i.title.toLowerCase()))
  for (const issue of findings.map(toIssue)) {
    if (titles.has(issue.title.toLowerCase())) continue
    titles.add(issue.title.toLowerCase())
    const { data } = await github.rest.issues.create({ owner, repo, ...issue })
    core.notice(`Filed issue ${data.number}: ${issue.title}`)
  }
  if (!findings.length) core.notice('Nothing worth filing today.')
}
module.exports.parse = parse
module.exports.text = text
module.exports.toIssue = toIssue
