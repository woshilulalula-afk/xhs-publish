/**
 * Report what the publish page currently holds. Read-only.
 *
 *   node status.mjs
 */
import { Browser } from './cdp.mjs'

const port = Number(process.env.XHS_CDP_PORT ?? 9222)
const host = 'creator.xiaohongshu.com'

const browser = await Browser.connect({ port })
try {
  const page = (await browser.pages()).find(target => target.url.includes(host))
  if (!page) {
    console.log('没有打开创作服务平台的标签页。先跑一次 launch.mjs。')
    process.exit(0)
  }
  const sessionId = await browser.attach(page.targetId)
  const state = await browser.evaluate(sessionId, `(() => ({
    url: location.href,
    title: document.querySelector('input[placeholder*="标题"]')?.value ?? '',
    bodyLength: (document.querySelector('[contenteditable="true"]')?.innerText || '').length,
  }))()`)
  const loggedIn = !/\/login/.test(state.url)
  console.log(`页面：${state.url}`)
  console.log(`登录：${loggedIn ? '已登录' : '未登录，需要在窗口里扫码'}`)
  if (loggedIn) {
    console.log(`标题：${state.title || '（空）'}`)
    console.log(`正文：${state.bodyLength} 字`)
  }
} finally {
  browser.close()
}
