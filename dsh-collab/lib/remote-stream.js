/**
 * Reverse stream client for the remote registry.
 *
 * The registry dispatches `task.assign` over this WebSocket. Registration and
 * heartbeats stay on HTTP; this module only owns the long-lived stream,
 * reconnects with exponential backoff, and reports readiness.
 */
export class RemoteStream {
  constructor({
    url,
    sessionId,
    token,
    onTask,
    onCancel = undefined,
    onResult = undefined,
    onStatus = () => {},
    onClosed = () => {},
    WebSocketImpl = globalThis.WebSocket,
    warn = () => {},
    reconnectBaseMs = 1_000,
    reconnectMaxMs = 30_000,
  }) {
    this.url = url
    this.sessionId = sessionId
    this.token = token
    this.onTask = onTask
    this.onCancel = onCancel
    this.onResult = onResult
    this.onStatus = onStatus
    this.onClosed = onClosed
    this.WebSocketImpl = WebSocketImpl
    this.warn = warn
    this.reconnectBaseMs = reconnectBaseMs
    this.reconnectMaxMs = reconnectMaxMs
    this.socket = undefined
    this.timer = undefined
    this.attempts = 0
    this.started = false
    this.closed = false
    this.ready = false
  }

  start() {
    if (this.started) return
    this.started = true
    this.connect()
  }

  connect() {
    if (this.closed) return
    if (typeof this.WebSocketImpl !== 'function') {
      this.warn('remote stream unavailable: no WebSocket implementation')
      this.closed = true
      return
    }
    let socket
    try {
      socket = new this.WebSocketImpl(this.url)
    } catch (error) {
      this.warn(`remote stream connect failed: ${error.message}`)
      this.scheduleReconnect()
      return
    }
    this.socket = socket
    const on = (type, listener) => {
      if (typeof socket.addEventListener === 'function') socket.addEventListener(type, listener)
      else socket[`on${type}`] = listener
    }
    on('open', () => {
      this.ready = false
      this.send({ type: 'hello', sessionId: this.sessionId, token: this.token })
    })
    on('message', event => {
      const text = typeof event?.data === 'string' ? event.data : String(event?.data ?? event)
      let message
      try { message = JSON.parse(text) } catch { return }
      this.handle(message)
    })
    on('close', () => {
      this.ready = false
      if (this.socket === socket) this.socket = undefined
      this.onStatus('disconnected')
      if (!this.closed) this.scheduleReconnect()
    })
    on('error', () => { /* close follows */ })
  }

  handle(message) {
    if (message?.type === 'welcome') {
      this.ready = true
      this.attempts = 0
      this.onStatus('ready')
      return
    }
    if (message?.type === 'task.assign') {
      Promise.resolve(this.onTask?.(message.task)).catch(error => {
        this.warn(`remote task delivery failed: ${error.message}`)
      })
      return
    }
    if (message?.type === 'task.cancel') {
      Promise.resolve(this.onCancel?.(message.taskId)).catch(error => {
        this.warn(`remote task cancellation failed: ${error.message}`)
      })
      return
    }
    if (message?.type === 'task.result') {
      this.send({ type: 'task.result.ack', taskId: message.taskId })
      Promise.resolve(this.onResult?.(message)).catch(error => {
        this.warn(`remote task result handling failed: ${error.message}`)
      })
    }
  }

  send(payload) {
    if (this.socket === undefined) return false
    try {
      this.socket.send(JSON.stringify(payload))
      return true
    } catch (error) {
      this.warn(`remote stream send failed: ${error.message}`)
      return false
    }
  }

  sendResult(taskId, ok) {
    return this.send({ type: 'task.result', taskId, ok: ok === true })
  }

  scheduleReconnect() {
    if (this.closed || this.timer !== undefined) return
    const delay = Math.min(this.reconnectMaxMs, this.reconnectBaseMs * 2 ** this.attempts)
    this.attempts += 1
    this.timer = setTimeout(() => {
      this.timer = undefined
      if (!this.closed) this.connect()
    }, delay)
    this.timer.unref?.()
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.ready = false
    if (this.timer !== undefined) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
    const socket = this.socket
    this.socket = undefined
    try { socket?.close?.() } catch { /* already closed */ }
    this.onClosed()
  }
}
