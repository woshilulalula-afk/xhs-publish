/**
 * Start the dedicated Chrome profile this filler drives, or reuse it when it is
 * already running.
 *
 * The profile lives outside the everyday browser on purpose: one place that
 * holds the Xiaohongshu login, no interference with normal browsing, and a
 * stable path for the automation to reattach to.
 */
import { spawn } from 'node:child_process'
import { mkdir, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PORT = Number(process.env.XHS_CDP_PORT ?? 9222)
const START_URL = 'https://creator.xiaohongshu.com/publish/publish'

// The preferred home is beside the rest of the workbench data. An agent shell is
// usually sandboxed to its workspace and cannot create directories in ~/.dsh, so
// fall back to a profile kept next to these scripts.
const PREFERRED_PROFILE = process.env.XHS_CHROME_PROFILE
  ?? join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'xhs-chrome')
const LOCAL_PROFILE = fileURLToPath(new URL('../.chrome-profile/', import.meta.url))

async function ensureDir(dir) {
  try {
    await mkdir(dir, { recursive: true })
    return dir
  } catch {
    return null
  }
}

let PROFILE = await ensureDir(PREFERRED_PROFILE)
if (!PROFILE) {
  PROFILE = await ensureDir(LOCAL_PROFILE)
  if (PROFILE) console.log(`无法在 ${PREFERRED_PROFILE} 建目录（被沙箱挡住），改用 ${PROFILE}`)
}
if (!PROFILE) {
  console.error('两个候选目录都不可写，无法准备 Chrome profile。')
  process.exit(1)
}

const baseArgs = [
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${PROFILE}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-features=Translate',
]

async function listening() {
  try {
    const response = await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1500) })
    return response.ok
  } catch {
    return false
  }
}

async function waitForPort(deadlineMs) {
  const started = Date.now()
  while (Date.now() - started < deadlineMs) {
    if (await listening()) return true
    await new Promise(resolve => setTimeout(resolve, 300))
  }
  return false
}

/** Spawn one attempt and report whether the debugging port came up. */
async function attempt(extraArgs, waitMs) {
  const child = spawn(CHROME, [...baseArgs, ...extraArgs, START_URL], { detached: true, stdio: 'ignore' })
  child.unref()
  return waitForPort(waitMs)
}

if (await listening()) {
  console.log(`调试端口 ${PORT} 已在监听，直接复用。`)
  await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(START_URL)}`, { method: 'PUT' })
    .then(() => console.log('已新开一个创作服务平台标签页。'))
    .catch(() => {})
  process.exit(0)
}

await mkdir(PROFILE, { recursive: true })

let started = await attempt([], 9000)

if (!started) {
  // Chrome's own sandbox cannot always initialise inside an agent shell: the
  // process dies with SIGTRAP before it opens the port. Retry without it and say so.
  console.log('Chrome 首次启动没有起来（沙箱初始化失败），改用 --no-sandbox 重试。')
  await rm(join(PROFILE, 'SingletonLock'), { force: true }).catch(() => {})
  started = await attempt(['--no-sandbox'], 12000)
}

if (!started) {
  console.error(`Chrome 仍然没有起来，端口 ${PORT} 不可用。`)
  console.error('可以自己在「终端」里手动运行这一行，然后重新执行 fill.mjs：')
  console.error(`"${CHROME}" ${baseArgs.join(' ')} --no-sandbox "${START_URL}"`)
  process.exit(1)
}

console.log(`已启动专用 Chrome（profile：${PROFILE}）`)
console.log('第一次使用请在这个窗口里登录小红书创作者账号，登录态保存在这个独立 profile 里。')
console.log('之后 fill.mjs 会复用同一个窗口，不需要再登录。')
