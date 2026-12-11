import { acceptWebSocket } from './websocket.js'

export function attachStream(server, { store, queue, presence, results, onAck = () => {} }) {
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
        const pending = await queue.drain(sessionId)
        for (const task of pending) connection.send(JSON.stringify({ type: 'task.assign', task }))
        const resultsPending = await results.pendingResults(sessionId)
        for (const item of resultsPending) {
          connection.send(JSON.stringify({ type: 'task.result', taskId: item.taskId, result: item.result }))
        }
        return
      }
      if (message?.type === 'task.result') {
        await results.setResult(message.taskId, { ok: message.ok === true, at: Date.now() })
        return
      }
      if (message?.type === 'task.result.ack') {
        await results.ackResult(message.taskId)
        onAck(message.taskId)
        return
      }
    })
    connection.onClose(() => {
      if (sessionId !== undefined) presence.detach(sessionId, connection)
    })
  })
  return {
    dispatch: (sessionId, task) => presence.dispatch(sessionId, task),
    cancel: (sessionId, taskId) => presence.cancel(sessionId, taskId),
    notify: (sessionId, message) => presence.notify(sessionId, message),
  }
}
