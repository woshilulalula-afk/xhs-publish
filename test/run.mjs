/**
 * End-to-end check of the filler against a local stand-in page, so the CDP
 * plumbing and the fill order are exercised without touching Xiaohongshu.
 *
 *   node test/run.mjs
 */
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Browser } from '../scripts/cdp.mjs'

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const here = fileURLToPath(new URL('.', import.meta.url))
const fixture = new URL('./fixture.html', import.meta.url).href
const PORT = 9333

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const root = await mkdtemp(join(tmpdir(), 'xhs-test-'))
const workbench = join(root, 'xhs-workbench')
const publish = join(workbench, 'publish')
const imagesDir = join(root, 'images')
const profile = join(root, 'chrome-profile')
await mkdir(publish, { recursive: true })
await mkdir(imagesDir, { recursive: true })
await mkdir(profile, { recursive: true })

await writeFile(join(publish, 'note-test.json'), JSON.stringify({
  id: 'note-test',
  title: '通勤穿搭｜3 步定一周',
  body: '早上站在衣柜前发呆十分钟的，不止你一个。',
  bodyWithDisclosure: '早上站在衣柜前发呆十分钟的，不止你一个。\n\n（本笔记由 AI 辅助整理，内容经我本人核实与修改。）',
  tags: ['通勤穿搭', '职场新人', '穿搭公式'],
  cover: { main: '三步定一周', sub: '25 岁职场新人通勤' },
  aiDeclared: true,
  blockingErrors: [],
}, null, 2))
for (const name of ['01.png', '02.png']) {
  await writeFile(join(imagesDir, name), Buffer.from(PNG, 'base64'))
}

const chrome = spawn(CHROME, [
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`,
  '--headless=new',
  '--no-sandbox', // Chrome's sandbox cannot initialise inside the agent shell
  '--no-first-run',
  '--allow-file-access-from-files',
  'about:blank',
], { stdio: 'ignore' })

async function waitForPort(deadline = 15000) {
  const started = Date.now()
  while (Date.now() - started < deadline) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) return true
    } catch { /* not up yet */ }
    await new Promise(done => setTimeout(done, 200))
  }
  return false
}

function run(args, env = {}) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [join(here, '..', 'scripts', 'fill.mjs'), ...args], {
      env: { ...process.env, XHS_WORKBENCH_ROOT: workbench, XHS_CDP_PORT: String(PORT), ...env },
    })
    let output = ''
    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.on('data', chunk => { output += chunk })
    child.on('close', code => resolve({ code, output }))
  })
}

let failed = false
const check = (ok, label) => {
  if (!ok) failed = true
  console.log(`${ok ? '✓' : '✕'} ${label}`)
}

try {
  if (!(await waitForPort())) throw new Error('测试用 Chrome 没起来')

  const first = await run(['note-test', '--url', fixture, '--images', imagesDir])
  console.log(first.output.trim())
  check(first.code === 0, '第一次填充退出码为 0')
  check(first.output.includes('标题已填入'), '报告里出现标题填充步骤')
  check(!/点发布/.test(first.output) === false, '明确提示没有点发布')

  const browser = await Browser.connect({ port: PORT })
  const page = (await browser.pages()).find(target => target.url.startsWith('file://'))
  const sessionId = await browser.attach(page.targetId)
  const state = await browser.evaluate(sessionId, `(() => ({
    title: document.getElementById('title')?.value,
    body: document.getElementById('editor')?.innerText,
    files: document.getElementById('file-count')?.textContent,
    tab: document.getElementById('panel-image')?.getAttribute('data-active'),
  }))()`)
  browser.close()

  check(state.title === '通勤穿搭｜3 步定一周', `标题写入正确（实际：${state.title}）`)
  check(state.body.includes('早上站在衣柜前发呆十分钟'), '正文写入了正文内容')
  check(state.body.includes('#通勤穿搭'), '正文末尾追加了话题标签')
  check(!state.body.includes('旧的正文内容'), '旧正文被清空')
  check(state.body.includes('AI 辅助整理'), '正文带 AI 辅助声明')
  check(state.files === '已选 2 张', `图片提交到上传控件（实际：${state.files}）`)
  check(state.tab === 'true', '已切到「上传图文」标签')

  const second = await run(['note-test', '--url', fixture, '--images', imagesDir])
  check(second.code === 3, `30 分钟内重复运行被拒绝（退出码 ${second.code}）`)
  check(second.output.includes('还需等待'), '拒绝理由说明了等待时间')

  const pack = await run(['missing-note', '--url', fixture])
  check(pack.code === 2, '不存在的发布包被拒绝')
} catch (error) {
  failed = true
  console.error(`✕ 测试异常：${error.message}`)
} finally {
  chrome.kill()
  await new Promise(done => {
    chrome.once('exit', done)
    setTimeout(done, 3000)
  })
  // Chrome keeps writing to its profile while it shuts down; retry the removal.
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {})
  console.log(failed ? '\n有失败项' : '\n全部通过')
  process.exit(failed ? 1 : 0)
}
