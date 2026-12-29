// Writes review-context.md for the reviewer and decides whether today's review should run.
const { execFileSync } = require('node:child_process')
const { writeFileSync } = require('node:fs')

// The review is the same every day. Only the area it looks at after new commits rotates (UTC day, 0 = Sunday).
const AREAS = {
  0: 'important behavior that has no test',
  1: 'terrain, exposure and routing code in web/src/lib/',
  2: 'map layers and 3D',
  3: 'recording, tours, file import and storage',
  4: 'weather, forecasts, alerts, safety check-in and SOS',
  5: 'accessibility, offline use, performance, and docs that no longer match the app',
  6: 'activities other than skiing (hiking, climbing, biking, fishing, camping), and recently added features',
}
const MAX_WAITING = 6

module.exports = async ({ github, context, core, day = new Date().getUTCDay() }) => {
  const { owner, repo } = context.repo
  const all = await github.paginate(github.rest.issues.listForRepo, {
    owner, repo, state: 'open', per_page: 100,
  })
  const closed = (await github.rest.issues.listForRepo({
    owner, repo, state: 'closed', sort: 'updated', per_page: 50,
  })).data
  const has = (item, label) => item.labels.some((l) => l.name === label)
  const openIssues = all.filter((i) => !i.pull_request)

  if (openIssues.some((i) => has(i, 'agent:pause'))) {
    core.notice('Paused by an open issue labelled agent:pause.')
    return core.setOutput('run', 'false')
  }
  const waiting = openIssues.filter((i) => has(i, 'agent:ready')).length
  if (waiting >= MAX_WAITING) {
    core.notice(`${waiting} issues are already waiting, so there is no review today.`)
    return core.setOutput('run', 'false')
  }

  // Anyone can open an issue here, so only show the reviewer text from the owner and this workflow.
  const trusted = (i) => i.user.login === owner || i.user.login === 'github-actions[bot]'
  const list = (items) => items.filter(trusted)
    .map((i) => `- ${i.pull_request ? 'PR' : 'Issue'} ${i.number}: ${i.title}`).join('\n') || '- none'
  const commits = execFileSync('git', ['log', '--since=1 day ago', '--stat', '--format=%h %s'], { encoding: 'utf8' })

  writeFileSync('review-context.md', [
    `# Today's area\n\n${AREAS[day]}`,
    `# Open issues and pull requests\n\n${list(all)}`,
    `# Recently closed\n\n${list(closed)}`,
    `# Commits in the last day\n\n${commits.slice(0, 8000).trim() || 'none'}`,
  ].join('\n\n') + '\n')
  core.setOutput('run', 'true')
}
