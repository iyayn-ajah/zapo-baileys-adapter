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

import {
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
  buildDeviceJid,
  registerMexArgoWireType,
  listMexArgoWireTypeNames
} from 'zapo-js-core'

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
  buildDeviceJid,
  registerMexArgoWireType,
  listMexArgoWireTypeNames
}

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
export const FETCH_NEWSLETTER_ARGO_WIRE: any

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
  newsletter?: any
  newsletterMetadata(type: 'jid' | 'invite' | string, key?: string, role?: string): Promise<any>
  newsletterCreate(name: string, description?: string, picture?: any): Promise<any>
  newsletterUpdateName(jid: string, name: string): Promise<any>
  newsletterUpdateDescription(jid: string, description: string): Promise<any>
  newsletterUpdatePicture(jid: string, content: any): Promise<any>
  newsletterRemovePicture(jid: string): Promise<any>
  newsletterReactionMode(jid: string, mode: string): Promise<any>
  newsletterReactMessage(jid: string, serverId: number | string, reaction?: string | null): Promise<any>
  newsletterFollow(jid: string): Promise<any>
  newsletterUnfollow(jid: string): Promise<any>
  newsletterMute(jid: string, type?: 'admin' | 'follower'): Promise<any>
  newsletterUnmute(jid: string, type?: 'admin' | 'follower'): Promise<any>
  newsletterAction(jid: string, action: 'follow' | 'unfollow' | 'mute' | 'unmute'): Promise<any>
  newsletterDelete(jid: string): Promise<any>
  newsletterSubscribers(jid: string): Promise<{ subscribers: number }>
  newsletterAdminCount(jid: string): Promise<any>
  newsletterChangeOwner(jid: string, userJid: string): Promise<any>
  newsletterDemote(jid: string, userJid: string): Promise<any>
  newsletterSubscribed(): Promise<any[]>
  newsletterFetchAllParticipating(): Promise<Record<string, any>>
  newsletterSubscribeUpdates(jid: string): Promise<{ durationSeconds: number }>
  subscribeNewsletterUpdates(jid: string): Promise<{ durationSeconds: number }>
  newsletterFetchMessages(typeOrJid: string, keyOrCount?: any, countOrSince?: any, after?: any): Promise<any>
  newsletterFetchUpdates(jid: string, count?: number, options?: any): Promise<any>
  newsletterSearch(searchText: string, options?: any): Promise<any>
  newsletterUploadMedia(input: { type: string; media: any; mimetype?: string }): Promise<any>
  newsletterVotePoll(jid: string, serverId: number | string, votes: any, contentType?: any): Promise<any>
  newsletterSendViewReceipt(jid: string, serverIds: number | string | Array<number | string>): Promise<any>
  business?: any
  getBusinessProfile(jid: string | string[]): Promise<any>
  getBussinessProfile(jid: string | string[]): Promise<any>
  downloadMediaMessage(message: any, type?: 'buffer' | 'stream', options?: any): Promise<any>
  [key: string]: any
}

export function makeWASocket(connectionOptions?: Record<string, any>): WASocket
export namespace makeWASocket {
  export {
    makeWASocket,
    S_WHATSAPP_NET,
    DEFAULT_ORIGIN,
    STORIES_JID,
    META_AI_JID,
    FETCH_NEWSLETTER_ARGO_WIRE,
    proto,
    WAProto,
    WAMessageStubType,
    MessageType,
    Mimetype,
    DisconnectReason,
    Browsers,
    BufferJSON,
    delay,
    generateMessageID,
    generateMessageIDV2,
    jidDecode,
    jidEncode,
    jidNormalizedUser,
    areJidsSameUser,
    isJidGroup,
    isJidBroadcast,
    isJidStatusBroadcast,
    isJidUser,
    isJidNewsletter,
    isLidUser,
    isJidBot,
    isHostedJid,
    getDevice,
    getContentType,
    normalizeMessageContent,
    extractMessageContent,
    toBuffer,
    encryptedStream,
    downloadContentFromMessage,
    downloadMediaMessage,
    prepareWAMessageMedia,
    generateWAMessageContent,
    generateForwardMessageContent,
    generateWAMessageFromContent,
    generateWAMessage,
    makeCacheableSignalKeyStore,
    fetchLatestBaileysVersion,
    initAuthCreds,
    useMultiFileAuthState,
    useSqliteAuthState,
    makeInMemoryStore,
    getAggregateVotesInPollMessage,
    createZapoStore,
    createZapoFileBackend,
    createZapoSqliteStore,
    createZapoSqliteBackend,
    createSqliteStore,
    openSqliteConnection,
    ensureSqliteMigrations
  }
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
    buildDeviceJid,
    registerMexArgoWireType,
    listMexArgoWireTypeNames
  }
}
export default makeWASocket
