export * from 'zapo-js-core/store'
export {
  createSqliteStore,
  openSqliteConnection,
  ensureSqliteMigrations
} from '@zapo-js/store-sqlite'

export interface ZapoStoreBackend {
  type: 'file' | 'sqlite'
  backend: {
    stores: Record<string, (sessionId: string) => any>
    caches: Record<string, any>
  }
  sessionDir: string
  dbPath: string | null
  getSessionContext(sessionId?: string): any
  init(sessionId?: string): Promise<void>
  getCredentials(sessionId?: string): any | null
  loadCredentials(sessionId?: string): Promise<any | null>
  flush(sessionId?: string): Promise<void>
  close(): Promise<void>
  getDriver?(): string
  getLidMappings(): Record<string, string>
  storeLidMapping(lid: string, pn: string): void
  storeLidMappingsBatch(pairs?: Array<{ lid?: string; pn?: string }>): void
}

export interface ZapoFileBackend extends ZapoStoreBackend {
  type: 'file'
}

export interface ZapoMessageRetentionOptions {
  maxMessages?: number
  maxMessagesPerThread?: number
  maxAgeMs?: number
  pruneEveryWrites?: number
  pruneIntervalMs?: number
  stripQuotedMessage?: boolean
  skipHistorySyncPayload?: boolean
  minSanitizeBytes?: number
  incrementalVacuumPages?: number
  walCheckpointOnPrune?: boolean | 'PASSIVE' | 'FULL' | 'RESTART' | 'TRUNCATE'
  walCheckpointOnClose?: boolean
}

export interface ZapoSqliteBackend extends ZapoStoreBackend {
  type: 'sqlite'
  dbPath: string
  getDriver(): string
  pruneMessages(overrides?: Partial<ZapoMessageRetentionOptions> & { sessionId?: string }): Promise<{ deleted: number; autoVacuum: number; vacuumed: boolean }>
  checkpoint(mode?: 'PASSIVE' | 'FULL' | 'RESTART' | 'TRUNCATE'): Promise<any>
  vacuum(options?: { enableIncrementalAutoVacuum?: boolean }): Promise<{ autoVacuum: number; checkpoint: any }>
}

export interface ZapoStoreOptions {
  backend?: 'auto' | 'sqlite' | 'file'
  sessionId?: string
  path?: string
  connection?: any
  driver?: 'auto' | 'better-sqlite3' | 'bun' | 'node'
  pragmas?: Readonly<Record<string, string | number>>
  autoVacuum?: 'NONE' | 'FULL' | 'INCREMENTAL' | 0 | 1 | 2
  walAutocheckpoint?: number
  walCheckpointOnFlush?: boolean | 'PASSIVE' | 'FULL' | 'RESTART' | 'TRUNCATE'
  messages?: false | 'none' | 'memory' | ZapoMessageRetentionOptions
  tableNames?: Record<string, string>
  batchSizes?: {
    deviceList?: number
    signalPreKey?: number
    signalHasSession?: number
  }
  cacheTtlMs?: {
    retryMs?: number
    groupMetadataMs?: number
    chatMetadataMs?: number
    deviceListMs?: number
    messageSecretMs?: number
  }
  useSqliteCaches?: boolean
  cacheLayer?: false | Record<string, any>
  providers?: Record<string, any>
  cacheProviders?: Record<string, any>
  logger?: any
  slowOperationThresholdMs?: number
}

export interface ZapoStore extends ZapoStoreBackend {
  store: any
}

export function createZapoFileBackend(sessionDir?: string): ZapoFileBackend
export function createZapoSqliteBackend(dbPathOrOptions?: string | ZapoStoreOptions, extraOptions?: ZapoStoreOptions): ZapoSqliteBackend
export function createZapoSqliteStore(dbPathOrOptions?: string | ZapoStoreOptions, options?: ZapoStoreOptions): ZapoStore
export function createZapoStore(sessionDir?: string, options?: ZapoStoreOptions): ZapoStore
