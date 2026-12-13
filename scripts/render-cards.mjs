/**
 * Render Xiaohongshu image cards from structured copy, using the already-running
 * Chrome: an HTML page is laid out at 1080×1440 and captured as a PNG per slide.
 *
 *   node render-cards.mjs <spec.json> <out-dir>
 *
 * Spec: { theme?, slides: [ {kicker?, main, sub?, body?, points?} ] }
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Browser } from './cdp.mjs'

const [specPath, outDir = './cards'] = process.argv.slice(2)
if (!specPath) {
  console.error('用法：node render-cards.mjs <spec.json> <输出目录>')
  process.exit(2)
}

const spec = JSON.parse(await readFile(resolve(specPath), 'utf8'))
const slides = spec.slides ?? []
if (slides.length === 0) {
  console.error('spec.slides 为空')
  process.exit(2)
}

const WIDTH = 1080
const HEIGHT = 1440
const css = `
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: ${WIDTH}px; height: ${HEIGHT}px; }
  body {
    font-family: "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", system-ui, sans-serif;
    -webkit-font-smoothing: antialiased;
    color: #1E1A17;
    background: #FBF7F2;
  }
  .slide { position: relative; width: ${WIDTH}px; height: ${HEIGHT}px; padding: 104px 96px 170px; display: flex; flex-direction: column; }
  .content { flex: 1; display: flex; flex-direction: column; justify-content: center; }
  .kicker { display: inline-block; align-self: flex-start; font-size: 34px; letter-spacing: 4px; color: #E8543F; border: 2px solid #E8543F; border-radius: 999px; padding: 10px 28px; margin-bottom: 56px; }
  .main { font-size: 128px; font-weight: 800; line-height: 1.14; letter-spacing: -2px; white-space: pre-line; }
  .main.small { font-size: 96px; }
  .sub { margin-top: 48px; font-size: 54px; font-weight: 600; color: #6B5F55; line-height: 1.5; white-space: pre-line; }
  .rule { width: 120px; height: 10px; background: #E8543F; border-radius: 999px; margin: 52px 0; }
  .body { font-size: 44px; line-height: 1.75; color: #3A322B; }
  .points { margin-top: 64px; display: flex; flex-direction: column; gap: 32px; }
  .point { display: flex; align-items: flex-start; gap: 26px; font-size: 44px; line-height: 1.5; color: #3A322B; }
  .dot { flex: none; width: 18px; height: 18px; border-radius: 50%; background: #E8543F; margin-top: 20px; }
  .foot { position: absolute; left: 96px; bottom: 64px; font-size: 30px; color: #B0A498; letter-spacing: 2px; }
`

function html() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${css}</style></head>
<body><div id="root"></div>
<script>
const SLIDES = ${JSON.stringify(slides)}
function esc(text) { return String(text ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]) }
function render() {
  const index = Number(location.hash.slice(1)) || 0
  const slide = SLIDES[index] ?? SLIDES[0]
  const points = (slide.points ?? []).map(text => '<div class="point"><span class="dot"></span><span>' + esc(text) + '</span></div>').join('')
  document.getElementById('root').innerHTML = \`
    <div class="slide">
      \${slide.kicker ? '<div class="kicker">' + esc(slide.kicker) + '</div>' : ''}
      <div class="content">
        <div class="main \${esc(slide.main).replace(/\\n/g, '').length > 9 ? 'small' : ''}">\${esc(slide.main)}</div>
        \${slide.sub ? '<div class="rule"></div><div class="sub">' + esc(slide.sub) + '</div>' : ''}
        \${slide.body ? '<div class="body">' + esc(slide.body).replace(/\\n/g, '<br>') + '</div>' : ''}
        \${points ? '<div class="points">' + points + '</div>' : ''}
      </div>
      <div class="foot">\${esc(slide.foot ?? '')}</div>
    </div>\`
}
window.addEventListener('hashchange', render)
render()
</script></body></html>`
}

const here = fileURLToPath(new URL('.', import.meta.url))
const pagePath = join(here, '.cards.html')
await writeFile(pagePath, html(), 'utf8')
await mkdir(resolve(outDir), { recursive: true })

const browser = await Browser.connect({ port: Number(process.env.XHS_CDP_PORT ?? 9222) })
const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' })
const sessionId = await browser.attach(targetId)

try {
  await browser.send('Page.enable', {}, sessionId)
  await browser.send('Runtime.enable', {}, sessionId)
  await browser.send('Emulation.setDeviceMetricsOverride', {
    width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false,
  }, sessionId)

  for (let index = 0; index < slides.length; index += 1) {
    const url = `file://${pagePath}#${index}`
    await browser.send('Page.navigate', { url }, sessionId)
    await browser.waitForReady(sessionId, 15000)
    await browser.evaluate(sessionId, 'document.fonts.ready.then(() => true)')
    await new Promise(done => setTimeout(done, 250))
    const { data } = await browser.send('Page.captureScreenshot', { format: 'png', fromSurface: true }, sessionId)
    const file = join(resolve(outDir), `${String(index + 1).padStart(2, '0')}.png`)
    await writeFile(file, Buffer.from(data, 'base64'))
    console.log(`✓ ${file}`)
  }
} finally {
  await browser.send('Target.closeTarget', { targetId }).catch(() => {})
  browser.close()
}
