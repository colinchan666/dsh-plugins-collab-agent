#!/usr/bin/env node
import fs from 'node:fs'

const args = process.argv.slice(2)
const registry = process.env.COLLAB_REGISTRY ?? 'http://127.0.0.1:8787'
const registryToken = process.env.COLLAB_REGISTRY_TOKEN
const command = args[0]
const file = args[1]

if (command === 'publish') {
  await publish(file)
} else if (command === 'list') {
  await list()
} else if (command === 'verify') {
  verify(file)
} else {
  usage()
  process.exitCode = 1
}

async function publish(manifestPath) {
  const manifest = readManifest(manifestPath)
  if (manifest.proof?.type === 'github-oidc' || manifest.proof?.type === 'oidc') {
    if (typeof manifest.proof.token !== 'string' || manifest.proof.token.length === 0) {
      const token = process.env.COLLAB_OIDC_TOKEN ?? process.env.GITHUB_OIDC_TOKEN
      if (token !== undefined) manifest.proof = { ...manifest.proof, token }
    }
  }
  const response = await fetch(`${registry}/v1/sessions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(registryToken === undefined ? {} : { 'x-registry-token': registryToken }),
    },
    body: JSON.stringify(manifest),
  })
  const body = await response.json()
  if (!response.ok) {
    throw new Error(`${response.status} ${body.error?.code ?? ''} ${body.error?.message ?? ''}`.trim())
  }
  console.log(JSON.stringify({ sessionId: body.sessionId, epoch: body.epoch, retryAfter: body.retryAfter }, null, 2))
  if (args.includes('--show-token')) console.log(`sessionToken=${body.sessionToken}`)
}

async function list() {
  const query = new URLSearchParams()
  const skill = valueOf('--skill')
  const label = valueOf('--label')
  if (skill !== undefined) query.set('skill', skill)
  if (label !== undefined) query.set('label', label)
  const response = await fetch(`${registry}/v1/sessions${query.size > 0 ? `?${query}` : ''}`)
  const body = await response.json()
  if (!response.ok) throw new Error(`${response.status} ${body.error?.message ?? ''}`)
  for (const session of body.sessions ?? []) {
    console.log(`${session.sessionId}\t${session.namespace}\t${session.card?.name ?? ''}`)
  }
}

function verify(manifestPath) {
  const manifest = readManifest(manifestPath)
  const errors = []
  if (typeof manifest.namespace !== 'string' || manifest.namespace.length === 0) errors.push('namespace is required')
  if (manifest.card === null || typeof manifest.card !== 'object') errors.push('card is required')
  else if (typeof manifest.card.name !== 'string') errors.push('card.name is required')
  if (manifest.proof === null || typeof manifest.proof !== 'object') errors.push('proof is required')
  if (errors.length > 0) {
    console.error(errors.join('\n'))
    process.exitCode = 1
    return
  }
  console.log('manifest ok')
}

function readManifest(manifestPath) {
  if (typeof manifestPath !== 'string' || manifestPath.length === 0) {
    throw new Error('manifest path is required')
  }
  return JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
}

function valueOf(flag) {
  const index = args.indexOf(flag)
  return index < 0 ? undefined : args[index + 1]
}

function usage() {
  console.log('usage: collab-registry publish <manifest.json> [--show-token]')
  console.log('       collab-registry list [--skill <id>] [--label <key=value>]')
  console.log('       collab-registry verify <manifest.json>')
}
