import express from 'express'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as adapter from './zapo-adapter.js'
import { createZapoStore } from './zapo-store.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const PORT = Number(process.env.PORT) || 3000
const HOST = '0.0.0.0'
const SESSION_DIR = process.env.ZAPO_SESSION_DIR || path.join(__dirname, 'sessions')

const zapoStore = createZapoStore(SESSION_DIR)

const app = express()
app.use(express.json({ limit: '256kb' }))

const safeSessionId = (raw) => {
  const cleaned = String(raw || 'default').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64)
  return cleaned || 'default'
}

app.get('/api/info', (_req, res) => {
  res.json({
    name: 'zapo-adapter',
    description: 'Drop-in Baileys-compatible WASocket facade and persistent file store built on top of zapo-js',
    nodeVersion: process.version,
    serverNet: adapter.S_WHATSAPP_NET,
    disconnectReasons: adapter.DisconnectReason,
    exports: Object.keys(adapter).sort(),
    storeDomains: Object.keys(zapoStore.backend.stores),
    lidMappingCount: Object.keys(zapoStore.getLidMappings()).length
  })
})

app.get('/api/version', async (_req, res) => {
  try {
    const result = await adapter.fetchLatestBaileysVersion()
    res.json(result)
  } catch (err) {
    res.status(500).json({ error: err?.message || 'Failed to resolve version' })
  }
})

app.get('/api/jid/decode', (req, res) => {
  const jid = String(req.query.jid || '').trim().slice(0, 200)
  if (!jid) return res.status(400).json({ error: 'Query parameter "jid" is required' })
  res.json({
    input: jid,
    decoded: adapter.jidDecode(jid) ?? null,
    normalized: adapter.jidNormalizedUser(jid),
    flags: {
      isJidUser: adapter.isJidUser(jid),
      isJidGroup: adapter.isJidGroup(jid),
      isLidUser: adapter.isLidUser(jid),
      isJidBroadcast: adapter.isJidBroadcast(jid),
      isJidStatusBroadcast: adapter.isJidStatusBroadcast(jid),
      isJidNewsletter: adapter.isJidNewsletter(jid)
    }
  })
})

app.get('/api/jid/compare', (req, res) => {
  const a = String(req.query.a || '').trim().slice(0, 200)
  const b = String(req.query.b || '').trim().slice(0, 200)
  if (!a || !b) return res.status(400).json({ error: 'Query parameters "a" and "b" are required' })
  res.json({
    a,
    b,
    sameUser: adapter.areJidsSameUser(a, b)
  })
})

app.get('/api/message/id', (req, res) => {
  const prefix = String(req.query.prefix || '3EB0').replace(/[^A-Za-z0-9]/g, '').slice(0, 12) || '3EB0'
  const id = adapter.generateMessageID(prefix)
  res.json({
    id,
    device: adapter.getDevice(id)
  })
})

app.post('/api/message/generate', async (req, res) => {
  try {
    const jid = String(req.body?.jid || '').trim().slice(0, 200)
    const text = req.body?.text
    if (!jid || typeof text !== 'string' || !text.length) {
      return res.status(400).json({ error: 'Fields "jid" and non-empty "text" are required' })
    }
    const content = await adapter.generateWAMessageContent({ text: text.slice(0, 4000) })
    const message = adapter.generateWAMessageFromContent(adapter.jidNormalizedUser(jid) || jid, content)
    res.json({
      contentType: adapter.getContentType(message.message) ?? null,
      message
    })
  } catch (err) {
    res.status(500).json({ error: err?.message || 'Failed to generate message' })
  }
})

app.get('/api/store/status', (req, res) => {
  const sessionId = safeSessionId(req.query.sessionId)
  const ctx = zapoStore.getSessionContext(sessionId)
  const creds = zapoStore.getCredentials(sessionId)
  res.json({
    sessionId,
    registered: Boolean(creds?.meJid),
    meJid: creds?.meJid || null,
    meLid: creds?.meLid || null,
    pushName: creds?.pushName || creds?.name || null,
    loadedDomains: Object.keys(ctx.domains),
    availableDomains: Object.keys(zapoStore.backend.stores),
    lidMappingCount: Object.keys(zapoStore.getLidMappings()).length
  })
})

app.get('/api/store/lids', (_req, res) => {
  res.json({ mappings: zapoStore.getLidMappings() })
})

app.post('/api/store/lid', async (req, res) => {
  const lid = adapter.jidNormalizedUser(String(req.body?.lid || '').trim())
  const pn = adapter.jidNormalizedUser(String(req.body?.pn || '').trim())
  if (!lid.endsWith('@lid') || !pn.endsWith('@s.whatsapp.net')) {
    return res.status(400).json({
      error: 'Expected "lid" ending with @lid and "pn" ending with @s.whatsapp.net'
    })
  }
  zapoStore.storeLidMapping(lid, pn)
  res.json({ ok: true, lid, pn, count: Object.keys(zapoStore.getLidMappings()).length })
})

app.use(express.static(path.join(__dirname, 'public')))

app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api/')) return next()
  res.sendFile(path.join(__dirname, 'public', 'index.html'))
})

const server = app.listen(PORT, HOST, () => {
  console.log(`zapo-adapter server listening on http://${HOST}:${PORT}`)
})

const shutdown = () => {
  server.close(() => process.exit(0))
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
