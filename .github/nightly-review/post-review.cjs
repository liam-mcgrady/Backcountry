// Turns the reviewer's answer into one comment-only review on the pull request.
// It never approves or requests changes: Claude Code checks each finding and Liam decides what merges.
const { parse, text } = require('./file-issues.cjs')

function toBody(findings) {
  const items = findings.map((f, i) => {
    const files = (Array.isArray(f.files) ? f.files : []).slice(0, 10).map((p) => text(p, 200)).join(', ')
    return [
      `### ${i + 1}. ${text(f.title, 150).replace(/\s+/g, ' ')}`,
      `**Type:** ${text(f.type, 40)} · **Risk:** ${text(f.risk, 40)}${files ? ` · **Files:** ${files}` : ''}`,
      text(f.evidence, 3000),
      `**To check:** ${text(f.reproduce, 1500)}`,
    ].join('\n\n')
  })
  return [
    items.length ? items.join('\n\n') : 'No problems found.',
    "_Copilot's review. These are leads, not verdicts: Claude Code checks each one before changing anything._",
  ].join('\n\n')
}

module.exports = async ({ github, context, core, answer }) => {
  const findings = parse(answer)
  await github.rest.pulls.createReview({
    ...context.repo,
    pull_number: context.payload.pull_request.number,
    commit_id: context.payload.pull_request.head.sha,
    event: 'COMMENT',
    body: toBody(findings),
  })
  core.notice(`Posted a review with ${findings.length} finding(s).`)
}
module.exports.toBody = toBody
