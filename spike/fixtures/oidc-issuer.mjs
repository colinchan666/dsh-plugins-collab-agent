import crypto from 'node:crypto'
import http from 'node:http'

export function createOidcIssuer({ issuer, audience }) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'dev', alg: 'RS256', use: 'sig' }

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    if (request.method === 'GET' && url.pathname === '/.well-known/jwks.json') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ keys: [jwk] }))
      return
    }
    if (request.method === 'POST' && url.pathname === '/token') {
      let body = ''
      for await (const chunk of request) body += chunk
      const claims = JSON.parse(body || '{}')
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ token: issue(claims) }))
      return
    }
    response.writeHead(404)
    response.end()
  })

  function issue(claims) {
    const now = Math.floor(Date.now() / 1000)
    const payload = { iss: issuer, aud: audience, iat: now, exp: now + 300, ...claims }
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'dev' })).toString('base64url')
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
    const signature = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${body}`), privateKey).toString('base64url')
    return `${header}.${body}.${signature}`
  }

  return { server, issue }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const issuer = process.env.OIDC_ISSUER ?? 'http://127.0.0.1:8899'
  const audience = process.env.OIDC_AUDIENCE ?? 'collab-registry'
  const { server, issue } = createOidcIssuer({ issuer, audience })
  const port = Number(process.env.PORT ?? 8899)
  server.listen(port, () => console.log(`oidc issuer on http://127.0.0.1:${port}`))
  if (process.env.PRINT_TOKEN === '1') {
    setTimeout(() => {
      console.log(issue({ repository_owner: process.env.OIDC_OWNER ?? 'acme', sub: `repo:${process.env.OIDC_OWNER ?? 'acme'}/quant:ref:refs/heads/main` }))
    }, 100)
  }
}
