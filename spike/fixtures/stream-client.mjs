const registry = process.env.COLLAB_REGISTRY ?? 'http://127.0.0.1:8787'
const sessionId = process.env.SESSION_ID
const sessionToken = process.env.SESSION_TOKEN

if (sessionId === undefined || sessionToken === undefined) {
  console.error('SESSION_ID and SESSION_TOKEN are required')
  process.exit(1)
}

const socket = new WebSocket(`${registry.replace(/^http/, 'ws')}/v1/stream`)
socket.onopen = () => {
  socket.send(JSON.stringify({ type: 'hello', sessionId, token: sessionToken }))
}
socket.onmessage = event => {
  const message = JSON.parse(event.data)
  if (message.type === 'welcome') {
    console.log(`welcome ${message.sessionId}`)
    return
  }
  if (message.type === 'task.assign') {
    console.log(`task ${message.task.taskId} ${message.task.kind ?? ''}`.trim())
    socket.send(JSON.stringify({ type: 'task.result', taskId: message.task.taskId, ok: true }))
  }
}
socket.onclose = () => console.log('stream closed')
