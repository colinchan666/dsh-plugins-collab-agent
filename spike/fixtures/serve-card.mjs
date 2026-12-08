import http from 'node:http'
import fs from 'node:fs'

const manifest = JSON.parse(fs.readFileSync(new URL('./agent.json', import.meta.url), 'utf8'))
const server = http.createServer((request, response) => {
  if (request.url === '/.well-known/agent-card.json') {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify(manifest.card))
    return
  }
  response.writeHead(404)
  response.end()
})
server.listen(Number(process.env.PORT ?? 8788), () => {
  console.log('card server listening on http://127.0.0.1:8788')
})
