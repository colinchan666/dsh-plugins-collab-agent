import crypto from 'node:crypto'

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

export function acceptWebSocket(request, socket) {
  const key = request.headers['sec-websocket-key']
  if (typeof key !== 'string' || key.length === 0) {
    socket.destroy()
    return undefined
  }
  const accept = crypto.createHash('sha1').update(`${key}${GUID}`).digest('base64')
  socket.write([
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '',
    '',
  ].join('\r\n'))
  return createConnection(socket)
}

function createConnection(socket) {
  const listeners = { message: [], close: [] }
  let buffer = Buffer.alloc(0)
  let closed = false

  const connection = {
    send(text) {
      if (!closed) sendFrame(socket, 0x1, Buffer.from(text))
    },
    onMessage(listener) { listeners.message.push(listener) },
    onClose(listener) { listeners.close.push(listener) },
    close() {
      if (closed) return
      closed = true
      try { sendFrame(socket, 0x8, Buffer.alloc(0)) } catch { /* already closed */ }
      try { socket.destroy() } catch { /* already closed */ }
      for (const listener of listeners.close) listener()
    },
  }

  socket.on('data', chunk => {
    buffer = Buffer.concat([buffer, chunk])
    for (;;) {
      const frame = parseFrame(buffer)
      if (frame === undefined) break
      buffer = buffer.subarray(frame.consumed)
      if (frame.opcode === 0x1) {
        for (const listener of listeners.message) listener(frame.payload.toString('utf8'))
      } else if (frame.opcode === 0x8) {
        connection.close()
        return
      } else if (frame.opcode === 0x9) {
        sendFrame(socket, 0xA, frame.payload)
      }
    }
  })
  socket.on('close', () => {
    if (closed) return
    closed = true
    for (const listener of listeners.close) listener()
  })
  socket.on('error', () => { /* connection teardown */ })
  return connection
}

function parseFrame(buffer) {
  if (buffer.length < 2) return undefined
  const first = buffer[0]
  const second = buffer[1]
  const opcode = first & 0x0f
  const masked = (second & 0x80) !== 0
  let length = second & 0x7f
  let offset = 2
  if (length === 126) {
    if (buffer.length < 4) return undefined
    length = buffer.readUInt16BE(2)
    offset = 4
  } else if (length === 127) {
    if (buffer.length < 10) return undefined
    length = Number(buffer.readBigUInt64BE(2))
    offset = 10
  }
  const maskOffset = offset
  if (masked) offset += 4
  if (buffer.length < offset + length) return undefined
  let payload = buffer.subarray(offset, offset + length)
  if (masked) {
    const mask = buffer.subarray(maskOffset, maskOffset + 4)
    const copy = Buffer.from(payload)
    for (let index = 0; index < copy.length; index += 1) copy[index] ^= mask[index % 4]
    payload = copy
  }
  return { opcode, payload, consumed: offset + length }
}

function sendFrame(socket, opcode, payload) {
  const length = payload.length
  let header
  if (length < 126) {
    header = Buffer.from([0x80 | opcode, length])
  } else if (length < 65536) {
    header = Buffer.alloc(4)
    header[0] = 0x80 | opcode
    header[1] = 126
    header.writeUInt16BE(length, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = 0x80 | opcode
    header[1] = 127
    header.writeBigUInt64BE(BigInt(length), 2)
  }
  socket.write(Buffer.concat([header, payload]))
}
