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
  const rawConfig: any = {
    ...(useExternalConnection ? { connection: opts.connection } : { path: dbPath }),
    ...(opts.driver ? { driver: opts.driver } : {}),
    ...(opts.pragmas ? { pragmas: opts.pragmas } : {}),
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
        pragmas: opts.pragmas,
        tableNames: opts.tableNames,
        slowOperationThresholdMs: opts.slowOperationThresholdMs
      }, opts.logger).then((conn) => {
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
    const rows = db.all(`SELECT lid, pn FROM ${LID_TABLE_NAME}`) as Array<{ lid?: string; pn?: string }>
    for (const row of rows) {
      if (row?.lid && row?.pn && !pendingLidWrites.has(row.lid)) {
        lidMappings[row.lid] = String(row.pn)
      }
    }
    return lidMappings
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
    },
    getCredentials(sessionId = 'default') {
      return credsCache.get(String(sessionId || 'default')) || null
    },
    loadCredentials,
    async flush(sessionId = 'default') {
      await flushLidNow()
      const ctx = getSessionContext(sessionId)
      if (ctx.domains.auth?.store && !credsCache.has(ctx.sessionId)) {
        await loadCredentials(ctx.sessionId).catch(() => {})
      }
    },
    async close() {
      await flushLidNow()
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
  const sqliteBackend = createZapoSqliteBackend(dbPathOrOptions, options)
  const useSqliteCaches = Boolean(options?.useSqliteCaches)
  const store = createStore({
    backends: { sqlite: sqliteBackend.backend as any },
    providers: (options?.providers || SQLITE_PERSISTENT_PROVIDERS) as any,
    cacheProviders: (options?.cacheProviders || (useSqliteCaches ? SQLITE_CACHE_PROVIDERS : undefined)) as any,
    cacheLayer: options?.cacheLayer === false ? undefined : ((options?.cacheLayer || DEFAULT_CACHE_LAYER) as any),
    logger: options?.logger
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
  const store = createStore({
    backends: { file: fileBackend.backend as any },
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
