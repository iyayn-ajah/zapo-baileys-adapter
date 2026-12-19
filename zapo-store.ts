import fs from 'node:fs'
import path from 'node:path'
import {
  createStore,
  WaAuthMemoryStore,
  WaSignalMemoryStore,
  WaPreKeyMemoryStore,
  WaSessionMemoryStore,
  WaIdentityMemoryStore,
  SenderKeyMemoryStore,
  WaAppStateMemoryStore,
  WaPrivacyTokenMemoryStore,
  WaContactMemoryStore,
  WaThreadMemoryStore,
  WaMessageMemoryStore
} from 'zapo-js-core/store'
export * from 'zapo-js-core/store'

function encodeValue(val) {
  if (val === null || val === undefined) return val
  if (typeof val === 'bigint') return { __t: 'bi', v: val.toString() }
  if (val instanceof Date) return { __t: 'date', v: val.toISOString() }
  if (Buffer.isBuffer(val) || val instanceof Uint8Array) {
    return { __t: 'u8', v: Buffer.from(val.buffer, val.byteOffset, val.byteLength).toString('base64') }
  }
  if (val instanceof Map) {
    const entries = []
    for (const [k, v] of val.entries()) {
      entries.push([encodeValue(k), encodeValue(v)])
    }
    return { __t: 'map', v: entries }
  }
  if (val instanceof Set) {
    const items = []
    for (const item of val.values()) {
      items.push(encodeValue(item))
    }
    return { __t: 'set', v: items }
  }
  if (Array.isArray(val)) return val.map(encodeValue)
  if (typeof val === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(val)) {
      if (typeof v === 'function') continue
      out[k] = encodeValue(v)
    }
    return out
  }
  return val
}

function decodeValue(val) {
  if (val === null || val === undefined) return val
  if (Array.isArray(val)) return val.map(decodeValue)
  if (typeof val === 'object') {
    if (val.__t === 'bi' && typeof val.v === 'string') return BigInt(val.v)
    if (val.__t === 'date' && typeof val.v === 'string') return new Date(val.v)
    if (val.__t === 'u8' && typeof val.v === 'string') return new Uint8Array(Buffer.from(val.v, 'base64'))
    if (val.__t === 'map' && Array.isArray(val.v)) {
      const m = new Map()
      for (const [k, v] of val.v) m.set(decodeValue(k), decodeValue(v))
      return m
    }
    if (val.__t === 'set' && Array.isArray(val.v)) {
      const s = new Set()
      for (const item of val.v) s.add(decodeValue(item))
      return s
    }
    const out = {}
    for (const [k, v] of Object.entries(val)) out[k] = decodeValue(v)
    return out
  }
  return val
}

function snapshotFields(instance, fields) {
  const out = {}
  for (const field of fields) {
    out[field] = encodeValue(instance[field])
  }
  return out
}

function restoreFields(instance, data, fields) {
  if (!data || typeof data !== 'object') return
  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(data, field)) {
      instance[field] = decodeValue(data[field])
    }
  }
}

function wrapMutatingMethods(instance, methods, onMutate) {
  for (const method of methods) {
    if (typeof instance[method] !== 'function') continue
    const orig = instance[method].bind(instance)
    instance[method] = async (...args) => {
      const result = await orig(...args)
      onMutate()
      return result
    }
  }
  return instance
}

/**
 * Zero-native-dependency persistent file backend for zapo-js.
 * Wraps the official zapo-js in-memory stores with lossless Uint8Array/Map/Set
 * JSON persistence stored inside the configured session directory.
 */
export function createZapoFileBackend(sessionDir = './sessions') {
  const resolvedDir = path.resolve(process.cwd(), sessionDir)
  fs.mkdirSync(resolvedDir, { recursive: true })

  const stateBySession = new Map()
  const lidMapPath = path.join(resolvedDir, 'lid-mappings.json')
  let lidMappings = {}
  try {
    if (fs.existsSync(lidMapPath)) {
      lidMappings = JSON.parse(fs.readFileSync(lidMapPath, 'utf8')) || {}
    }
  } catch {
    lidMappings = {}
  }

  let lidFlushTimer = null
  function scheduleLidFlush() {
    if (lidFlushTimer) return
    lidFlushTimer = setTimeout(async () => {
      lidFlushTimer = null
      try {
        fs.mkdirSync(resolvedDir, { recursive: true })
        const tmp = `${lidMapPath}.tmp`
        await fs.promises.writeFile(tmp, JSON.stringify(lidMappings))
        await fs.promises.rename(tmp, lidMapPath)
      } catch {}
    }, 800)
    if (typeof lidFlushTimer.unref === 'function') lidFlushTimer.unref()
  }

  function getSessionContext(sessionId) {
    if (stateBySession.has(sessionId)) return stateBySession.get(sessionId)
    const safeId = String(sessionId || 'default').replace(/[^a-zA-Z0-9._-]/g, '_')
    const filePath = path.join(resolvedDir, `zapo-store-${safeId}.json`)
    let initial: Record<string, any> = {}
    try {
      if (fs.existsSync(filePath)) {
        initial = JSON.parse(fs.readFileSync(filePath, 'utf8')) || {}
      }
    } catch {
      initial = {}
    }

    const ctx: Record<string, any> = {
      filePath,
      initial,
      domains: {} as Record<string, any>,
      flushTimer: null as any,
      flushing: false,
      dirty: false
    }

    const doFlush = async () => {
      if (ctx.flushing) {
        ctx.dirty = true
        return
      }
      ctx.flushing = true
      ctx.dirty = false
      try {
        fs.mkdirSync(resolvedDir, { recursive: true })
        const payload = {}
        for (const [domain, entry] of Object.entries<any>(ctx.domains)) {
          payload[domain] = snapshotFields(entry.store, entry.fields)
        }
        const tmp = `${filePath}.tmp`
        await fs.promises.writeFile(tmp, JSON.stringify(payload))
        await fs.promises.rename(tmp, filePath)
      } catch (err) {
        console.warn('[zapo-store] Flush failed:', err?.message || err)
      } finally {
        ctx.flushing = false
        if (ctx.dirty) scheduleFlush()
      }
    }

    const scheduleFlush = () => {
      if (ctx.flushTimer) return
      ctx.flushTimer = setTimeout(() => {
        ctx.flushTimer = null
        doFlush().catch(() => {})
      }, 250)
      if (typeof ctx.flushTimer.unref === 'function') ctx.flushTimer.unref()
    }

    ctx.scheduleFlush = scheduleFlush
    ctx.flushNow = doFlush
    ctx.getAuthCredentials = () => ctx.domains.auth?.store?.credentials || null
    ctx.register = (domain, store, fields, mutators) => {
      restoreFields(store, ctx.initial[domain], fields)
      wrapMutatingMethods(store, mutators, scheduleFlush)
      ctx.domains[domain] = { store, fields }
      return store
    }

    stateBySession.set(sessionId, ctx)
    return ctx
  }

  const backend = {
    stores: {
      auth: (sessionId) => getSessionContext(sessionId).register(
        'auth',
        new WaAuthMemoryStore(),
        ['credentials'],
        ['save', 'clear']
      ),
      signal: (sessionId) => getSessionContext(sessionId).register(
        'signal',
        new WaSignalMemoryStore(),
        ['registrationInfo', 'signedPreKey', 'signedPreKeyRotationTs'],
        ['setRegistrationInfo', 'setSignedPreKey', 'setSignedPreKeyRotationTs', 'clear']
      ),
      preKey: (sessionId) => getSessionContext(sessionId).register(
        'preKey',
        new WaPreKeyMemoryStore(),
        [
          'preKeys',
          'uploadedPreKeys',
          'kyberPreKeys',
          'lastResortKyberPreKeys',
          'serverHasPreKeys',
          'nextPreKeyId',
          'nextKyberPreKeyId',
          'pqMigrated'
        ],
        [
          'putPreKey',
          'getOrGenPreKeys',
          'consumePreKeyById',
          'getOrGenSinglePreKey',
          'markKeyAsUploaded',
          'setServerHasPreKeys',
          'putKyberPreKeys',
          'consumeKyberPreKeyById',
          'removeKyberPreKeys',
          'reserveKyberPreKeyIds',
          'setPqMigrated',
          'clear'
        ]
      ),
      session: (sessionId) => getSessionContext(sessionId).register(
        'session',
        new WaSessionMemoryStore(),
        ['signalSessions'],
        ['setSession', 'setSessionsBatch', 'deleteSession', 'clear']
      ),
      identity: (sessionId) => getSessionContext(sessionId).register(
        'identity',
        new WaIdentityMemoryStore(),
        ['remoteIdentities'],
        ['setRemoteIdentity', 'setRemoteIdentities', 'clear']
      ),
      senderKey: (sessionId) => getSessionContext(sessionId).register(
        'senderKey',
        new SenderKeyMemoryStore(),
        ['senderKeys', 'senderDistributions'],
        [
          'upsertSenderKey',
          'upsertSenderKeyDistribution',
          'upsertSenderKeyDistributions',
          'deleteDeviceSenderKey',
          'markForgetSenderKey',
          'clear'
        ]
      ),
      appState: (sessionId) => getSessionContext(sessionId).register(
        'appState',
        new WaAppStateMemoryStore(),
        ['keys', 'collections'],
        ['upsertSyncKeys', 'setCollectionStates', 'clear']
      ),
      privacyToken: (sessionId) => getSessionContext(sessionId).register(
        'privacyToken',
        new WaPrivacyTokenMemoryStore(),
        ['records'],
        ['upsert', 'upsertBatch', 'deleteByJid', 'clear']
      ),
      contacts: (sessionId) => getSessionContext(sessionId).register(
        'contacts',
        new WaContactMemoryStore(),
        ['contacts', 'phoneIndex'],
        ['upsert', 'upsertBatch', 'deleteByJid', 'clear']
      ),
      threads: (sessionId) => getSessionContext(sessionId).register(
        'threads',
        new WaThreadMemoryStore(),
        ['threads'],
        ['upsert', 'upsertBatch', 'deleteByJid', 'clear']
      ),
      messages: (sessionId) => getSessionContext(sessionId).register(
        'messages',
        new WaMessageMemoryStore({ maxMessages: 2000 }),
        ['messages'],
        ['upsert', 'upsertBatch', 'deleteById', 'clear']
      )
    },
    caches: {}
  }

  return {
    backend,
    sessionDir: resolvedDir,
    getSessionContext,
    getCredentials(sessionId = 'default') {
      const ctx = getSessionContext(sessionId)
      return ctx.domains.auth?.store?.credentials ?? ctx.initial?.auth?.credentials
        ? (ctx.domains.auth?.store?.credentials ?? decodeValue(ctx.initial.auth.credentials))
        : null
    },
    async flush(sessionId = 'default') {
      await getSessionContext(sessionId).flushNow()
    },
    getLidMappings() {
      return lidMappings
    },
    storeLidMapping(lid, pn) {
      if (!lid || !pn) return
      lidMappings[lid] = pn
      scheduleLidFlush()
    },
    storeLidMappingsBatch(pairs = []) {
      let changed = false
      for (const pair of pairs) {
        if (pair?.lid && pair?.pn && lidMappings[pair.lid] !== pair.pn) {
          lidMappings[pair.lid] = pair.pn
          changed = true
        }
      }
      if (changed) scheduleLidFlush()
    }
  }
}

export function createZapoStore(sessionDir = './sessions') {
  const fileBackend = createZapoFileBackend(sessionDir)
  const store = createStore({
    backends: { file: fileBackend.backend },
    providers: {
      auth: 'file',
      signal: 'file',
      preKey: 'file',
      session: 'file',
      identity: 'file',
      senderKey: 'file',
      appState: 'file',
      privacyToken: 'file',
      messages: 'file',
      threads: 'file',
      contacts: 'file'
    }
  })

  return {
    store,
    ...fileBackend
  }
}
