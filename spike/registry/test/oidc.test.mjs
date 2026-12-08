import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'

import { createOidcVerifier } from '../src/oidc.js'

const ISSUER = 'https://token.actions.githubusercontent.com'
const AUDIENCE = 'collab-registry'
const NOW = 1_700_000_000_000

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }

function sign(payload, key = privateKey, kid = 'k1') {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString('base64url')
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const signature = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${body}`), key).toString('base64url')
  return `${header}.${body}.${signature}`
}

function verifier(fetchImpl = async () => new Response(JSON.stringify({ keys: [jwk] }))) {
  return createOidcVerifier({
    issuer: ISSUER,
    audience: AUDIENCE,
    jwksUrl: 'https://example.test/jwks',
    fetchImpl,
    now: () => NOW,
  })
}

const baseClaims = {
  iss: ISSUER,
  aud: AUDIENCE,
  exp: Math.floor(NOW / 1000) + 60,
  sub: 'repo:acme/quant:ref:refs/heads/main',
  repository_owner: 'acme',
}

test('verifies a valid github oidc token', async () => {
  const claims = await verifier()(sign(baseClaims))
  assert.equal(claims.repository_owner, 'acme')
})

test('rejects a wrong audience', async () => {
  await assert.rejects(verifier()(sign({ ...baseClaims, aud: 'other' })), /unexpected audience/u)
})

test('rejects an expired token', async () => {
  await assert.rejects(verifier()(sign({ ...baseClaims, exp: Math.floor(NOW / 1000) - 1 })), /expired/u)
})

test('rejects a bad signature', async () => {
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  await assert.rejects(verifier()(sign(baseClaims, other)), /invalid signature/u)
})
