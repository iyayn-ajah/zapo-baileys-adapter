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
import { proto } from 'zapo-js-core'
import {
  createSqliteStore,
  openSqliteConnection,
  ensureSqliteMigrations
} from '@zapo-js/store-sqlite'

export * from 'zapo-js-core/store'
export {
  createSqliteStore,
  openSqliteConnection,
  ensureSqliteMigrations
}

const SQLITE_PERSISTENT_PROVIDERS = Object.freeze({
  auth: 'sqlite',
  signal: 'sqlite',
  preKey: 'sqlite',
  session: 'sqlite',
  identity: 'sqlite',
  senderKey: 'sqlite',
  appState: 'sqlite',
  privacyToken: 'sqlite',
  messages: 'sqlite',
  threads: 'sqlite',
  contacts: 'sqlite'
})

const SQLITE_CACHE_PROVIDERS = Object.freeze({
  retry: 'sqlite',
  groupMetadata: 'sqlite',
  chatMetadata: 'sqlite',
  deviceList: 'sqlite',
  messageSecret: 'sqlite'
})

const DEFAULT_CACHE_LAYER = Object.freeze({
  session: true,
  identity: true,
  senderKey: true,
  privacyToken: true
})

const LID_TABLE_NAME = 'zapo_lid_mappings'
const DEFAULT_SQLITE_FILENAME = 'zapo-store.sqlite'
const SQLITE_EXT_RE = /\.(sqlite3?|db)$/i

const DEFAULT_SQLITE_PRAGMAS = Object.freeze({
  auto_vacuum: 'INCREMENTAL',
  wal_autocheckpoint: 250
})

const DEFAULT_MESSAGE_RETENTION = Object.freeze({
  maxMessages: 2000,
  maxMessagesPerThread: 500,
  maxAgeMs: 7 * 24 * 60 * 60 * 1000,
  pruneEveryWrites: 100,
  pruneIntervalMs: 30 * 60 * 1000,
  stripQuotedMessage: true,
  skipHistorySyncPayload: true,
  minSanitizeBytes: 512,
  incrementalVacuumPages: 250,
  walCheckpointOnPrune: 'PASSIVE',
  walCheckpointOnClose: true
})

const CHECKPOINT_MODES = new Set(['PASSIVE', 'FULL', 'RESTART', 'TRUNCATE'])
const MESSAGE_WRAPPER_KEYS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage',
  'editedMessage',
  'groupMentionedMessage',
  'botInvokeMessage',
  'lottieStickerMessage',
  'associatedChildMessage',
  'eventCoverImage',
  'viewOnceMessageFutureProof'
]

function normalizePositiveInt(val: any, fallback: number): number {
  if (val === undefined || val === null) return fallback
  const n = Number(val)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.floor(n)
}

function resolveMessageRetention(messagesOption: any) {
  if (messagesOption === false || messagesOption === 'none') {
    return { enabled: false, mode: 'none', maxMessages: 0, maxMessagesPerThread: 0, maxAgeMs: 0, pruneEveryWrites: 0, pruneIntervalMs: 0, stripQuotedMessage: false, skipHistorySyncPayload: false, minSanitizeBytes: 0, incrementalVacuumPages: 0, walCheckpointOnPrune: false as any, walCheckpointOnClose: true }
  }
  if (messagesOption === 'memory') {
    return { enabled: false, mode: 'memory', maxMessages: DEFAULT_MESSAGE_RETENTION.maxMessages, maxMessagesPerThread: 0, maxAgeMs: 0, pruneEveryWrites: 0, pruneIntervalMs: 0, stripQuotedMessage: false, skipHistorySyncPayload: false, minSanitizeBytes: 0, incrementalVacuumPages: 0, walCheckpointOnPrune: false as any, walCheckpointOnClose: true }
  }
  const cfg = messagesOption && typeof messagesOption === 'object' ? messagesOption : {}
  return {
    enabled: true,
    mode: 'sqlite',
    maxMessages: cfg.maxMessages === Infinity ? 0 : normalizePositiveInt(cfg.maxMessages, DEFAULT_MESSAGE_RETENTION.maxMessages),
    maxMessagesPerThread: cfg.maxMessagesPerThread === Infinity ? 0 : normalizePositiveInt(cfg.maxMessagesPerThread, DEFAULT_MESSAGE_RETENTION.maxMessagesPerThread),
    maxAgeMs: cfg.maxAgeMs === Infinity ? 0 : normalizePositiveInt(cfg.maxAgeMs, DEFAULT_MESSAGE_RETENTION.maxAgeMs),
    pruneEveryWrites: normalizePositiveInt(cfg.pruneEveryWrites, DEFAULT_MESSAGE_RETENTION.pruneEveryWrites),
    pruneIntervalMs: normalizePositiveInt(cfg.pruneIntervalMs, DEFAULT_MESSAGE_RETENTION.pruneIntervalMs),
    stripQuotedMessage: cfg.stripQuotedMessage ?? DEFAULT_MESSAGE_RETENTION.stripQuotedMessage,
    skipHistorySyncPayload: cfg.skipHistorySyncPayload ?? DEFAULT_MESSAGE_RETENTION.skipHistorySyncPayload,
    minSanitizeBytes: cfg.minSanitizeBytes !== undefined ? normalizePositiveInt(cfg.minSanitizeBytes, 0) : DEFAULT_MESSAGE_RETENTION.minSanitizeBytes,
    incrementalVacuumPages: normalizePositiveInt(cfg.incrementalVacuumPages, DEFAULT_MESSAGE_RETENTION.incrementalVacuumPages),
    walCheckpointOnPrune: cfg.walCheckpointOnPrune ?? DEFAULT_MESSAGE_RETENTION.walCheckpointOnPrune,
    walCheckpointOnClose: cfg.walCheckpointOnClose ?? DEFAULT_MESSAGE_RETENTION.walCheckpointOnClose
  }
}

function resolveMergedPragmas(opts: Record<string, any> = {}): Record<string, string | number> {
  return {
    ...DEFAULT_SQLITE_PRAGMAS,
    ...(opts.autoVacuum !== undefined ? { auto_vacuum: opts.autoVacuum } : {}),
    ...(opts.walAutocheckpoint !== undefined ? { wal_autocheckpoint: opts.walAutocheckpoint } : {}),
    ...(opts.pragmas && typeof opts.pragmas === 'object' ? opts.pragmas : {})
  }
}

function stripQuotedFromMessageObject(msg: any, depth = 0): boolean {
  if (!msg || typeof msg !== 'object' || depth > 5) return false
  let mutated = false
  for (const [key, val] of Object.entries(msg) as Array<[string, any]>) {
    if (!val || typeof val !== 'object' || Array.isArray(val) || ArrayBuffer.isView(val)) continue
    if (key === 'contextInfo') {
      if (val.quotedMessage !== undefined && val.quotedMessage !== null) {
        delete val.quotedMessage
        mutated = true
      }
      continue
    }
    if (val.contextInfo && typeof val.contextInfo === 'object' && val.contextInfo.quotedMessage !== undefined && val.contextInfo.quotedMessage !== null) {
      delete val.contextInfo.quotedMessage
      mutated = true
    }
    if (MESSAGE_WRAPPER_KEYS.includes(key) && val.message && typeof val.message === 'object') {
      if (stripQuotedFromMessageObject(val.message, depth + 1)) mutated = true
    }
  }
  return mutated
}

function sanitizeMessageRecordForStorage(record: any, retention: any): any {
  if (!record || !record.messageBytes) return record
  if (!retention.stripQuotedMessage && !retention.skipHistorySyncPayload) return record
  const rawBytes = record.messageBytes
  const bytes = Buffer.isBuffer(rawBytes)
    ? new Uint8Array(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength)
    : (rawBytes instanceof Uint8Array ? rawBytes : null)
  const minBytes = retention.minSanitizeBytes > 0 ? retention.minSanitizeBytes : 16
  if (!bytes || bytes.length < minBytes) return record
  if (typeof (proto as any)?.Message?.decode !== 'function' || typeof (proto as any)?.Message?.encode !== 'function') return record

  try {
    const decoded: any = (proto as any).Message.decode(bytes)
    if (!decoded || typeof decoded !== 'object') return record
    let mutated = false

    if (retention.skipHistorySyncPayload) {
      const hsn = decoded.protocolMessage?.historySyncNotification
      if (hsn?.initialHistBootstrapInlinePayload && hsn.initialHistBootstrapInlinePayload.length > 0) {
        const nonMetaKeys = Object.keys(decoded).filter(k => k !== 'protocolMessage' && k !== 'messageContextInfo' && decoded[k] != null)
        if (nonMetaKeys.length === 0) {
          return null
        }
        delete hsn.initialHistBootstrapInlinePayload
        mutated = true
      }
    }

    if (retention.stripQuotedMessage) {
      if (stripQuotedFromMessageObject(decoded)) {
        mutated = true
      }
    }

    if (!mutated) return record
    const reencoded = (proto as any).Message.encode(decoded).finish()
    return {
      ...record,
      messageBytes: reencoded instanceof Uint8Array ? reencoded : new Uint8Array(reencoded)
    }
  } catch {
    return record
  }
}

function resolveSafeTableName(name: any, fallback: string): string {
  const candidate = String(name || fallback || '').trim()
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(candidate) ? candidate : fallback
}

function encodeValue(val: any): any {
  if (val === null || val === undefined) return val
  if (typeof val === 'bigint') return { __t: 'bi', v: val.toString() }
  if (val instanceof Date) return { __t: 'date', v: val.toISOString() }
  if (Buffer.isBuffer(val) || val instanceof Uint8Array) {
    return { __t: 'u8', v: Buffer.from(val.buffer, val.byteOffset, val.byteLength).toString('base64') }
  }
  if (val instanceof Map) {
    const entries: any[] = []
    for (const [k, v] of val.entries()) {
      entries.push([encodeValue(k), encodeValue(v)])
    }
    return { __t: 'map', v: entries }
  }
  if (val instanceof Set) {
    const items: any[] = []
    for (const item of val.values()) {
      items.push(encodeValue(item))
    }
    return { __t: 'set', v: items }
  }
  if (Array.isArray(val)) return val.map(encodeValue)
  if (typeof val === 'object') {
    const out: Record<string, any> = {}
    for (const [k, v] of Object.entries(val)) {
      if (typeof v === 'function') continue
      out[k] = encodeValue(v)
    }
    return out
  }
  return val
}

function decodeValue(val: any): any {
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
    const out: Record<string, any> = {}
    for (const [k, v] of Object.entries(val)) out[k] = decodeValue(v)
    return out
  }
  return val
}

function snapshotFields(instance: any, fields: string[]): Record<string, any> {
  const out: Record<string, any> = {}
  for (const field of fields) {
    out[field] = encodeValue(instance[field])
  }
  return out
}

function restoreFields(instance: any, data: any, fields: string[]): void {
  if (!data || typeof data !== 'object') return
  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(data, field)) {
      instance[field] = decodeValue(data[field])
    }
  }
}

function wrapMutatingMethods(instance: any, methods: string[], onMutate: () => void): any {
  for (const method of methods) {
    if (typeof instance[method] !== 'function') continue
    const orig = instance[method].bind(instance)
    instance[method] = async (...args: any[]) => {
      const result = await orig(...args)
      onMutate()
      return result
    }
  }
  return instance
}

function resolveSqlitePaths(dbPathOrOptions: any, extraOptions: Record<string, any> = {}) {
  const opts: Record<string, any> = typeof dbPathOrOptions === 'string'
    ? { ...extraOptions, path: dbPathOrOptions }
    : { ...extraOptions, ...(dbPathOrOptions || {}) }

  const rawPath = opts.path || path.join('./sessions', DEFAULT_SQLITE_FILENAME)
  if (rawPath === ':memory:') {
    return { opts, dbPath: ':memory:', sessionDir: ':memory:' }
  }

  const abs = path.resolve(process.cwd(), rawPath)
  let isDir = false
  try {
    isDir = fs.existsSync(abs) && fs.statSync(abs).isDirectory()
  } catch {
    isDir = false
  }

  const treatAsDir = isDir || !SQLITE_EXT_RE.test(path.basename(abs))
  const dbPath = treatAsDir ? path.join(abs, DEFAULT_SQLITE_FILENAME) : abs
  const sessionDir = path.dirname(dbPath)
  fs.mkdirSync(sessionDir, { recursive: true })
  return { opts, dbPath, sessionDir }
}

/**
 * Zero-native-dependency persistent file backend for zapo-js.
 * Wraps the official zapo-js in-memory stores with lossless Uint8Array/Map/Set
 * JSON persistence stored inside the configured session directory.
 */
export function createZapoFileBackend(sessionDir = './sessions') {
  const resolvedDir = path.resolve(process.cwd(), sessionDir)
  fs.mkdirSync(resolvedDir, { recursive: true })

  const stateBySession = new Map<string, any>()
  const lidMapPath = path.join(resolvedDir, 'lid-mappings.json')
  let lidMappings: Record<string, string> = {}
  try {
    if (fs.existsSync(lidMapPath)) {
      lidMappings = JSON.parse(fs.readFileSync(lidMapPath, 'utf8')) || {}
    }
  } catch {
    lidMappings = {}
  }

  let lidFlushTimer: ReturnType<typeof setTimeout> | null = null
  const flushLidNow = async () => {
    if (lidFlushTimer) {
      clearTimeout(lidFlushTimer)
      lidFlushTimer = null
    }
    try {
      fs.mkdirSync(resolvedDir, { recursive: true })
      const tmp = `${lidMapPath}.tmp`
      await fs.promises.writeFile(tmp, JSON.stringify(lidMappings))
      await fs.promises.rename(tmp, lidMapPath)
    } catch {}
  }

  function scheduleLidFlush() {
    if (lidFlushTimer) return
    lidFlushTimer = setTimeout(() => {
      lidFlushTimer = null
      flushLidNow().catch(() => {})
    }, 800)
    if (typeof lidFlushTimer.unref === 'function') lidFlushTimer.unref()
  }

  function getSessionContext(sessionId: string) {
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

    const ctx: any = {
      filePath,
      initial,
      domains: {} as Record<string, any>,
      flushTimer: null as ReturnType<typeof setTimeout> | null,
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
        const payload: Record<string, any> = {}
        for (const [domain, entry] of Object.entries(ctx.domains) as Array<[string, any]>) {
          payload[domain] = snapshotFields(entry.store, entry.fields)
        }
        const tmp = `${filePath}.tmp`
        await fs.promises.writeFile(tmp, JSON.stringify(payload))
        await fs.promises.rename(tmp, filePath)
      } catch (err: any) {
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
    ctx.register = (domain: string, store: any, fields: string[], mutators: string[]) => {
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
      auth: (sessionId: string) => getSessionContext(sessionId).register(
        'auth',
        new WaAuthMemoryStore(),
        ['credentials'],
        ['save', 'clear']
      ),
      signal: (sessionId: string) => getSessionContext(sessionId).register(
        'signal',
        new WaSignalMemoryStore(),
        ['registrationInfo', 'signedPreKey', 'signedPreKeyRotationTs'],
        ['setRegistrationInfo', 'setSignedPreKey', 'setSignedPreKeyRotationTs', 'clear']
      ),
      preKey: (sessionId: string) => getSessionContext(sessionId).register(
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
      session: (sessionId: string) => getSessionContext(sessionId).register(
        'session',
        new WaSessionMemoryStore(),
        ['signalSessions'],
        ['setSession', 'setSessionsBatch', 'deleteSession', 'clear']
      ),
      identity: (sessionId: string) => getSessionContext(sessionId).register(
        'identity',
        new WaIdentityMemoryStore(),
        ['remoteIdentities'],
        ['setRemoteIdentity', 'setRemoteIdentities', 'clear']
      ),
      senderKey: (sessionId: string) => getSessionContext(sessionId).register(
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
      appState: (sessionId: string) => getSessionContext(sessionId).register(
        'appState',
        new WaAppStateMemoryStore(),
        ['keys', 'collections'],
        ['upsertSyncKeys', 'setCollectionStates', 'clear']
      ),
      privacyToken: (sessionId: string) => getSessionContext(sessionId).register(
        'privacyToken',
        new WaPrivacyTokenMemoryStore(),
        ['records'],
        ['upsert', 'upsertBatch', 'deleteByJid', 'clear']
      ),
      contacts: (sessionId: string) => getSessionContext(sessionId).register(
        'contacts',
        new WaContactMemoryStore(),
        ['contacts', 'phoneIndex'],
        ['upsert', 'upsertBatch', 'deleteByJid', 'clear']
      ),
      threads: (sessionId: string) => getSessionContext(sessionId).register(
        'threads',
        new WaThreadMemoryStore(),
        ['threads'],
        ['upsert', 'upsertBatch', 'deleteByJid', 'clear']
      ),
      messages: (sessionId: string) => getSessionContext(sessionId).register(
        'messages',
        new WaMessageMemoryStore({ maxMessages: 2000 }),
        ['messages'],
        ['upsert', 'upsertBatch', 'deleteById', 'clear']
      )
    },
    caches: {}
  }

  return {
    type: 'file' as const,
    backend,
    sessionDir: resolvedDir,
    dbPath: null as string | null,
    getSessionContext,
    async init() {},
    getCredentials(sessionId = 'default') {
      const ctx = getSessionContext(sessionId)
      return ctx.domains.auth?.store?.credentials ?? ctx.initial?.auth?.credentials
        ? (ctx.domains.auth?.store?.credentials ?? decodeValue(ctx.initial.auth.credentials))
        : null
    },
    async loadCredentials(sessionId = 'default') {
      return this.getCredentials(sessionId)
    },
    async flush(sessionId = 'default') {
      await getSessionContext(sessionId).flushNow()
      await flushLidNow()
    },
    async close() {
      for (const sessionId of stateBySession.keys()) {
        await getSessionContext(sessionId).flushNow().catch(() => {})
      }
      await flushLidNow()
    },
    getLidMappings() {
      return lidMappings
    },
    storeLidMapping(lid: string, pn: string) {
      if (!lid || !pn) return
      lidMappings[lid] = pn
      scheduleLidFlush()
    },
    storeLidMappingsBatch(pairs: Array<{ lid?: string; pn?: string }> = []) {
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

/**
 * Official @zapo-js/store-sqlite backend wrapper with shared connection caching,
 * WAL mode defaults, and an embedded LID mapping table inside the same SQLite DB.
 */
export function createZapoSqliteBackend(dbPathOrOptions: any = './sessions/zapo-store.sqlite', extraOptions: Record<string, any> = {}) {
  const { opts, dbPath, sessionDir } = resolveSqlitePaths(dbPathOrOptions, extraOptions)
  const useExternalConnection = Boolean(opts.connection)
  const mergedPragmas = resolveMergedPragmas(opts)
  const messageRetention = resolveMessageRetention(opts.messages)
  const messagesTableName = resolveSafeTableName(opts.tableNames?.mailbox_messages, 'mailbox_messages')
  const rawConfig: any = {
    ...(useExternalConnection ? { connection: opts.connection } : { path: dbPath }),
    ...(opts.driver ? { driver: opts.driver } : {}),
    pragmas: mergedPragmas,
    ...(opts.tableNames ? { tableNames: opts.tableNames } : {}),
    ...(opts.batchSizes ? { batchSizes: opts.batchSizes } : {}),
    ...(opts.cacheTtlMs ? { cacheTtlMs: opts.cacheTtlMs } : {}),
    ...(opts.logger ? { logger: opts.logger } : {}),
    ...(opts.slowOperationThresholdMs !== undefined ? { slowOperationThresholdMs: opts.slowOperationThresholdMs } : {})
  }

  const rawBackend = createSqliteStore(rawConfig)
  const stateBySession = new Map<string, any>()
  const credsCache = new Map<string, any>()
  const lidMappings: Record<string, string> = {}
  const pendingLidWrites = new Map<string, string>()

  let metaConnPromise: Promise<any> | null = null
  let metaConn: any = null
  let closed = false
  let lidFlushTimer: ReturnType<typeof setTimeout> | null = null
  let lidFlushing = false
  let pruneTimer: ReturnType<typeof setInterval> | null = null
  let pruning = false
  let writesSincePrune = 0

  const openMetaConnection = async (sessionId: string = opts.sessionId || 'default') => {
    if (closed) throw new Error('zapo sqlite store is closed')
    if (useExternalConnection) {
      if (!metaConn) {
        metaConn = opts.connection
        metaConn.exec(`CREATE TABLE IF NOT EXISTS ${LID_TABLE_NAME} (lid TEXT PRIMARY KEY, pn TEXT NOT NULL, updated_at INTEGER NOT NULL)`)
      }
      return metaConn
    }
    if (!metaConnPromise) {
      metaConnPromise = openSqliteConnection({
        sessionId,
        path: dbPath,
        driver: opts.driver,
        pragmas: mergedPragmas,
        tableNames: opts.tableNames,
        slowOperationThresholdMs: opts.slowOperationThresholdMs
      }, opts.logger).then((conn) => {
        const desiredAv = String(mergedPragmas.auto_vacuum ?? '').trim().toUpperCase()
        const avMode = desiredAv === 'INCREMENTAL' || desiredAv === '2'
          ? 'INCREMENTAL'
          : (desiredAv === 'FULL' || desiredAv === '1' ? 'FULL' : null)
        if (avMode) {
          try {
            const currentAv = Number((conn.get('PRAGMA auto_vacuum') as any)?.auto_vacuum ?? 0)
            const expectedAv = avMode === 'INCREMENTAL' ? 2 : 1
            if (currentAv !== expectedAv) {
              const tables = Number((conn.get("SELECT COUNT(*) AS total FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'") as any)?.total ?? 0)
              if (tables === 0) {
                conn.exec(`PRAGMA auto_vacuum = ${avMode}`)
                conn.exec('VACUUM')
              }
            }
          } catch {}
        }
        conn.exec(`CREATE TABLE IF NOT EXISTS ${LID_TABLE_NAME} (lid TEXT PRIMARY KEY, pn TEXT NOT NULL, updated_at INTEGER NOT NULL)`)
        metaConn = conn
        return conn
      }).catch((err) => {
        metaConnPromise = null
        throw err
      })
    }
    return metaConnPromise
  }

  const flushLidNow = async () => {
    if (lidFlushTimer) {
      clearTimeout(lidFlushTimer)
      lidFlushTimer = null
    }
    if (lidFlushing || pendingLidWrites.size === 0 || closed) return
    lidFlushing = true
    const batch = Array.from(pendingLidWrites.entries())
    pendingLidWrites.clear()
    try {
      const db = await openMetaConnection()
      const now = Date.now()
      await db.runInTransaction(() => {
        for (const [lid, pn] of batch) {
          db.run(
            `INSERT INTO ${LID_TABLE_NAME} (lid, pn, updated_at) VALUES (?, ?, ?) ON CONFLICT(lid) DO UPDATE SET pn = excluded.pn, updated_at = excluded.updated_at`,
            [lid, pn, now]
          )
        }
      })
    } catch (err: any) {
      for (const [lid, pn] of batch) {
        if (!pendingLidWrites.has(lid)) pendingLidWrites.set(lid, pn)
      }
      console.warn('[zapo-store] SQLite LID flush failed:', err?.message || err)
    } finally {
      lidFlushing = false
      if (pendingLidWrites.size > 0 && !closed) scheduleLidFlush()
    }
  }

  const scheduleLidFlush = () => {
    if (lidFlushTimer || closed) return
    lidFlushTimer = setTimeout(() => {
      lidFlushTimer = null
      flushLidNow().catch(() => {})
    }, 150)
    if (typeof lidFlushTimer.unref === 'function') lidFlushTimer.unref()
  }

  function getSessionContext(sessionId = 'default') {
    const id = String(sessionId || 'default')
    if (stateBySession.has(id)) return stateBySession.get(id)
    const ctx: any = {
      sessionId: id,
      filePath: dbPath,
      dbPath,
      domains: {} as Record<string, any>,
      scheduleFlush: scheduleLidFlush,
      flushNow: async () => {
        await flushLidNow()
      },
      getAuthCredentials: () => credsCache.get(id) || null
    }
    stateBySession.set(id, ctx)
    return ctx
  }

  const loadCredentials = async (sessionId = 'default') => {
    const id = String(sessionId || 'default')
    const ctx = getSessionContext(id)
    let authStore = ctx.domains.auth?.store
    if (!authStore) {
      authStore = rawBackend.stores.auth(id)
      ctx.domains.auth = { store: authStore }
    }
    const creds = await authStore.load()
    if (creds) credsCache.set(id, creds)
    else credsCache.delete(id)
    return creds || null
  }

  const loadLidMappings = async () => {
    const db = await openMetaConnection()
    const contactsTableName = resolveSafeTableName(opts.tableNames?.mailbox_contacts, 'mailbox_contacts')
    const hasContacts = db.get(
      `SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?`,
      [contactsTableName]
    )
    if (hasContacts) {
      try {
        const contactRows = db.all(
          `SELECT jid, lid, phone_number FROM ${contactsTableName} WHERE (lid IS NOT NULL AND lid != '') OR (phone_number IS NOT NULL AND phone_number != '') ORDER BY last_updated_ms ASC`
        ) as Array<{ jid?: string; lid?: string; phone_number?: string }>
        const normBareLid = (raw: any) => {
          const s = String(raw || '').trim()
          if (!s) return ''
          const [u, srv] = s.split('@')
          const user = u.replace(/:\d+$/, '')
          if (!user) return ''
          return srv === 'lid' ? `${user}@lid` : ''
        }
        const normBarePn = (raw: any) => {
          const s = String(raw || '').trim()
          if (!s) return ''
          if (!s.includes('@')) {
            const digits = s.replace(/\D/g, '')
            return digits ? `${digits}@s.whatsapp.net` : ''
          }
          const [u, srv] = s.split('@')
          const user = u.replace(/:\d+$/, '')
          if (!user) return ''
          return srv === 's.whatsapp.net' ? `${user}@s.whatsapp.net` : ''
        }
        for (const row of contactRows) {
          const lidFromJid = normBareLid(row?.jid)
          const lidFromCol = normBareLid(row?.lid)
          const pnFromCol = normBarePn(row?.phone_number)
          const pnFromJid = normBarePn(row?.jid)
          const cleanLid = lidFromJid || lidFromCol
          const cleanPn = pnFromCol || pnFromJid
          if (cleanLid && cleanPn && !pendingLidWrites.has(cleanLid)) {
            lidMappings[cleanLid] = cleanPn
          }
        }
      } catch {}
    }
    const rows = db.all(`SELECT lid, pn FROM ${LID_TABLE_NAME}`) as Array<{ lid?: string; pn?: string }>
    for (const row of rows) {
      if (row?.lid && row?.pn && !pendingLidWrites.has(row.lid)) {
        lidMappings[row.lid] = String(row.pn)
      }
    }
    return lidMappings
  }

  const runCheckpoint = async (mode = 'TRUNCATE') => {
    if (closed) return null
    const upper = String(mode || 'TRUNCATE').trim().toUpperCase()
    const safeMode = CHECKPOINT_MODES.has(upper) ? upper : 'TRUNCATE'
    const db = await openMetaConnection()
    try {
      return db.get(`PRAGMA wal_checkpoint(${safeMode})`)
    } catch {
      return null
    }
  }

  const pruneMessages = async (overrides: Record<string, any> = {}) => {
    if (closed || pruning) return { deleted: 0, autoVacuum: 0, vacuumed: false }
    const maxMessages = overrides.maxMessages !== undefined
      ? (overrides.maxMessages === Infinity ? 0 : normalizePositiveInt(overrides.maxMessages, 0))
      : messageRetention.maxMessages
    const maxMessagesPerThread = overrides.maxMessagesPerThread !== undefined
      ? (overrides.maxMessagesPerThread === Infinity ? 0 : normalizePositiveInt(overrides.maxMessagesPerThread, 0))
      : messageRetention.maxMessagesPerThread
    const maxAgeMs = overrides.maxAgeMs !== undefined
      ? (overrides.maxAgeMs === Infinity ? 0 : normalizePositiveInt(overrides.maxAgeMs, 0))
      : messageRetention.maxAgeMs
    const incrementalVacuumPages = overrides.incrementalVacuumPages !== undefined
      ? normalizePositiveInt(overrides.incrementalVacuumPages, 0)
      : messageRetention.incrementalVacuumPages
    const walCheckpointOnPrune = overrides.walCheckpointOnPrune !== undefined
      ? overrides.walCheckpointOnPrune
      : messageRetention.walCheckpointOnPrune
    if (!maxMessages && !maxMessagesPerThread && !maxAgeMs) {
      return { deleted: 0, autoVacuum: 0, vacuumed: false }
    }

    pruning = true
    try {
      const db = await openMetaConnection()
      const tableCheck = db.get(
        `SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?`,
        [messagesTableName]
      )
      if (!tableCheck) {
        return { deleted: 0, autoVacuum: 0, vacuumed: false }
      }

      const targetSessionId = overrides.sessionId ? String(overrides.sessionId) : null
      let deleted = 0
      await db.runInTransaction(() => {
        if (maxAgeMs > 0) {
          const cutoff = Date.now() - maxAgeMs
          if (targetSessionId) {
            db.run(
              `DELETE FROM ${messagesTableName} WHERE session_id = ? AND timestamp_ms IS NOT NULL AND timestamp_ms < ?`,
              [targetSessionId, cutoff]
            )
          } else {
            db.run(
              `DELETE FROM ${messagesTableName} WHERE timestamp_ms IS NOT NULL AND timestamp_ms < ?`,
              [cutoff]
            )
          }
          const c = db.get('SELECT changes() AS total')
          deleted += Number(c?.total || 0)
        }

        const sessions: Array<{ session_id?: string }> = (maxMessagesPerThread > 0 || maxMessages > 0)
          ? (targetSessionId
            ? [{ session_id: targetSessionId }]
            : db.all(`SELECT DISTINCT session_id FROM ${messagesTableName}`))
          : []

        if (maxMessagesPerThread > 0) {
          for (const row of sessions) {
            if (!row?.session_id) continue
            const threads: Array<{ thread_jid?: string }> = db.all(
              `SELECT thread_jid, COUNT(*) AS cnt FROM ${messagesTableName} WHERE session_id = ? GROUP BY thread_jid HAVING cnt > ?`,
              [row.session_id, maxMessagesPerThread]
            )
            for (const t of threads) {
              if (!t?.thread_jid) continue
              db.run(
                `DELETE FROM ${messagesTableName} WHERE session_id = ? AND thread_jid = ? AND rowid NOT IN (SELECT rowid FROM ${messagesTableName} WHERE session_id = ? AND thread_jid = ? ORDER BY timestamp_ms DESC, rowid DESC LIMIT ?)`,
                [row.session_id, t.thread_jid, row.session_id, t.thread_jid, maxMessagesPerThread]
              )
              const c = db.get('SELECT changes() AS total')
              deleted += Number(c?.total || 0)
            }
          }
        }

        if (maxMessages > 0) {
          for (const row of sessions) {
            if (!row?.session_id) continue
            db.run(
              `DELETE FROM ${messagesTableName} WHERE session_id = ? AND rowid NOT IN (SELECT rowid FROM ${messagesTableName} WHERE session_id = ? ORDER BY COALESCE(timestamp_ms, 0) DESC, rowid DESC LIMIT ?)`,
              [row.session_id, row.session_id, maxMessages]
            )
            const c = db.get('SELECT changes() AS total')
            deleted += Number(c?.total || 0)
          }
        }
      })

      let autoVacuum = 0
      let vacuumed = false
      try {
        const av = db.get('PRAGMA auto_vacuum')
        autoVacuum = Number(av?.auto_vacuum ?? 0)
        if (deleted > 0 && autoVacuum === 2) {
          if (incrementalVacuumPages > 0) {
            db.exec(`PRAGMA incremental_vacuum(${incrementalVacuumPages})`)
          } else {
            db.exec('PRAGMA incremental_vacuum')
          }
          vacuumed = true
        }
      } catch {}

      if (deleted > 0 && walCheckpointOnPrune) {
        const mode = typeof walCheckpointOnPrune === 'string' ? walCheckpointOnPrune : 'PASSIVE'
        await runCheckpoint(mode)
      }

      return { deleted, autoVacuum, vacuumed }
    } catch (err: any) {
      console.warn('[zapo-store] SQLite message prune failed:', err?.message || err)
      return { deleted: 0, autoVacuum: 0, vacuumed: false }
    } finally {
      pruning = false
    }
  }

  const runVacuum = async ({ enableIncrementalAutoVacuum = true }: { enableIncrementalAutoVacuum?: boolean } = {}) => {
    if (closed) return { autoVacuum: 0, checkpoint: null }
    const db = await openMetaConnection()
    if (enableIncrementalAutoVacuum) {
      try { db.exec('PRAGMA auto_vacuum = INCREMENTAL') } catch {}
    }
    db.exec('VACUUM')
    const checkpoint = await runCheckpoint('TRUNCATE')
    let autoVacuum = 0
    try {
      const av = db.get('PRAGMA auto_vacuum')
      autoVacuum = Number(av?.auto_vacuum ?? 0)
    } catch {}
    return { autoVacuum, checkpoint }
  }

  const hasRetentionRule = () => Boolean(messageRetention.maxMessages || messageRetention.maxMessagesPerThread || messageRetention.maxAgeMs)

  const maybeSchedulePruneAfterWrites = (count: number) => {
    if (!messageRetention.enabled || !messageRetention.pruneEveryWrites || closed) return
    if (!hasRetentionRule()) return
    writesSincePrune += count
    if (writesSincePrune >= messageRetention.pruneEveryWrites) {
      writesSincePrune = 0
      pruneMessages().catch(() => {})
    }
  }

  const startPruneTimer = () => {
    if (pruneTimer || closed) return
    if (!messageRetention.enabled || !messageRetention.pruneIntervalMs) return
    if (!hasRetentionRule()) return
    pruneTimer = setInterval(() => {
      pruneMessages().catch(() => {})
    }, messageRetention.pruneIntervalMs)
    if (typeof pruneTimer.unref === 'function') pruneTimer.unref()
  }

  const stopPruneTimer = () => {
    if (pruneTimer) {
      clearInterval(pruneTimer)
      pruneTimer = null
    }
  }

  const wrappedStores: Record<string, (sessionId: string) => any> = {}
  for (const [domain, factory] of Object.entries(rawBackend.stores) as Array<[string, (sessionId: string) => any]>) {
    wrappedStores[domain] = (sessionId: string) => {
      const id = String(sessionId || 'default')
      const ctx = getSessionContext(id)
      const instance = factory(id)
      if (domain === 'auth') {
        const origSave = instance.save.bind(instance)
        instance.save = async (credentials: any) => {
          const res = await origSave(credentials)
          if (credentials) credsCache.set(id, credentials)
          return res
        }
        const origClear = instance.clear.bind(instance)
        instance.clear = async () => {
          const res = await origClear()
          credsCache.delete(id)
          return res
        }
        const origLoad = instance.load.bind(instance)
        instance.load = async () => {
          const creds = await origLoad()
          if (creds) credsCache.set(id, creds)
          else credsCache.delete(id)
          return creds
        }
      } else if (domain === 'messages' && messageRetention.enabled) {
        const origUpsert = instance.upsert.bind(instance)
        instance.upsert = async (record: any) => {
          const sanitized = sanitizeMessageRecordForStorage(record, messageRetention)
          if (!sanitized) return
          const res = await origUpsert(sanitized)
          maybeSchedulePruneAfterWrites(1)
          return res
        }
        const origUpsertBatch = instance.upsertBatch.bind(instance)
        instance.upsertBatch = async (records: any[]) => {
          if (!Array.isArray(records) || records.length === 0) return
          const sanitizedList: any[] = []
          for (const rec of records) {
            const sanitized = sanitizeMessageRecordForStorage(rec, messageRetention)
            if (sanitized) sanitizedList.push(sanitized)
          }
          if (sanitizedList.length === 0) return
          const res = await origUpsertBatch(sanitizedList)
          maybeSchedulePruneAfterWrites(sanitizedList.length)
          return res
        }
      }
      ctx.domains[domain] = { store: instance }
      return instance
    }
  }

  const backend = {
    stores: wrappedStores,
    caches: rawBackend.caches
  }

  return {
    type: 'sqlite' as const,
    backend,
    sessionDir,
    dbPath,
    getSessionContext,
    async init(sessionId = 'default') {
      await openMetaConnection(sessionId)
      await loadLidMappings()
      await loadCredentials(sessionId)
      if (messageRetention.enabled && hasRetentionRule()) {
        await pruneMessages({ sessionId })
        startPruneTimer()
      }
    },
    getCredentials(sessionId = 'default') {
      return credsCache.get(String(sessionId || 'default')) || null
    },
    loadCredentials,
    pruneMessages,
    checkpoint: runCheckpoint,
    vacuum: runVacuum,
    async flush(sessionId = 'default') {
      await flushLidNow()
      const ctx = getSessionContext(sessionId)
      if (ctx.domains.auth?.store && !credsCache.has(ctx.sessionId)) {
        await loadCredentials(ctx.sessionId).catch(() => {})
      }
      if (opts.walCheckpointOnFlush) {
        const mode = typeof opts.walCheckpointOnFlush === 'string' ? opts.walCheckpointOnFlush : 'PASSIVE'
        await runCheckpoint(mode)
      }
    },
    async close() {
      stopPruneTimer()
      await flushLidNow()
      if (!useExternalConnection && metaConn && messageRetention.walCheckpointOnClose) {
        await runCheckpoint('TRUNCATE')
      }
      closed = true
      if (!useExternalConnection && metaConn) {
        const conn = metaConn
        metaConn = null
        metaConnPromise = null
        try { conn.close() } catch {}
      }
    },
    getDriver() {
      return metaConn?.driver || (opts.driver || 'auto')
    },
    getLidMappings() {
      return lidMappings
    },
    storeLidMapping(lid: string, pn: string) {
      if (!lid || !pn) return
      lidMappings[lid] = pn
      pendingLidWrites.set(lid, pn)
      scheduleLidFlush()
    },
    storeLidMappingsBatch(pairs: Array<{ lid?: string; pn?: string }> = []) {
      let changed = false
      for (const pair of pairs) {
        if (pair?.lid && pair?.pn && lidMappings[pair.lid] !== pair.pn) {
          lidMappings[pair.lid] = pair.pn
          pendingLidWrites.set(pair.lid, pair.pn)
          changed = true
        }
      }
      if (changed) scheduleLidFlush()
    }
  }
}

/**
 * Creates a full persistent zapo-js store backed by @zapo-js/store-sqlite.
 * Keeps L1 in-memory caches enabled for hot Signal domains (`session`,
 * `identity`, `senderKey`, `privacyToken`) while persisting all 11 domains.
 */
export function createZapoSqliteStore(dbPathOrOptions: any = './sessions/zapo-store.sqlite', options: Record<string, any> = {}) {
  const effectiveOpts: Record<string, any> = typeof dbPathOrOptions === 'string'
    ? { ...options, path: dbPathOrOptions }
    : { ...options, ...(dbPathOrOptions || {}) }
  const sqliteBackend = createZapoSqliteBackend(dbPathOrOptions, options)
  const useSqliteCaches = Boolean(effectiveOpts?.useSqliteCaches)
  const baseProviders: Record<string, any> = effectiveOpts?.providers
    ? { ...effectiveOpts.providers }
    : { ...SQLITE_PERSISTENT_PROVIDERS }
  if (!effectiveOpts?.providers?.messages) {
    if (effectiveOpts?.messages === false || effectiveOpts?.messages === 'none') {
      baseProviders.messages = 'none'
    } else if (effectiveOpts?.messages === 'memory') {
      baseProviders.messages = 'memory'
    }
  }
  const messageRetention = resolveMessageRetention(effectiveOpts?.messages)
  const store = createStore({
    backends: { sqlite: sqliteBackend.backend as any },
    providers: baseProviders as any,
    cacheProviders: (effectiveOpts?.cacheProviders || (useSqliteCaches ? SQLITE_CACHE_PROVIDERS : undefined)) as any,
    cacheLayer: effectiveOpts?.cacheLayer === false ? undefined : ((effectiveOpts?.cacheLayer || DEFAULT_CACHE_LAYER) as any),
    memory: effectiveOpts?.messages === 'memory' && messageRetention.maxMessages > 0
      ? { limits: { messages: messageRetention.maxMessages } }
      : undefined,
    logger: effectiveOpts?.logger
  })

  const origClose = sqliteBackend.close
  return {
    store,
    ...sqliteBackend,
    async close() {
      await store.destroy().catch(() => {})
      await origClose()
    }
  }
}

function hasLegacyJsonStore(sessionDir: string): boolean {
  try {
    const resolvedDir = path.resolve(process.cwd(), sessionDir)
    const legacyAuthFile = path.join(resolvedDir, 'zapo-store-default.json')
    const sqliteFile = path.join(resolvedDir, DEFAULT_SQLITE_FILENAME)
    return fs.existsSync(legacyAuthFile) && !fs.existsSync(sqliteFile)
  } catch {
    return false
  }
}

/**
 * Creates a persistent zapo-js store.
 * Defaults to `@zapo-js/store-sqlite` (`<sessionDir>/zapo-store.sqlite`) unless
 * `options.backend === 'file'` or a legacy `zapo-store-default.json` session
 * already exists without a SQLite database (to preserve existing logins).
 */
export function createZapoStore(sessionDir = './sessions', options: Record<string, any> = {}) {
  const mode = options?.backend || 'auto'
  const shouldUseFile = mode === 'file' || (mode === 'auto' && hasLegacyJsonStore(sessionDir))

  if (!shouldUseFile) {
    return createZapoSqliteStore(sessionDir, options)
  }

  const fileBackend = createZapoFileBackend(sessionDir)
  const fileProviders: Record<string, any> = {
    auth: 'file',
    signal: 'file',
    preKey: 'file',
    session: 'file',
    identity: 'file',
    senderKey: 'file',
    appState: 'file',
    privacyToken: 'file',
    messages: options?.messages === false || options?.messages === 'none'
      ? 'none'
      : (options?.messages === 'memory' ? 'memory' : 'file'),
    threads: 'file',
    contacts: 'file',
    ...(options?.providers || {})
  }
  const store = createStore({
    backends: { file: fileBackend.backend as any },
    providers: fileProviders as any
  })

  const origClose = fileBackend.close
  return {
    store,
    ...fileBackend,
    async close() {
      await origClose()
      await store.destroy().catch(() => {})
    }
  }
}
