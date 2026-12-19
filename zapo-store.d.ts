export * from 'zapo-js-core/store'

export interface ZapoFileBackend {
  backend: {
    stores: Record<string, (sessionId: string) => any>
    caches: Record<string, any>
  }
  sessionDir: string
  getSessionContext(sessionId: string): any
  getCredentials(sessionId?: string): any | null
  flush(sessionId?: string): Promise<void>
  getLidMappings(): Record<string, string>
  storeLidMapping(lid: string, pn: string): void
  storeLidMappingsBatch(pairs?: Array<{ lid?: string; pn?: string }>): void
}

export interface ZapoStore extends ZapoFileBackend {
  store: any
}

export function createZapoFileBackend(sessionDir?: string): ZapoFileBackend
export function createZapoStore(sessionDir?: string): ZapoStore
