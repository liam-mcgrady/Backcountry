// Before and after screenshots of the running app for a pull request, at phone size.
//
//   cd web && npx vite build --outDir /tmp/after     (and the same on main, into /tmp/before)
//   node scripts/pr-screenshots.cjs steps.cjs out.jpg /tmp/before /tmp/after
//
// steps.cjs drives the app to the screen worth showing. The first build shown is labeled "Before", the
// second "After"; give one build for something new. Needs Playwright (preinstalled in Claude Code's cloud).
//
//   module.exports = async ({ page, tap }) => { await tap('Plan'); await page.waitForTimeout(1500) }
//   module.exports.before = async (page) => {}   // optional: runs before the app loads, e.g. to block requests
const { chromium } = require('playwright')
const http = require('node:http'), fs = require('node:fs'), path = require('node:path')

const [stepsFile, out, ...builds] = process.argv.slice(2)
const steps = require(path.resolve(stepsFile))
const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.geojson': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
}

function serve(dir) {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0])
    const file = path.join(dir, url.endsWith('/') ? url + 'index.html' : url)
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end() }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' })
    fs.createReadStream(file).pipe(res)
  })
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)))
}

async function shoot(browser, dir) {
  const server = await serve(dir)
  try {
    const page = await (await browser.newContext({
      viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, serviceWorkers: 'block',
    })).newPage()
    await steps.before?.(page)
    const click = (label) => page.evaluate((l) => {
      const b = [...document.querySelectorAll('button')].find((x) => x.innerText.trim() === l)
      b?.click()
      return !!b
    }, label)
    /** Taps the button with this text, waiting up to 10 seconds for it to appear. */
    const tap = async (label) => {
      for (let i = 0; i < 40; i++) { if (await click(label)) return; await page.waitForTimeout(250) }
      throw new Error(`No button says "${label}"`)
    }
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    // The safety notice and the tour.
    for (let i = 0; i < 6; i++) { await page.waitForTimeout(400); await click('I understand'); await click('Skip') }
    await steps({ page, tap })
    return (await page.screenshot()).toString('base64')
  } finally { server.close(); server.closeAllConnections() }
}

;(async () => {
  const proxy = process.env.HTTPS_PROXY && { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' }
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'], proxy: proxy || undefined })
  try {
    // One at a time: the 3D map is heavy without a graphics card, and sharing it makes steps miss.
    const shots = []
    for (const dir of builds) shots.push(await shoot(browser, dir))
    const cells = shots.map((data, i) => `<div>${shots.length > 1 ? `<h2>${i ? 'After' : 'Before'}</h2>` : ''}<img src="data:image/png;base64,${data}"></div>`)
    const page = await browser.newPage({ viewport: { width: 16 + shots.length * 406 - 16, height: 900 }, deviceScaleFactor: 1.5 })
    await page.setContent(`<style>body{margin:0;padding:8px;background:#fff;display:flex;gap:16px;font-family:sans-serif}
      h2{margin:4px 0 10px;font-size:22px;text-align:center}img{display:block;width:388px;border:1px solid #999;border-radius:12px}</style>${cells.join('')}`)
    await page.screenshot({ path: out, type: 'jpeg', quality: 82, fullPage: true })
  } finally { await browser.close() }
})().catch((e) => { console.error(e); process.exit(1) })
