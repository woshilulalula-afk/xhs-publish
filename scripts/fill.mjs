/**
 * Fill a packaged note into the Xiaohongshu creator platform, then stop.
 *
 * It never clicks 发布. After the fields are in place the script prints what it
 * filled and what still needs a human: choosing the cover, reviewing the copy,
 * then pressing the button yourself. Rate limits are enforced here rather than
 * left to discipline: one run per 30 minutes, five per rolling day.
 *
 *   node fill.mjs note-abc123 --images ~/Pictures/xhs/note-abc123
 *   node fill.mjs note-abc123 --dry-run
 */
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Browser } from './cdp.mjs'

const HOME = process.env.DSH_HOME ?? join(homedir(), '.dsh')
const ROOT = process.env.XHS_WORKBENCH_ROOT ?? join(HOME, 'xhs-workbench')
const PUBLISH_DIR = join(ROOT, 'publish')
// The package directory may be read-only in an agent shell while the workbench
// data under ~/.dsh is not writable at all, so the log lives beside the scripts.
const LOG_FILE = process.env.XHS_PUBLISH_LOG
  ?? (process.env.XHS_WORKBENCH_ROOT
    ? join(ROOT, 'publish-log.json')
    : fileURLToPath(new URL('../.state/publish-log.json', import.meta.url)))
const DEFAULT_URL = 'https://creator.xiaohongshu.com/publish/publish'

const MIN_GAP_MS = 30 * 60 * 1000
const MAX_PER_DAY = 5
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp'])

/* ------------------------------------------------------------------- arguments */

const argv = process.argv.slice(2)
const flag = name => argv.includes(`--${name}`)
const option = name => {
  const index = argv.indexOf(`--${name}`)
  return index === -1 ? undefined : argv[index + 1]
}
const positional = argv.filter((value, index) => !value.startsWith('--') && !(index > 0 && argv[index - 1].startsWith('--')))

const dryRun = flag('dry-run')
const force = flag('force')
const noteId = positional[0]
const payloadArg = option('payload')
const port = Number(option('port') ?? process.env.XHS_CDP_PORT ?? 9222)
const url = option('url') ?? DEFAULT_URL
const testing = option('url') !== undefined

if (!noteId && !payloadArg) {
  console.error('用法：node fill.mjs <note-id> [--images <目录>] [--payload <发布包.json>] [--dry-run] [--force]')
  process.exit(2)
}

/* --------------------------------------------------------------------- payload */

const payloadPath = payloadArg ? resolve(payloadArg) : join(PUBLISH_DIR, `${noteId}.json`)
if (!existsSync(payloadPath)) {
  console.error(`找不到发布包：${payloadPath}\n有工作台时先跑 xhs_pack；或用 --payload 指定一个 JSON。`)
  process.exit(2)
}
const payload = JSON.parse(await readFile(payloadPath, 'utf8'))

if (payload.blockingErrors?.length > 0 && !force) {
  console.error('这篇还有未处理的硬性错误，拒绝填充（确实要填就加 --force）：')
  for (const message of payload.blockingErrors) console.error(`  ✕ ${message}`)
  process.exit(2)
}

/* ---------------------------------------------------------------------- images */

async function collectImages(spec) {
  if (!spec) return []
  const paths = []
  for (const part of spec.split(',')) {
    const full = resolve(part.trim())
    if (!existsSync(full)) throw new Error(`图片不存在：${full}`)
    const entries = await readdir(full).catch(() => null)
    if (entries) {
      for (const name of entries.sort()) {
        if (IMAGE_EXT.has(extname(name).toLowerCase())) paths.push(join(full, name))
      }
    } else {
      paths.push(full)
    }
  }
  return paths.slice(0, 9) // the platform caps one note at nine images
}

const images = await collectImages(option('images'))

if (images.length === 0) {
  console.error('图文笔记的标题和正文要等图片上传成功后才出现，所以必须提供图片：')
  console.error('  node fill.mjs <note-id> --images <图片目录或逗号分隔的图片路径>')
  process.exit(2)
}

/* ------------------------------------------------------------------ rate limit */

const log = existsSync(LOG_FILE) ? JSON.parse(await readFile(LOG_FILE, 'utf8')) : { runs: [] }
const now = Date.now()
const recent = log.runs.filter(entry => now - new Date(entry.at).getTime() < 24 * 60 * 60 * 1000)
const last = log.runs.at(-1)
if (!dryRun) {
  if (last && now - new Date(last.at).getTime() < MIN_GAP_MS) {
    const wait = Math.ceil((MIN_GAP_MS - (now - new Date(last.at).getTime())) / 60000)
    console.error(`距上次填充不到 30 分钟，还需等待 ${wait} 分钟。限频是为了降低风控风险，不建议绕过。`)
    process.exit(3)
  }
  if (recent.length >= MAX_PER_DAY) {
    console.error(`24 小时内已经填充 ${recent.length} 次，达到上限 ${MAX_PER_DAY}。`)
    process.exit(3)
  }
}

/* ------------------------------------------------------------------------ fill */

// The editor is a ProseMirror document: every newline it receives becomes its own
// paragraph with paragraph spacing, so blank lines in the source would double the
// gaps. Send one newline per paragraph instead.
const paragraphs = (payload.bodyWithDisclosure ?? payload.body)
  .split(/\n{2,}/)
  .map(part => part.trim())
  .filter(Boolean)
const bodyText = [...paragraphs, payload.tags.map(tag => `#${tag}`).join(' ')].join('\n').trim()

const report = { note: payload.id, title: payload.title, images: images.length, steps: [] }
const step = (ok, message) => {
  report.steps.push({ ok, message })
  console.log(`${ok ? '✓' : '✕'} ${message}`)
}

if (dryRun) {
  console.log('— 预演（不连浏览器）—')
  console.log(`标题：${payload.title}`)
  console.log(`正文：${bodyText.slice(0, 120)}${bodyText.length > 120 ? '…' : ''}`)
  console.log(`标签：${payload.tags.map(tag => `#${tag}`).join(' ')}`)
  console.log(`图片：${images.length} 张${images.length === 0 ? '（未提供，需手动上传）' : ` → ${images.map(path => basename(path)).join(', ')}`}`)
  process.exit(0)
}

const browser = await Browser.connect({ port })

try {
  const pages = await browser.pages()
  const origin = new URL(url).origin
  const prefix = origin === 'null' ? 'file://' : origin
  const match = pages.find(page => page.url.startsWith(prefix))
  let sessionId
  if (match) {
    sessionId = await browser.attach(match.targetId)
  } else {
    console.log('没有找到目标页面，新开一个标签页。')
    const created = await browser.newPage(url)
    sessionId = created.sessionId
    await browser.waitForReady(sessionId)
  }

  await browser.send('Page.enable', {}, sessionId)
  await browser.send('Runtime.enable', {}, sessionId)
  await browser.send('DOM.enable', {}, sessionId)

  let currentUrl = await browser.evaluate(sessionId, 'location.href')
  if (/\/login/i.test(currentUrl) && !testing) {
    throw new Error('当前是登录页。请先在专用 Chrome 里登录小红书创作者账号，再重新运行。')
  }
  if (!testing && !currentUrl.includes('creator.xiaohongshu.com')) {
    throw new Error(`当前标签页不是创作服务平台：${currentUrl}`)
  }

  // The window may be parked on another creator page (notifications, 数据, 技能中心…).
  // Navigate back to the publish page instead of failing on missing inputs.
  if (!testing && !currentUrl.includes('/publish/publish')) {
    await browser.send('Page.navigate', { url: DEFAULT_URL }, sessionId)
    await browser.waitForReady(sessionId)
    currentUrl = await browser.evaluate(sessionId, 'location.href')
    if (/\/login/i.test(currentUrl)) {
      throw new Error('跳转发布页后被要求登录，登录态可能已过期，请在窗口里重新扫码。')
    }
    step(true, `已回到发布页：${currentUrl}`)
  }
  step(true, `已连接到 ${currentUrl}`)

  // The publish page opens on whichever tab it remembers; image-text is the only
  // one this filler supports, so select it before looking for inputs.
  const tab = await browser.evaluate(sessionId, `(() => {
    const target = [...document.querySelectorAll('div,span,button,a')]
      .find(el => el.textContent?.trim() === '上传图文' && el.offsetParent !== null)
    if (!target) return false
    target.click()
    return true
  })()`)
  if (tab) {
    step(true, '已切到「上传图文」')
  } else {
    // The tab label disappears once that tab is already selected.
    const editing = await browser.evaluate(sessionId, `Boolean([...document.querySelectorAll('[contenteditable="true"]')].find(el => el.offsetHeight > 80))`)
    step(editing, editing ? '当前已在图文编辑状态' : '没找到「上传图文」标签，按当前页面继续')
  }

  // The image is not optional: Xiaohongshu renders the title and body only
  // after the upload is accepted, so this has to happen first.
  {
    const { root } = await browser.send('DOM.getDocument', { depth: -1 }, sessionId)
    let nodeId = 0
    for (const selector of ['input[type=file].upload-input', 'input[type=file]']) {
      const found = await browser.send('DOM.querySelector', { nodeId: root.nodeId, selector }, sessionId)
      if (found.nodeId) {
        nodeId = found.nodeId
        break
      }
    }
    if (!nodeId) throw new Error('没找到图片上传控件（input[type=file]），页面可能改版')
    await browser.send('DOM.setFileInputFiles', { nodeId, files: images }, sessionId)
    step(true, `已提交 ${images.length} 张图片给上传控件`)
  }

  const FOUND = `(() => {
    const byPlaceholder = re => [...document.querySelectorAll('input, textarea')]
      .find(el => re.test(el.placeholder || '') && el.offsetParent !== null)
    const title = byPlaceholder(/标题/) ?? byPlaceholder(/填写标题/)
    const editors = [...document.querySelectorAll('[contenteditable="true"], [contenteditable=""]')]
      .filter(el => el.offsetHeight > 80)
    const body = editors[0]
    if (!title || !body) return { ok: false, title: Boolean(title), body: Boolean(body) }
    title.setAttribute('data-xhs-fill', 'title')
    body.setAttribute('data-xhs-fill', 'body')
    return { ok: true, maxTitle: title.getAttribute('maxlength') }
  })()`

  // Uploading is asynchronous: the editor mounts when the image is processed.
  let found = { ok: false }
  for (let attempt = 0; attempt < 25; attempt += 1) {
    found = await browser.evaluate(sessionId, FOUND)
    if (found.ok) break
    await new Promise(done => setTimeout(done, 1000))
  }

  if (!found.ok) {
    throw new Error(`等待 25 秒后仍找不到${found.title ? '' : '标题输入框'}${found.body ? '' : '正文编辑器'}。图片可能没上传成功，或页面改版。`)
  }

  await browser.evaluate(sessionId, `(() => {
    const el = document.querySelector('[data-xhs-fill="title"]')
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(payload.title)})
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  })()`)
  step(true, `标题已填入：${payload.title}`)

  // Clear whatever the editor prefilled, then type. Input.insertText is what a
  // real paste looks like to the page, so rich-text editors accept it.
  await browser.evaluate(sessionId, `(() => {
    const el = document.querySelector('[data-xhs-fill="body"]')
    el.focus()
    const range = document.createRange()
    range.selectNodeContents(el)
    const selection = getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    document.execCommand('delete')
    return true
  })()`)
  await browser.send('Input.insertText', { text: bodyText }, sessionId)

  const filled = await browser.evaluate(sessionId, `(() => {
    const el = document.querySelector('[data-xhs-fill="body"]')
    const text = (el.innerText || el.textContent || '').trim()
    return { length: text.length, head: text.slice(0, 40) }
  })()`)
  if (filled.length < bodyText.length * 0.8) {
    step(false, `正文只写入了 ${filled.length}/${bodyText.length} 字，可能被编辑器截断`)
  } else {
    step(true, `正文已写入 ${filled.length} 字`)
  }

  // A captcha or a risk prompt means stop here. Bypassing one is a different
  // kind of violation than filling a form, and this script does not do it.
  const challenge = await browser.evaluate(sessionId, `(() => {
    const hints = ['安全验证', '请完成验证', '拖动滑块', '验证码']
    const text = document.body?.innerText ?? ''
    return hints.find(hint => text.includes(hint)) ?? null
  })()`)
  if (challenge) {
    step(false, `检测到验证提示「${challenge}」，已停止。请在浏览器里手动完成验证。`)
  } else {
    step(true, '未检测到验证提示')
  }

  report.filledAt = new Date().toISOString()
  log.runs.push({ at: report.filledAt, id: payload.id })
  await mkdir(dirname(LOG_FILE), { recursive: true })
  await writeFile(LOG_FILE, `${JSON.stringify({ runs: log.runs.slice(-200) }, null, 2)}\n`, 'utf8')

  console.log('\n没有点发布。请在浏览器里检查正文和封面后自己点「发布」。')
  console.log(`本次填充已记账：今天第 ${recent.length + 1} 次（上限 ${MAX_PER_DAY}），30 分钟内不能再次运行。`)
} catch (error) {
  console.error(`\n失败：${error.message}`)
  process.exitCode = 1
} finally {
  browser.close()
}
