/**
 * Minimal Chrome DevTools Protocol client.
 *
 * No dependencies: Node 22+ ships a global WebSocket, which is all the protocol
 * transport needs. Everything else is request/response bookkeeping over the
 * browser-level socket with flat sessions.
 */

/** Error raised for a protocol response with an `error` payload. */
export class CdpError extends Error {
  constructor(message, code, data) {
    super(message)
    this.name = 'CdpError'
    this.code = code
    this.data = data
  }
}

async function fetchJson(url, timeoutMs) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`)
  return response.json()
}

/** One attached browser, addressed by its DevTools port. */
export class Browser {
  constructor(socket) {
    this.socket = socket
    this.nextId = 0
    this.pending = new Map()
    this.closed = false
    socket.addEventListener('message', event => {
      let message
      try {
        message = JSON.parse(event.data)
      } catch {
        return
      }
      if (message.id === undefined) return
      const entry = this.pending.get(message.id)
      if (!entry) return
      this.pending.delete(message.id)
      clearTimeout(entry.timer)
      if (message.error) entry.reject(new CdpError(message.error.message, message.error.code, message.error.data))
      else entry.resolve(message.result)
    })
    socket.addEventListener('close', () => {
      this.closed = true
      for (const entry of this.pending.values()) {
        clearTimeout(entry.timer)
        entry.reject(new Error('DevTools connection closed'))
      }
      this.pending.clear()
    })
  }

  /**
   * Attach to a running Chrome that was started with --remote-debugging-port.
   * @param {{port?: number, timeoutMs?: number}} options - port and connect budget.
   */
  static async connect({ port = 9222, timeoutMs = 15000 } = {}) {
    let version
    try {
      version = await fetchJson(`http://127.0.0.1:${port}/json/version`, timeoutMs)
    } catch (cause) {
      throw new Error(
        `连不上 Chrome 的调试端口 ${port}。先用 scripts/launch.mjs 启动浏览器，并完成一次登录。`,
        { cause },
      )
    }
    const socket = new WebSocket(version.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('DevTools WebSocket 握手超时')), timeoutMs)
      socket.addEventListener('open', () => { clearTimeout(timer); resolve() }, { once: true })
      socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('DevTools WebSocket 握手失败')) }, { once: true })
    })
    return new Browser(socket)
  }

  /** Send one protocol command, optionally inside an attached session. */
  send(method, params = {}, sessionId) {
    if (this.closed) return Promise.reject(new Error('DevTools connection closed'))
    const id = (this.nextId += 1)
    const payload = { id, method, params }
    if (sessionId) payload.sessionId = sessionId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`DevTools 命令超时：${method}`))
      }, 60000)
      this.pending.set(id, { resolve, reject, timer })
      this.socket.send(JSON.stringify(payload))
    })
  }

  /** All page targets, in creation order. */
  async pages() {
    const { targetInfos } = await this.send('Target.getTargets')
    return targetInfos.filter(target => target.type === 'page')
  }

  /** Attach to a page target and return its flat session id. */
  async attach(targetId) {
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true })
    return sessionId
  }

  /** Open a new page at `url` and attach to it. */
  async newPage(url, { attach = true } = {}) {
    const { targetId } = await this.send('Target.createTarget', { url })
    const sessionId = attach ? await this.attach(targetId) : undefined
    return { targetId, sessionId }
  }

  /**
   * Poll until the session's document reports a complete load. Polling beats
   * waiting for Page.loadEventFired: a page created with Target.createTarget
   * can finish loading before the listener is attached.
   */
  async waitForReady(sessionId, timeoutMs = 20000) {
    const started = Date.now()
    while (Date.now() - started < timeoutMs) {
      try {
        const state = await this.evaluate(sessionId, 'document.readyState')
        if (state === 'complete') return
      } catch {
        // The execution context may not exist yet; keep polling.
      }
      await new Promise(done => setTimeout(done, 250))
    }
    throw new Error('页面加载超时')
  }

  /** Evaluate an expression in the page and return its value. */
  async evaluate(sessionId, expression) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    }, sessionId)
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text ?? '页面脚本执行失败')
    }
    return result.value
  }

  close() {
    this.closed = true
    try { this.socket.close() } catch { /* already gone */ }
  }
}
