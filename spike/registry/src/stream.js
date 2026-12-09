import { acceptWebSocket } from './websocket.js'

export function attachStream(server, { store, queue, presence, results }) {
  server.on('upgrade', (request, socket) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    if (url.pathname !== '/v1/stream') {
      socket.destroy()
      return
    }
    const connection = acceptWebSocket(request, socket)
    if (connection === undefined) return
    let sessionId
    connection.onMessage(async text => {
      let message
      try { message = JSON.parse(text) } catch { return }
      if (message?.type === 'hello') {
        const session = await store.get(message.sessionId)
        if (session === undefined || session.token !== message.token) {
          connection.close()
          return
        }
        sessionId = message.sessionId
        await presence.attach(sessionId, connection)
        connection.send(JSON.stringify({ type: 'welcome', sessionId }))
        const pending = queue.get(sessionId)
        if (pending !== undefined && pending.length > 0) {
          for (const task of pending) connection.send(JSON.stringify({ type: 'task.assign', task }))
          queue.delete(sessionId)
        }
        return
      }
      if (message?.type === 'task.result') {
        results.set(message.taskId, { ok: message.ok === true, at: Date.now() })
        return
      }
    })
    connection.onClose(() => {
      if (sessionId !== undefined) presence.detach(sessionId, connection)
    })
  })
  return { dispatch: (sessionId, task) => presence.dispatch(sessionId, task) }
}
