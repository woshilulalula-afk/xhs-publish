/**
 * Print the structure of the open publish page so selectors can be checked when
 * the platform changes its markup. Read-only: it clicks nothing and types nothing.
 *
 *   node probe.mjs
 */
import { Browser } from './cdp.mjs'

const port = Number(process.env.XHS_CDP_PORT ?? 9222)
const host = 'creator.xiaohongshu.com'
const asImageText = process.argv.includes('--image-text')
const uploadIndex = process.argv.indexOf('--upload')
const uploadPath = uploadIndex === -1 ? undefined : process.argv[uploadIndex + 1]

const browser = await Browser.connect({ port })
try {
  const page = (await browser.pages()).find(target => target.url.includes(host))
  if (!page) {
    console.error(`没有打开 ${host} 的标签页。先跑一次 launch.mjs。`)
    process.exit(1)
  }
  const sessionId = await browser.attach(page.targetId)
  if (asImageText) {
    const clicked = await browser.evaluate(sessionId, `(() => {
      const tab = [...document.querySelectorAll('div,span,button,a')]
        .find(el => el.textContent?.trim() === '上传图文' && el.offsetParent !== null)
      if (!tab) return false
      tab.click()
      return true
    })()`)
    console.log(`切到「上传图文」：${clicked ? '成功' : '没找到标签'}`)
    await new Promise(done => setTimeout(done, 2500))
  }
  if (uploadPath) {
    await browser.send('DOM.enable', {}, sessionId)
    const { root } = await browser.send('DOM.getDocument', { depth: -1 }, sessionId)
    const { nodeId } = await browser.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' }, sessionId)
    if (!nodeId) {
      console.log('没找到文件输入框，跳过上传')
    } else {
      await browser.send('DOM.setFileInputFiles', { nodeId, files: [uploadPath] }, sessionId)
      console.log(`已提交图片：${uploadPath}，等待编辑器出现`)
      await new Promise(done => setTimeout(done, 6000))
    }
  }
  const dump = await browser.evaluate(sessionId, `(() => {
    const pick = el => ({
      tag: el.tagName,
      type: el.getAttribute('type') ?? undefined,
      placeholder: el.getAttribute('placeholder') ?? undefined,
      maxlength: el.getAttribute('maxlength') ?? undefined,
      cls: (el.className || '').toString().slice(0, 60),
      label: el.getAttribute('aria-label') ?? undefined,
    })
    return {
      url: location.href,
      title: document.title,
      inputs: [...document.querySelectorAll('input, textarea')].filter(el => el.offsetParent !== null).map(pick),
      fileInputs: document.querySelectorAll('input[type=file]').length,
      editables: [...document.querySelectorAll('[contenteditable="true"], [contenteditable=""]')]
        .map(el => ({ cls: (el.className || '').toString().slice(0, 60), height: el.offsetHeight, head: (el.innerText || '').slice(0, 40) })),
      textHints: [...new Set([...document.querySelectorAll('button, div, span')]
        .map(el => el.textContent?.trim())
        .filter(text => text && text.length <= 6 && /发布|图文|视频|话题|标题|上传/.test(text)))],
    }
  })()`)
  console.log(JSON.stringify(dump, null, 2))
} finally {
  browser.close()
}
