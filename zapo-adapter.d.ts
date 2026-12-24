import type { EventEmitter } from 'node:events'
import type { Readable } from 'node:stream'
import type { ZapoStore, ZapoFileBackend, ZapoSqliteBackend, ZapoStoreOptions } from './zapo-store.js'
import {
  createZapoStore,
  createZapoFileBackend,
  createZapoSqliteStore,
  createZapoSqliteBackend,
  createSqliteStore,
  openSqliteConnection,
  ensureSqliteMigrations
} from './zapo-store.js'

export {
  WaClient,
  WA_DISCONNECT_REASONS,
  WA_VERSION,
  WA_BROWSERS,
  fetchLatestWaWebVersion,
  WaMediaCrypto,
  unwrapMessage,
  toUserJid,
  splitJid,
  parseJidFull,
  normalizeRecipientJid,
  createNoopLogger,
  ConsoleLogger,
  PinoLogger,
  createPinoLogger,
  createStore,
  defineWaClientPlugin,
  isGroupJid,
  isBroadcastJid,
  isStatusBroadcastJid,
  isUserJid,
  isNewsletterJid,
  isLidJid,
  isBotJid,
  isHostedDeviceJid,
  buildDeviceJid
} from 'zapo-js-core'

export {
  createZapoStore,
  createZapoFileBackend,
  createZapoSqliteStore,
  createZapoSqliteBackend,
  createSqliteStore,
  openSqliteConnection,
  ensureSqliteMigrations
}
export type { ZapoStore, ZapoFileBackend, ZapoSqliteBackend, ZapoStoreOptions }

export const S_WHATSAPP_NET: 's.whatsapp.net'
export const DEFAULT_ORIGIN: 'https://web.whatsapp.com'
export const STORIES_JID: 'status@broadcast'
export const META_AI_JID: '13135550002@c.us'

export const proto: any
export const WAProto: any
export const WAMessageStubType: Record<string, any>
export const MessageType: Record<string, any>
export const Mimetype: Record<string, any>

export const DisconnectReason: {
  connectionClosed: number
  connectionLost: number
  connectionReplaced: number
  timedOut: number
  loggedOut: number
  badSession: number
  restartRequired: number
  multideviceMismatch: number
  forbidden: number
  unavailableService: number
}

export const Browsers: {
  ubuntu(browser: string): [string, string, string]
  macOS(browser: string): [string, string, string]
  windows(browser: string): [string, string, string]
  baileys(browser: string): [string, string, string]
  appropriate(browser: string): [string, string, string]
}

export const BufferJSON: {
  replacer(k: string, value: any): any
  reviver(k: string, value: any): any
}

export function delay(ms: number): Promise<void>
export function generateMessageID(prefix?: string): string
export const generateMessageIDV2: typeof generateMessageID

export function jidDecode(jid?: string): { user: string; server: string; device?: number } | undefined
export function jidEncode(user: string | number | null | undefined, server: string, device?: number, agent?: number): string
export function jidNormalizedUser(jid?: string): string
export function areJidsSameUser(jid1?: string, jid2?: string): boolean

export function isJidGroup(jid?: string | null): boolean
export function isJidBroadcast(jid?: string | null): boolean
export function isJidStatusBroadcast(jid?: string | null): boolean
export function isJidUser(jid?: string | null): boolean
export function isJidNewsletter(jid?: string | null): boolean
export function isLidUser(jid?: string | null): boolean
export function isJidBot(jid?: string | null): boolean
export function isHostedJid(jid?: string | null): boolean

export function getDevice(id?: string): 'ios' | 'web' | 'android' | 'unknown'
export function getContentType(message?: any): string | undefined
export function normalizeMessageContent(message?: any): any
export const extractMessageContent: typeof normalizeMessageContent

export function toBuffer(stream: any): Promise<Buffer>
export function encryptedStream(inputStream: any, mediaType?: string, options?: any): Promise<any>
export function downloadContentFromMessage(mediaMessage: any, mediaType: string, options?: any): Promise<Readable>
export function downloadMediaMessage(message: any, type?: 'buffer' | 'stream', options?: any, ctx?: any): Promise<any>
export function prepareWAMessageMedia(message: any, options?: any): Promise<Record<string, any>>
export function generateWAMessageContent(content: any, options?: any): Promise<Record<string, any>>
export function generateForwardMessageContent(message: any, forceForward?: boolean): any
export function generateWAMessageFromContent(jid: string, message: any, options?: any): any
export function generateWAMessage(jid: string, content: any, options?: any): Promise<any>

export function makeCacheableSignalKeyStore<T>(keys: T): T
export function fetchLatestBaileysVersion(): Promise<{ version: number[]; isLatest: boolean }>
export function initAuthCreds(): Record<string, any>

export interface MultiFileAuthState {
  state: {
    creds: Record<string, any>
    keys: {
      get: (...args: any[]) => Promise<Record<string, any>>
      set: (...args: any[]) => Promise<void>
    }
  }
  saveCreds: () => Promise<void>
  zapoStore: ZapoStore
}

export function useMultiFileAuthState(sessionDir?: string, options?: ZapoStoreOptions): Promise<MultiFileAuthState>
export function useSqliteAuthState(dbPath?: string | ZapoStoreOptions, options?: ZapoStoreOptions): Promise<MultiFileAuthState>

export interface InMemoryStore {
  chats: Map<string, any>
  contacts: Record<string, any>
  messages: Record<string, any[]>
  groupMetadata: Record<string, any>
  presences: Record<string, any>
  bind(ev: EventEmitter): void
  loadMessage(jid: string, id: string): Promise<any>
  writeToFile(filePath: string): void
  readFromFile(filePath: string): void
}

export function makeInMemoryStore(config?: any): InMemoryStore
export function getAggregateVotesInPollMessage(params?: { message?: any; pollUpdates?: any[] }): Array<{ name: string; voters: string[] }>

export interface WASocket {
  zapo: any
  _zapo: any
  ev: EventEmitter
  ws: {
    readonly readyState: number
    on: (...args: any[]) => any
    off: (...args: any[]) => any
    once: (...args: any[]) => any
    removeListener: (...args: any[]) => any
    close: () => void
  }
  authState: MultiFileAuthState['state']
  user?: { id: string; jid: string; lid?: string; name?: string }
  isLid: Record<string, string>
  _pnToLid: Record<string, string>
  signalRepository: any
  requestPairingCode(phoneNumber: string, customPairingCode?: string): Promise<string>
  requestPairingCode(phoneNumber: string, shouldShowPushNotification?: boolean, customCode?: string): Promise<string>
  [key: string]: any
}

export function makeWASocket(connectionOptions?: Record<string, any>): WASocket
export default makeWASocket
