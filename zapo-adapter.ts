import { EventEmitter } from 'node:events'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import {
  WaClient,
  proto as rawProto,
  WA_DISCONNECT_REASONS,
  WA_VERSION,
  fetchLatestWaWebVersion,
  downloadMediaMessage as zapoDownloadMediaMessage,
  WaMediaCrypto,
  getContentType as zapoGetContentType,
  unwrapMessage,
  delay as zapoDelay,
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
  WA_BROWSERS,
  registerMexArgoWireType,
  listMexArgoWireTypeNames
} from 'zapo-js-core'
import {
  createZapoStore,
  createZapoFileBackend,
  createZapoSqliteStore,
  createZapoSqliteBackend,
  createSqliteStore,
  openSqliteConnection,
  ensureSqliteMigrations
} from './zapo-store.ts'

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
  listMexArgoWireTypeNames,
  createZapoStore,
  createZapoFileBackend,
  createZapoSqliteStore,
  createZapoSqliteBackend,
  createSqliteStore,
  openSqliteConnection,
  ensureSqliteMigrations
}

export const S_WHATSAPP_NET = 's.whatsapp.net'
export const DEFAULT_ORIGIN = 'https://web.whatsapp.com'
export const STORIES_JID = 'status@broadcast'
export const META_AI_JID = '13135550002@c.us'

export const Browsers = {
  ubuntu: (browser: string): [string, string, string] => ['Ubuntu', browser, '22.04.4'],
  macOS: (browser: string): [string, string, string] => ['Mac OS', browser, '14.4.1'],
  windows: (browser: string): [string, string, string] => ['Windows', browser, '10.0.22631'],
  baileys: (browser: string): [string, string, string] => ['Baileys', browser, '6.5.0'],
  appropriate: (browser: string): [string, string, string] => [process.platform === 'darwin' ? 'Mac OS' : process.platform === 'win32' ? 'Windows' : 'Ubuntu', browser, '1.0.0']
}

export const isJidGroup = (jid?: string | null) => Boolean(jid && isGroupJid(String(jid)))
export const isJidBroadcast = (jid?: string | null) => Boolean(jid && isBroadcastJid(String(jid)))
export const isJidStatusBroadcast = (jid?: string | null) => Boolean(jid && isStatusBroadcastJid(String(jid)))
export const isJidUser = (jid?: string | null) => Boolean(jid && isUserJid(String(jid)))
export const isJidNewsletter = (jid?: string | null) => Boolean(jid && isNewsletterJid(String(jid)))
export const isLidUser = (jid?: string | null) => Boolean(jid && isLidJid(String(jid)))
export const isJidBot = (jid?: string | null) => Boolean(jid && isBotJid(String(jid)))
export const isHostedJid = (jid?: string | null) => Boolean(jid && isHostedDeviceJid(String(jid)))

export function jidEncode(user: string | number | null | undefined, server: string, device?: number, agent?: number) {
  return `${user || ''}${agent ? `_${agent}` : ''}${device ? `:${device}` : ''}@${server}`
}

export const BufferJSON = {
  replacer: (_k: string, value: any) => {
    if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
      return { type: 'Buffer', data: Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('base64') }
    }
    if (value && typeof value === 'object' && value.type === 'Buffer' && value.data !== undefined) {
      const buf = typeof value.data === 'string'
        ? Buffer.from(value.data, 'base64')
        : Buffer.from(value.data)
      return { type: 'Buffer', data: buf.toString('base64') }
    }
    return value
  },
  reviver: (_k: string, value: any) => {
    if (typeof value === 'object' && value !== null && value.type === 'Buffer' && value.data !== undefined) {
      return typeof value.data === 'string'
        ? Buffer.from(value.data, 'base64')
        : Buffer.from(value.data)
    }
    return value
  }
}

export function initAuthCreds() {
  return {
    noiseKey: { private: crypto.randomBytes(32), public: crypto.randomBytes(32) },
    pairingEphemeralKeyPair: { private: crypto.randomBytes(32), public: crypto.randomBytes(32) },
    signedIdentityKey: { private: crypto.randomBytes(32), public: crypto.randomBytes(32) },
    signedPreKey: {
      keyPair: { private: crypto.randomBytes(32), public: crypto.randomBytes(32) },
      signature: crypto.randomBytes(64),
      keyId: 1
    },
    registrationId: crypto.randomInt(1, 16380),
    advSecretKey: crypto.randomBytes(32).toString('base64'),
    processedHistoryMessages: [],
    nextPreKeyId: 1,
    firstUnuploadedPreKeyId: 1,
    accountSyncCounter: 0,
    accountSettings: { unarchiveChats: false },
    registered: false,
    pairingCode: undefined,
    me: undefined
  }
}

export function makeInMemoryStore(_config: any = {}) {
  const chats = new Map<string, any>()
  const contacts: Record<string, any> = {}
  const messages: Record<string, any[]> = {}
  const groupMetadata: Record<string, any> = {}
  const presences: Record<string, any> = {}

  const ensureChatMessages = (jid: string) => {
    if (!messages[jid]) messages[jid] = []
    return messages[jid]
  }

  return {
    chats,
    contacts,
    messages,
    groupMetadata,
    presences,
    bind(ev: any) {
      if (!ev || typeof ev.on !== 'function') return
      ev.on('messages.upsert', ({ messages: list }: any) => {
        for (const msg of list || []) {
          const jid = msg?.key?.remoteJid
          if (!jid) continue
          const arr = ensureChatMessages(jid)
          const idx = msg.key?.id ? arr.findIndex(m => m?.key?.id === msg.key.id) : -1
          if (idx >= 0) arr[idx] = msg
          else arr.push(msg)
        }
      })
      ev.on('contacts.upsert', (list: any[]) => {
        for (const c of list || []) {
          if (c?.id) contacts[c.id] = { ...(contacts[c.id] || {}), ...c }
        }
      })
      ev.on('groups.update', (list: any[]) => {
        for (const g of list || []) {
          if (g?.id) groupMetadata[g.id] = { ...(groupMetadata[g.id] || {}), ...g }
        }
      })
      ev.on('presence.update', ({ id, presences: p }: any) => {
        if (id && p) presences[id] = { ...(presences[id] || {}), ...p }
      })
    },
    async loadMessage(jid: string, id: string) {
      const arr = messages[jid] || []
      return arr.find(m => m?.key?.id === id)
    },
    writeToFile(filePath: string) {
      const data = {
        chats: Array.from(chats.entries()),
        contacts,
        messages,
        groupMetadata
      }
      fs.writeFileSync(filePath, JSON.stringify(data, BufferJSON.replacer))
    },
    readFromFile(filePath: string) {
      if (!fs.existsSync(filePath)) return
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'), BufferJSON.reviver)
      if (Array.isArray(raw?.chats)) {
        chats.clear()
        for (const [k, v] of raw.chats) chats.set(k, v)
      }
      if (raw?.contacts) Object.assign(contacts, raw.contacts)
      if (raw?.messages) Object.assign(messages, raw.messages)
      if (raw?.groupMetadata) Object.assign(groupMetadata, raw.groupMetadata)
    }
  }
}

export function getAggregateVotesInPollMessage({ message, pollUpdates }: any = {}) {
  const options =
    message?.pollCreationMessage?.options ||
    message?.pollCreationMessageV2?.options ||
    message?.pollCreationMessageV3?.options ||
    []
  const result = options.map((opt: any) => ({
    name: opt.optionName || '',
    voters: [] as string[]
  }))
  if (Array.isArray(pollUpdates)) {
    for (const upd of pollUpdates) {
      const voter = upd?.pollUpdateMessageKey?.participant || upd?.pollUpdateMessageKey?.remoteJid || ''
      const selected = upd?.vote?.selectedOptions || []
      for (const optName of selected) {
        const hit = result.find((r: any) => r.name === optName)
        if (hit && voter && !hit.voters.includes(voter)) hit.voters.push(voter)
      }
    }
  }
  return result
}

// Augment zapo-js proto with fromObject/create helpers returning real instances
// so prototype getters attached by legacy Baileys bots (e.g. serialize()) work.
function ensureFromObject(target: any) {
  if (!target || (typeof target !== 'object' && typeof target !== 'function')) return
  if (typeof target.fromObject !== 'function') {
    target.fromObject = (obj: any) => {
      if (typeof target === 'function') {
        if (!obj || typeof obj !== 'object') return new target()
        if (obj instanceof target) return obj
        try {
          const inst = new target(obj)
          for (const key of Object.keys(obj)) {
            if (!Object.prototype.hasOwnProperty.call(inst, key) && obj[key] !== undefined) {
              inst[key] = obj[key]
            }
          }
          return inst
        } catch {
          return Object.assign(Object.create(target.prototype), obj)
        }
      }
      return obj && typeof obj === 'object' ? { ...obj } : {}
    }
  }
  if (typeof target.create !== 'function') {
    target.create = (props: any) => target.fromObject(props)
  }
}

export const proto = rawProto
if (proto) {
  ensureFromObject(proto.WebMessageInfo)
  ensureFromObject(proto.MessageKey)
  ensureFromObject(proto.Message)
  ensureFromObject(proto.Message?.StickerMessage)
  ensureFromObject(proto.Message?.AudioMessage)
  ensureFromObject(proto.Message?.FutureProofMessage)
  ensureFromObject(proto.Message?.ImageMessage)
  ensureFromObject(proto.Message?.VideoMessage)
  ensureFromObject(proto.Message?.DocumentMessage)
  ensureFromObject(proto.Message?.ExtendedTextMessage)
  ensureFromObject(proto.Message?.InteractiveMessage)
  ensureFromObject(proto.Message?.ButtonsMessage)
  ensureFromObject(proto.Message?.ListMessage)
}
export const WAProto = proto

export const WAMessageStubType = proto?.WebMessageInfo?.StubType || {}

export const DisconnectReason = {
  connectionClosed: 428,
  connectionLost: 408,
  connectionReplaced: 440,
  timedOut: 408,
  loggedOut: 401,
  badSession: 500,
  restartRequired: 515,
  multideviceMismatch: 411,
  forbidden: 403,
  unavailableService: 503
}

export const MessageType = {}
export const Mimetype = {}

export const delay = zapoDelay

export function generateMessageID(prefix = '3EB0') {
  return prefix + crypto.randomBytes(8).toString('hex').toUpperCase()
}
export const generateMessageIDV2 = generateMessageID

export function jidDecode(jid) {
  if (!jid || typeof jid !== 'string' || !jid.includes('@')) return undefined
  try {
    const parsed = parseJidFull(jid)
    return {
      user: parsed.address.user,
      server: parsed.address.server,
      device: parsed.address.device || undefined
    }
  } catch {
    const [left, server] = jid.split('@')
    if (!left || !server) return undefined
    const [user, dev] = left.split(':')
    return {
      user,
      server,
      device: dev ? Number(dev) : undefined
    }
  }
}

export function jidNormalizedUser(jid) {
  if (!jid || typeof jid !== 'string') return ''
  try {
    return toUserJid(jid)
  } catch {
    return jid.replace(/:\d+@/, '@')
  }
}

export function areJidsSameUser(jid1, jid2) {
  if (!jid1 || !jid2) return false
  try {
    const a = splitJid(jidNormalizedUser(String(jid1)))
    const b = splitJid(jidNormalizedUser(String(jid2)))
    return a.user === b.user
  } catch {
    return jidNormalizedUser(String(jid1)).split('@')[0] === jidNormalizedUser(String(jid2)).split('@')[0]
  }
}

export function getDevice(id) {
  if (!id || typeof id !== 'string') return 'unknown'
  if (/^3A.{18}$/.test(id)) return 'ios'
  if (/^3EB0.{14,}$/.test(id)) return 'web'
  if (/^[0-9A-F]{32}$/.test(id)) return 'android'
  if (id.startsWith('3EB0')) return 'web'
  return 'android'
}

const IGNORED_META_KEYS = new Set([
  'messageContextInfo',
  'senderKeyDistributionMessage',
  'fastRatchetKeySenderKeyDistributionMessage',
  '$$unknownFieldCount'
])

const INTERNAL_SYNC_PROTOCOL_TYPES = new Set([
  4,  // EPHEMERAL_SYNC_RESPONSE
  5,  // HISTORY_SYNC_NOTIFICATION
  6,  // APP_STATE_SYNC_KEY_SHARE
  7,  // APP_STATE_SYNC_KEY_REQUEST
  8,  // MSG_FANOUT_BACKFILL_REQUEST
  9,  // INITIAL_SECURITY_NOTIFICATION_SETTING_SYNC
  10, // APP_STATE_FATAL_EXCEPTION_NOTIFICATION
  16, // PEER_DATA_OPERATION_REQUEST_MESSAGE
  17, // PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE
  20, // MEDIA_NOTIFY_MESSAGE
  21, // CLOUD_API_THREAD_CONTROL_NOTIFICATION
  22, // LID_MIGRATION_MAPPING_SYNC
  37, // COEX_STATE_SYNC
  40, // SHARED_DEVICE_CONTACT_HASH_KEY_SHARE
  41, // SHARED_DEVICE_CONTACT_HASH_KEY_REQUEST
  42, // GROUP_ROOT_KEY_REQUEST
  44  // GROUP_ROOT_KEY_SHARE
])

const VIEW_ONCE_KEYS = new Set([
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension'
])

const MESSAGE_ENVELOPE_KEYS = new Set([
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage',
  'deviceSentMessage',
  'editedMessage',
  'associatedChildMessage',
  'botForwardedMessage',
  'groupStatusMessage',
  'groupStatusMessageV2',
  'groupMentionedMessage',
  'botInvokeMessage',
  'lottieStickerMessage',
  'audioStickerMessage'
])

function toPlainMessageObject(raw: any): Record<string, any> | null {
  if (!raw || typeof raw !== 'object') return null
  const contentEntries: Array<[string, any]> = []
  const metaEntries: Array<[string, any]> = []
  for (const key of Object.keys(raw)) {
    if (key === '$$unknownFieldCount') continue
    let val = raw[key]
    if (val === null || val === undefined) continue
    if (MESSAGE_ENVELOPE_KEYS.has(key) && val && typeof val === 'object' && val.message && typeof val.message === 'object') {
      const innerPlain = toPlainMessageObject(val.message)
      if (innerPlain) val = { ...val, message: innerPlain }
    }
    if (IGNORED_META_KEYS.has(key)) {
      metaEntries.push([key, val])
    } else {
      contentEntries.push([key, val])
    }
  }
  const out: Record<string, any> = {}
  for (const [k, v] of contentEntries) out[k] = v
  for (const [k, v] of metaEntries) out[k] = v
  return out
}

function normalizeIncomingButtonResponse(msgObj: Record<string, any> | null): Record<string, any> | null {
  if (!msgObj || typeof msgObj !== 'object') return msgObj
  const next: Record<string, any> = {}
  let changed = false

  const ir = msgObj.interactiveResponseMessage
  const hasLegacyResp = Boolean(
    msgObj.buttonsResponseMessage ||
    msgObj.listResponseMessage ||
    msgObj.templateButtonReplyMessage
  )

  if (ir && typeof ir === 'object' && !hasLegacyResp) {
    const nfr = ir.nativeFlowResponseMessage
    const rawParams = nfr?.paramsJson
    let parsedParams: any = null
    if (typeof rawParams === 'string' && rawParams.trim()) {
      try {
        parsedParams = JSON.parse(rawParams)
      } catch {}
    } else if (rawParams && typeof rawParams === 'object') {
      parsedParams = rawParams
    }

    const selectedId =
      parsedParams?.id ??
      parsedParams?.rowId ??
      parsedParams?.selectedRowId ??
      parsedParams?.selectedId ??
      parsedParams?.selectedButtonId
    const displayText =
      ir.body?.text ??
      parsedParams?.title ??
      parsedParams?.display_text ??
      parsedParams?.displayText ??
      ''

    if (selectedId !== undefined && selectedId !== null && String(selectedId) !== '') {
      const idStr = String(selectedId)
      const textStr = String(displayText || idStr)
      const ctxInfo = ir.contextInfo && typeof ir.contextInfo === 'object' ? ir.contextInfo : undefined
      if (nfr?.name === 'single_select') {
        next.listResponseMessage = {
          title: textStr,
          listType: 1,
          singleSelectReply: { selectedRowId: idStr },
          ...(parsedParams?.description ? { description: String(parsedParams.description) } : {}),
          ...(ctxInfo ? { contextInfo: ctxInfo } : {})
        }
      } else {
        next.buttonsResponseMessage = {
          selectedButtonId: idStr,
          selectedDisplayText: textStr,
          type: 1,
          ...(ctxInfo ? { contextInfo: ctxInfo } : {})
        }
      }
      changed = true
    }
  }

  for (const key of Object.keys(msgObj)) {
    let val = msgObj[key]
    if (MESSAGE_ENVELOPE_KEYS.has(key) && val && typeof val === 'object' && val.message && typeof val.message === 'object') {
      const normalizedInner = normalizeIncomingButtonResponse(val.message)
      if (normalizedInner !== val.message) {
        val = { ...val, message: normalizedInner }
        changed = true
      }
    }
    next[key] = val
  }

  return changed ? next : msgObj
}

function shouldForwardIncomingMessage(msgObj: Record<string, any> | null): boolean {
  if (!msgObj || typeof msgObj !== 'object') return false
  const contentKeys = Object.keys(msgObj).filter(k => !IGNORED_META_KEYS.has(k))
  if (contentKeys.length === 0) return false
  if (contentKeys.length === 1 && contentKeys[0] === 'protocolMessage') {
    const pType = msgObj.protocolMessage?.type
    if (typeof pType === 'number' && INTERNAL_SYNC_PROTOCOL_TYPES.has(pType)) {
      return false
    }
  }
  return true
}

export function getContentType(message: any) {
  if (!message || typeof message !== 'object') return undefined
  return zapoGetContentType(message) || Object.keys(message).find(k => !IGNORED_META_KEYS.has(k) && message[k] !== null && message[k] !== undefined)
}

export function normalizeMessageContent(message: any) {
  if (!message || typeof message !== 'object') return undefined
  let cur: any = message.__zapoRaw || message.__rvoRaw || message
  for (let depth = 0; cur && typeof cur === 'object' && depth < 12; depth++) {
    const envKey = Object.keys(cur).find(
      (k) => MESSAGE_ENVELOPE_KEYS.has(k) && cur[k] && typeof cur[k] === 'object' && cur[k].message && typeof cur[k].message === 'object'
    )
    if (envKey) {
      cur = cur[envKey].message
      continue
    }
    break
  }
  try {
    return unwrapMessage(cur) || cur
  } catch {
    return cur
  }
}

export const extractMessageContent = normalizeMessageContent

export async function toBuffer(stream: any): Promise<Buffer> {
  if (!stream) return Buffer.alloc(0)
  if (Buffer.isBuffer(stream)) return stream
  if (stream instanceof Uint8Array) return Buffer.from(stream.buffer, stream.byteOffset, stream.byteLength)
  if (ArrayBuffer.isView(stream)) return Buffer.from(stream.buffer, stream.byteOffset, stream.byteLength)
  if (stream instanceof ArrayBuffer || (typeof SharedArrayBuffer !== 'undefined' && stream instanceof SharedArrayBuffer)) {
    return Buffer.from(stream)
  }
  if (typeof stream.getReader === 'function') {
    const reader = stream.getReader()
    const chunks: Buffer[] = []
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (value !== undefined && value !== null) {
          chunks.push(Buffer.isBuffer(value) ? value : Buffer.from(value))
        }
      }
    } finally {
      reader.releaseLock?.()
    }
    return Buffer.concat(chunks)
  }
  if (typeof stream[Symbol.asyncIterator] === 'function') {
    const chunks: Buffer[] = []
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    return Buffer.concat(chunks)
  }
  if (typeof stream.on === 'function' && typeof stream.pipe === 'function') {
    return await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = []
      stream.on('data', (chunk: any) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))
      stream.once('end', () => resolve(Buffer.concat(chunks)))
      stream.once('error', reject)
    })
  }
  if (typeof stream.arrayBuffer === 'function') {
    return Buffer.from(await stream.arrayBuffer())
  }
  throw new Error(`Unsupported stream type in toBuffer: ${Object.prototype.toString.call(stream)}`)
}

const _encryptedTempMeta = new Map<string, any>()
const MAX_ENCRYPTED_TEMP_META = 256

function rememberEncryptedTempFile(encFilePath: string, meta: any) {
  if (!encFilePath) return
  if (_encryptedTempMeta.size >= MAX_ENCRYPTED_TEMP_META) {
    const oldestKey = _encryptedTempMeta.keys().next().value
    if (oldestKey !== undefined) _encryptedTempMeta.delete(oldestKey)
  }
  _encryptedTempMeta.set(path.resolve(encFilePath), meta)
}

export async function encryptedStream(inputStream: any, mediaType: any = 'sticker', options: any = {}) {
  const resolved = await resolveMediaInput(inputStream)
  if (resolved === null || resolved === undefined) {
    throw new Error('encryptedStream received empty media source (null/undefined)')
  }
  const mediaKey = options.mediaKey ? ensureUint8(options.mediaKey) : await WaMediaCrypto.generateMediaKey()
  const { macKey } = WaMediaCrypto.deriveKeys(mediaType, mediaKey)
  const saveOriginal = Boolean(options.saveOriginalFileIfRequired)

  let plaintextBuf: Buffer | null = null
  let originalFilePath: string | undefined
  let readable: Readable

  if (Buffer.isBuffer(resolved) || resolved instanceof Uint8Array || ArrayBuffer.isView(resolved)) {
    plaintextBuf = Buffer.isBuffer(resolved)
      ? resolved
      : Buffer.from(resolved.buffer, resolved.byteOffset, resolved.byteLength)
    if (saveOriginal) {
      originalFilePath = path.join(os.tmpdir(), `zapo-orig-${crypto.randomBytes(8).toString('hex')}.bin`)
      await fs.promises.writeFile(originalFilePath, plaintextBuf)
    }
    readable = Readable.from([plaintextBuf])
  } else if (isPipeableReadable(resolved)) {
    if (saveOriginal) {
      plaintextBuf = await toBuffer(resolved)
      originalFilePath = path.join(os.tmpdir(), `zapo-orig-${crypto.randomBytes(8).toString('hex')}.bin`)
      await fs.promises.writeFile(originalFilePath, plaintextBuf)
      readable = Readable.from([plaintextBuf])
    } else {
      readable = resolved instanceof Readable ? resolved : Readable.from(resolved)
    }
  } else {
    plaintextBuf = await toBuffer(resolved)
    if (saveOriginal) {
      originalFilePath = path.join(os.tmpdir(), `zapo-orig-${crypto.randomBytes(8).toString('hex')}.bin`)
      await fs.promises.writeFile(originalFilePath, plaintextBuf)
    }
    readable = Readable.from([plaintextBuf])
  }

  const encResult = await WaMediaCrypto.encryptToFile(mediaType, mediaKey, readable, options)
  const encFilePath = encResult.filePath
  const fileEncSha256 = Buffer.from(encResult.fileEncSha256)
  const fileSha256 = Buffer.from(encResult.fileSha256)
  const fileLength = encResult.plaintextLength

  rememberEncryptedTempFile(encFilePath, {
    mediaType,
    mediaKey: Buffer.from(mediaKey),
    fileEncSha256,
    fileSha256,
    fileLength,
    originalFilePath
  })

  const metaObj = {
    fileEncSha256,
    fileSha256,
    fileLength,
    plaintextLength: fileLength,
    ...(encResult.streamingSidecar ? { streamingSidecar: encResult.streamingSidecar } : {}),
    ...(encResult.firstFrameSidecar ? { firstFrameSidecar: encResult.firstFrameSidecar } : {})
  }

  let _cipherstream: Readable | null = null
  return {
    mediaKey: Buffer.from(mediaKey),
    macKey: Buffer.from(macKey),
    encFilePath,
    encBodyPath: encFilePath,
    filePath: encFilePath,
    ...(originalFilePath ? { originalFilePath, bodyPath: originalFilePath } : {}),
    fileEncSha256,
    fileSha256,
    fileLength,
    get cipherstream() {
      if (!_cipherstream) _cipherstream = fs.createReadStream(encFilePath)
      return _cipherstream
    },
    metadata: Promise.resolve(metaObj),
    async resolveHashes() {
      return {
        fileEncSha256,
        fileSha256,
        fileLength
      }
    }
  }
}

const MEDIA_PROTO_KEY_MAP: Record<string, string> = {
  image: 'imageMessage',
  video: 'videoMessage',
  gif: 'videoMessage',
  ptv: 'ptvMessage',
  audio: 'audioMessage',
  ptt: 'audioMessage',
  sticker: 'stickerMessage',
  document: 'documentMessage',
  'group-history': 'messageHistoryBundle'
}

const VAULT_LIMIT = 3000
const VAULT_RECENT_LIMIT = 400

if (!(globalThis as any).__zapoMediaVault) {
  ;(globalThis as any).__zapoMediaVault = {
    byId: new Map(),
    byHash: new Map(),
    byThumb: new Map(),
    recent: [],
    sockets: new Set(),
    recentSeen: new WeakSet(),
    decodedSeen: new WeakSet(),
    decodePatched: false
  }
}
const _mediaVault: any = (globalThis as any).__zapoMediaVault

function vaultSetLimited(map: Map<string, any>, key: string, value: any, limit = VAULT_LIMIT) {
  if (!key) return
  map.delete(key)
  map.set(key, value)
  while (map.size > limit) {
    const first = map.keys().next().value
    if (first !== undefined) map.delete(first)
  }
}

function vaultPushRecent(record: any) {
  if (!record || _mediaVault.recentSeen.has(record)) return
  _mediaVault.recentSeen.add(record)
  _mediaVault.recent.push(record)
  while (_mediaVault.recent.length > VAULT_RECENT_LIMIT) {
    _mediaVault.recent.shift()
  }
}

function coerceMediaBytes(val: any): Uint8Array | undefined {
  if (!val) return undefined
  if (Buffer.isBuffer(val)) return new Uint8Array(val.buffer, val.byteOffset, val.byteLength)
  if (val instanceof Uint8Array) return val
  if (ArrayBuffer.isView(val)) return new Uint8Array(val.buffer, val.byteOffset, val.byteLength)
  if (val instanceof ArrayBuffer || (typeof SharedArrayBuffer !== 'undefined' && val instanceof SharedArrayBuffer)) {
    return new Uint8Array(val)
  }
  if (typeof val === 'string') {
    try {
      const buf = Buffer.from(val, 'base64')
      return buf.length ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) : undefined
    } catch {
      return undefined
    }
  }
  if (val?.type === 'Buffer' && (Array.isArray(val.data) || typeof val.data === 'string')) {
    const buf = typeof val.data === 'string' ? Buffer.from(val.data, 'base64') : Buffer.from(val.data)
    return buf.length ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) : undefined
  }
  if (typeof val === 'object') {
    const keys = Object.keys(val)
    if (keys.length > 0 && keys.every(k => /^\d+$/.test(k))) {
      const sorted = keys.sort((a, b) => Number(a) - Number(b))
      return new Uint8Array(sorted.map(k => Number(val[k]) & 0xff))
    }
  }
  return undefined
}

function isLongLike(val: any): boolean {
  return Boolean(
    val !== null &&
    typeof val === 'object' &&
    typeof val.low === 'number' &&
    typeof val.high === 'number' &&
    (val.unsigned === undefined || typeof val.unsigned === 'boolean')
  )
}

function longLikeToNumber(val: any): number {
  const low = val.low >>> 0
  if (val.unsigned === false) return val.high * 4294967296 + low
  return (val.high >>> 0) * 4294967296 + low
}

function reviveLongValues(val: any, depth = 0): any {
  if (!val || typeof val !== 'object' || depth > 8) return val
  if (Buffer.isBuffer(val) || val instanceof Uint8Array) return val
  if (isLongLike(val)) {
    return typeof val.toNumber === 'function' ? val.toNumber() : longLikeToNumber(val)
  }
  if (Array.isArray(val)) return val.map(v => reviveLongValues(v, depth + 1))
  let changed = false
  const out: Record<string, any> = {}
  for (const k of Object.keys(val)) {
    const v = val[k]
    const revived = reviveLongValues(v, depth + 1)
    if (revived !== v) changed = true
    out[k] = revived
  }
  return changed ? out : val
}

function cloneMediaProtoValue(val: any, depth = 0): any {
  if (!val || typeof val !== 'object' || depth > 12) return val
  if (isLongLike(val)) {
    return typeof val.toNumber === 'function' ? val.toNumber() : longLikeToNumber(val)
  }
  if (Buffer.isBuffer(val) || val instanceof Uint8Array) {
    return new Uint8Array(val)
  }
  if (Array.isArray(val)) return val.map(v => cloneMediaProtoValue(v, depth + 1))
  const out: Record<string, any> = {}
  for (const k of Object.keys(val)) {
    if (k.startsWith('$') || k === '__zapoRaw' || k === '__rvoRaw') continue
    out[k] = cloneMediaProtoValue(val[k], depth + 1)
  }
  return out
}

function hashThumbBytes(val: any): string {
  const bytes = coerceMediaBytes(val)
  if (!bytes?.length) return ''
  return crypto.createHash('sha1').update(bytes).digest('hex')
}

function extractDirectPathFromUrl(rawUrl: any): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol === 'https:' && parsed.hostname.endsWith('.whatsapp.net')) {
      return `${parsed.pathname}${parsed.search}`
    }
  } catch {}
  return undefined
}

function inferMediaTypeFromObject(obj: any): string | null {
  if (!obj || typeof obj !== 'object') return null
  if (obj.imageMessage) return 'image'
  if (obj.videoMessage) return obj.videoMessage.gifPlayback ? 'gif' : 'video'
  if (obj.ptvMessage) return 'ptv'
  if (obj.audioMessage) return obj.audioMessage.ptt ? 'ptt' : 'audio'
  if (obj.stickerMessage) return 'sticker'
  if (obj.documentMessage) return 'document'
  if (obj.messageHistoryBundle) return 'group-history'
  return null
}

function unwrapMediaPayload(rawMessage: any): any {
  if (!rawMessage || typeof rawMessage !== 'object') {
    return { content: null, type: null, mediaType: null, body: null, isViewOnce: false, wrappers: [], hasKeys: false, hasPlaintextUrl: false }
  }
  let cur: any = rawMessage.__zapoRaw || rawMessage.__rvoRaw || rawMessage
  if (cur?.message && typeof cur.message === 'object' && !inferMediaTypeFromObject(cur)) {
    cur = cur.message.__zapoRaw || cur.message.__rvoRaw || cur.message
  }
  let isViewOnce = false
  const wrappers: string[] = []
  for (let depth = 0; cur && typeof cur === 'object' && depth < 12; depth++) {
    const envKey = Object.keys(cur).find(
      (k) => MESSAGE_ENVELOPE_KEYS.has(k) && cur[k] && typeof cur[k] === 'object' && cur[k].message && typeof cur[k].message === 'object'
    )
    if (envKey) {
      if (VIEW_ONCE_KEYS.has(envKey)) {
        isViewOnce = true
        wrappers.push(envKey)
      }
      cur = cur[envKey].message
      continue
    }
    try {
      const unwrapped = unwrapMessage(cur)
      if (unwrapped && typeof unwrapped === 'object' && unwrapped !== cur) {
        cur = unwrapped
        continue
      }
    } catch {}
    break
  }

  const mediaType = inferMediaTypeFromObject(cur)
  const type = mediaType
    ? (mediaType === 'gif' || mediaType === 'video'
        ? 'videoMessage'
        : mediaType === 'ptt' || mediaType === 'audio'
          ? 'audioMessage'
          : MEDIA_PROTO_KEY_MAP[mediaType])
    : null
  const body = type && cur?.[type] && typeof cur[type] === 'object' ? cur[type] : null
  if (body?.viewOnce === true) isViewOnce = true
  const mediaKey = body ? coerceMediaBytes(body.mediaKey) : undefined
  const directPath = body ? (body.directPath || extractDirectPathFromUrl(body.url)) : undefined
  const hasKeys = Boolean(mediaKey?.length && directPath)
  const hasPlaintextUrl = Boolean(!mediaKey?.length && (body?.directPath || body?.url))
  return { content: cur, type, mediaType, body, isViewOnce, wrappers, hasKeys, hasPlaintextUrl }
}

function recordMediaInVault(id: any, key: any, message: any, timestamp = 0): any {
  if (!message || typeof message !== 'object') return null
  const sourceMsg = message.__zapoRaw || message.__rvoRaw || message
  const parsed = unwrapMediaPayload(sourceMsg)
  if (!parsed.type || (!parsed.isViewOnce && !parsed.hasKeys && !parsed.hasPlaintextUrl)) return null

  const existing = id ? _mediaVault.byId.get(id) : null
  if (existing && existing.hasKeys && !parsed.hasKeys) {
    return existing
  }

  const cloned = cloneMediaProtoValue(sourceMsg)
  const tsNum = Number(timestamp)
  const record = {
    id: id || key?.id || null,
    key: key ? cloneMediaProtoValue(key) : (id ? { id } : null),
    message: cloned,
    type: parsed.type,
    isViewOnce: parsed.isViewOnce,
    hasKeys: parsed.hasKeys,
    hasPlaintextUrl: parsed.hasPlaintextUrl,
    messageTimestamp: Number.isFinite(tsNum) && tsNum > 0 ? tsNum : Math.floor(Date.now() / 1000)
  }

  if (record.id) vaultSetLimited(_mediaVault.byId, record.id, record)
  const sha = coerceMediaBytes(parsed.body?.fileSha256)
  if (sha?.length) vaultSetLimited(_mediaVault.byHash, Buffer.from(sha).toString('hex'), record)
  const tHash = hashThumbBytes(parsed.body?.jpegThumbnail)
  if (tHash) vaultSetLimited(_mediaVault.byThumb, tHash, record)
  if (parsed.hasKeys || parsed.isViewOnce) vaultPushRecent(record)
  return record
}

function installProtoDecodeHook() {
  if (_mediaVault.decodePatched) return
  try {
    const M: any = proto?.Message
    if (M && typeof M.decode === 'function' && !M.__zapoVaultPatched) {
      const origDecode = M.decode
      M.decode = function (...args: any[]) {
        const decoded = origDecode.apply(this, args)
        try {
          if (decoded && typeof decoded === 'object' && !_mediaVault.decodedSeen.has(decoded)) {
            _mediaVault.decodedSeen.add(decoded)
            const parsed = unwrapMediaPayload(decoded)
            if (parsed.type && (parsed.isViewOnce || parsed.hasKeys)) {
              const snap = cloneMediaProtoValue(decoded)
              try {
                Object.defineProperty(decoded, '__zapoRaw', {
                  value: snap,
                  enumerable: false,
                  configurable: true
                })
              } catch {}
              recordMediaInVault(null, null, snap)
            }
          }
        } catch {}
        return decoded
      }
      M.__zapoVaultPatched = true
    }
    _mediaVault.decodePatched = true
  } catch {}
}
installProtoDecodeHook()

function findDeepContextInfoForMedia(obj: any, visited = new Set<any>(), depth = 0): any {
  if (!obj || typeof obj !== 'object' || depth > 8 || visited.has(obj)) return null
  visited.add(obj)
  if (obj.contextInfo && typeof obj.contextInfo === 'object' && (obj.contextInfo.stanzaId || obj.contextInfo.quotedMessage)) {
    return obj.contextInfo
  }
  for (const k of Object.keys(obj)) {
    if (k.startsWith('$') || k === 'quoted' || k === 'conn' || k === 'sock') continue
    const v = obj[k]
    if (v && typeof v === 'object') {
      const found = findDeepContextInfoForMedia(v, visited, depth + 1)
      if (found) return found
    }
  }
  return null
}

function wrapSingleMediaNode(mediaObj: any, mediaType: string) {
  if (!mediaObj) return null
  if (mediaObj.imageMessage || mediaObj.videoMessage || mediaObj.audioMessage || mediaObj.stickerMessage || mediaObj.documentMessage || mediaObj.ptvMessage || mediaObj.messageHistoryBundle) {
    return mediaObj
  }
  const k = MEDIA_PROTO_KEY_MAP[mediaType]
  return k ? { [k]: mediaObj } : null
}

function ensureUint8(val: any): any {
  return coerceMediaBytes(val) ?? val
}

function normalizeMediaProtoFields(msgObj: any) {
  if (!msgObj || typeof msgObj !== 'object') return msgObj
  const copy: any = { ...reviveLongValues(msgObj) }
  for (const field of ['mediaKey', 'fileSha256', 'fileEncSha256']) {
    const bytes = coerceMediaBytes(copy[field])
    if (bytes) copy[field] = bytes
  }
  if (!copy.directPath && copy.url) {
    const extracted = extractDirectPathFromUrl(copy.url)
    if (extracted) copy.directPath = extracted
  }
  return copy
}

async function lookupMessageInZapoStores(stanzaId: string, preferredCtx: any): Promise<any> {
  if (!stanzaId) return null
  const targets: any[] = []
  if (preferredCtx?.zapoStore) {
    targets.push({ zapoStore: preferredCtx.zapoStore, sessionId: preferredCtx.sessionId || 'default', sock: preferredCtx.sock })
  }
  for (const entry of _mediaVault.sockets) {
    if (!targets.some(t => t.zapoStore === entry.zapoStore && t.sessionId === entry.sessionId)) {
      targets.push(entry)
    }
  }
  for (const t of targets) {
    try {
      const msgStore = t.zapoStore?.store?.session?.(t.sessionId)?.messages
      if (!msgStore || typeof msgStore.getById !== 'function') continue
      const rec = await msgStore.getById(stanzaId)
      if (!rec?.messageBytes) continue
      const bytes = coerceMediaBytes(rec.messageBytes)
      if (!bytes?.length || typeof proto?.Message?.decode !== 'function') continue
      const decoded = proto.Message.decode(bytes)
      if (!decoded) continue
      const key = {
        id: stanzaId,
        remoteJid: rec.threadJid,
        fromMe: Boolean(rec.fromMe),
        ...(rec.participantJid ? { participant: rec.participantJid } : {})
      }
      recordMediaInVault(stanzaId, key, decoded, Math.floor(Number(rec.timestampMs || 0) / 1000))
      return { message: decoded, key, sock: t.sock }
    } catch {}
  }
  return null
}

async function collectMediaDownloadCandidates(message: any, ctx: any = {}): Promise<any[]> {
  const candidates: any[] = []
  const seen = new Set<any>()
  const add = (msgObj: any, keyObj: any = null, sockRef: any = null) => {
    if (!msgObj || typeof msgObj !== 'object') return
    const raw = msgObj.message ? (msgObj.message.__zapoRaw || msgObj.message.__rvoRaw || msgObj.message) : (msgObj.__zapoRaw || msgObj.__rvoRaw || msgObj)
    const effectiveKey = keyObj || msgObj.key || null
    if (!raw || typeof raw !== 'object' || seen.has(raw)) return
    seen.add(raw)
    candidates.push({ message: raw, key: effectiveKey, sock: sockRef || null })
  }

  add(message, message?.key)

  const directParsed = unwrapMediaPayload(message)
  if (directParsed.hasKeys || directParsed.hasPlaintextUrl) {
    return candidates
  }

  const qMsg = message?.quoted
  const ctxInfo = message?.msg?.contextInfo || message?.contextInfo || findDeepContextInfoForMedia(message?.message || message)
  if (qMsg?.fakeObj?.message) add(qMsg.fakeObj.message, qMsg.fakeObj.key || qMsg.key)
  if (qMsg?.message) add(qMsg.message, qMsg.key)
  if (ctxInfo?.quotedMessage) add(ctxInfo.quotedMessage, qMsg?.fakeObj?.key || qMsg?.key)

  const stanzaIds = [...new Set([
    message?.key?.id,
    message?.id,
    qMsg?.id,
    qMsg?.key?.id,
    qMsg?.fakeObj?.key?.id,
    ctxInfo?.stanzaId
  ].filter(Boolean).map(String))]

  for (const sid of stanzaIds) {
    const cached = _mediaVault.byId.get(sid)
    if (cached) add(cached.message, cached.key)
    const stored = await lookupMessageInZapoStores(sid, ctx)
    if (stored) add(stored.message, stored.key, stored.sock)
  }

  const previewSources = [message?.message || message, qMsg?.fakeObj?.message, qMsg?.message, ctxInfo?.quotedMessage].filter(Boolean)
  let wantedType = directParsed.type
  for (const src of previewSources) {
    const p = unwrapMediaPayload(src)
    if (p.type && !wantedType) wantedType = p.type
    const sha = coerceMediaBytes(p.body?.fileSha256)
    if (sha?.length) {
      const hit = _mediaVault.byHash.get(Buffer.from(sha).toString('hex'))
      if (hit) add(hit.message, hit.key)
    }
    const tHash = hashThumbBytes(p.body?.jpegThumbnail)
    if (tHash) {
      const hit = _mediaVault.byThumb.get(tHash)
      if (hit) add(hit.message, hit.key)
    }
  }

  const chatJid = message?.key?.remoteJid || message?.chat || qMsg?.chat || qMsg?.key?.remoteJid || ctxInfo?.remoteJid
  if (wantedType) {
    for (let i = _mediaVault.recent.length - 1; i >= 0; i--) {
      const rec = _mediaVault.recent[i]
      if (rec.type === wantedType && rec.hasKeys) {
        if (!chatJid || !rec.key?.remoteJid || rec.key.remoteJid === chatJid || stanzaIds.includes(String(rec.id || ''))) {
          add(rec.message, rec.key)
          break
        }
      }
    }
  }

  return candidates
}

async function persistMediaToZapoStore(zapoStore: any, sessionId: string, key: any, rawMessage: any, timestampSec: any): Promise<void> {
  if (!key?.id || !key?.remoteJid || !rawMessage) return
  try {
    const msgStore = zapoStore?.store?.session?.(sessionId)?.messages
    if (!msgStore || typeof msgStore.upsert !== 'function') return
    if (typeof proto?.Message?.encode !== 'function') return
    const bytes = proto.Message.encode(rawMessage).finish()
    if (!bytes?.length) return
    await msgStore.upsert({
      id: key.id,
      threadJid: key.remoteJid,
      senderJid: key.participant || key.remoteJid,
      participantJid: key.participant || null,
      fromMe: Boolean(key.fromMe),
      timestampMs: (Number(timestampSec) || Math.floor(Date.now() / 1000)) * 1000,
      messageBytes: bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
    })
  } catch {}
}

export async function downloadContentFromMessage(mediaMessage: any, mediaType: string, options: any = {}) {
  const normalized = normalizeMediaProtoFields(mediaMessage)
  const wrapped = wrapSingleMediaNode(normalized, mediaType)
  if (!wrapped) throw new Error(`Unsupported media type: ${mediaType}`)
  return await zapoDownloadMediaMessage(wrapped, {
    maxBytes: options.maxBytes,
    timeoutMs: options.timeoutMs,
    signal: options.signal
  })
}

export async function downloadMediaMessage(message: any, type = 'buffer', options: any = {}, ctx: any = {}) {
  installProtoDecodeHook()
  const candidates = await collectMediaDownloadCandidates(message, ctx)
  const downloadOpts = {
    maxBytes: options?.maxBytes,
    timeoutMs: options?.timeoutMs,
    signal: options?.signal
  }
  const reuploadFn = typeof ctx?.reuploadRequest === 'function'
    ? ctx.reuploadRequest
    : (typeof options?.reuploadRequest === 'function'
        ? options.reuploadRequest
        : (typeof ctx?.sock?.updateMediaMessage === 'function'
            ? (msg: any) => ctx.sock.updateMediaMessage(msg)
            : null))

  let lastErr: any = null
  let thumbnailFallback: Uint8Array | null = null
  let foundViewOnce = false

  for (const cand of candidates) {
    const parsed = unwrapMediaPayload(cand.message)
    if (parsed.isViewOnce) foundViewOnce = true
    if (parsed.body?.jpegThumbnail && !thumbnailFallback) {
      thumbnailFallback = coerceMediaBytes(parsed.body.jpegThumbnail) || null
    }
    if (!parsed.type || (!parsed.hasKeys && !parsed.hasPlaintextUrl)) continue

    const targetKey = parsed.type
    const cleanBody = normalizeMediaProtoFields(parsed.body)
    const targetMsg = { [targetKey]: cleanBody }

    try {
      const stream = await zapoDownloadMediaMessage(targetMsg, downloadOpts)
      if (type === 'stream') return stream
      const buf = await toBuffer(stream)
      if (buf.length > 0) return buf
    } catch (err) {
      lastErr = err
      const activeReupload = reuploadFn || (typeof cand.sock?.updateMediaMessage === 'function' ? (m: any) => cand.sock.updateMediaMessage(m) : null)
      if (activeReupload && cand.key?.id) {
        try {
          const refreshed = await activeReupload({ key: cand.key, message: targetMsg })
          const refreshedBody = refreshed?.message?.[targetKey]
          if (refreshedBody) {
            const retryMsg = { [targetKey]: normalizeMediaProtoFields(refreshedBody) }
            const stream = await zapoDownloadMediaMessage(retryMsg, downloadOpts)
            if (type === 'stream') return stream
            const buf = await toBuffer(stream)
            if (buf.length > 0) return buf
          }
        } catch (retryErr) {
          lastErr = retryErr
        }
      }
    }
  }

  if (options?.fallbackToThumbnail && thumbnailFallback?.length) {
    const buf = Buffer.from(thumbnailFallback)
    if (type === 'stream') return Readable.from([buf])
    return buf
  }

  if (lastErr) throw lastErr
  if (foundViewOnce) {
    throw new Error('View-Once media keys were not found (message was not recorded before being stripped/opened).')
  }
  throw new Error('Message has no downloadable content')
}

function isBufferLikeView(val: any): boolean {
  return Boolean(val && typeof val === 'object' && ArrayBuffer.isView(val))
}

function isPipeableReadable(val: any): boolean {
  return Boolean(val && typeof val === 'object' && typeof val.pipe === 'function')
}

async function resolveMediaInput(input: any, depth = 0): Promise<any> {
  if (depth > 4) {
    throw new Error('Media input nesting exceeded maximum depth')
  }
  if (input === null || input === undefined) return null
  if (Buffer.isBuffer(input)) return input
  if (input instanceof Uint8Array) return Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  if (isBufferLikeView(input)) return Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  if (input instanceof ArrayBuffer || (typeof SharedArrayBuffer !== 'undefined' && input instanceof SharedArrayBuffer)) {
    return Buffer.from(input)
  }
  if (input instanceof Readable || isPipeableReadable(input)) return input
  if (typeof input === 'object') {
    if (typeof input.getReader === 'function' || typeof input[Symbol.asyncIterator] === 'function') {
      return await toBuffer(input)
    }
    if (typeof input.arrayBuffer === 'function') {
      return Buffer.from(await input.arrayBuffer())
    }
    if (input.type === 'Buffer' && input.data !== undefined) {
      return typeof input.data === 'string'
        ? Buffer.from(input.data, 'base64')
        : Buffer.from(input.data)
    }
    if (input instanceof URL) {
      if (input.protocol === 'file:') return await fs.promises.readFile(input)
      const res = await fetch(input.toString())
      if (!res.ok) throw new Error(`Failed to fetch media URL (${res.status}): ${input}`)
      return Buffer.from(await res.arrayBuffer())
    }
    if (input.url !== undefined && input.url !== null) {
      if (typeof input.url === 'string') {
        const urlStr = input.url
        if (/^https?:\/\//i.test(urlStr)) {
          const res = await fetch(urlStr)
          if (!res.ok) throw new Error(`Failed to fetch media URL (${res.status}): ${urlStr}`)
          return Buffer.from(await res.arrayBuffer())
        }
        if (urlStr.startsWith('data:')) {
          const base64 = urlStr.split(',')[1] || ''
          return Buffer.from(base64, 'base64')
        }
        if (urlStr.startsWith('file://')) {
          return await fs.promises.readFile(new URL(urlStr))
        }
        return await fs.promises.readFile(urlStr)
      }
      if (input.url instanceof URL) {
        if (input.url.protocol === 'file:') return await fs.promises.readFile(input.url)
        const res = await fetch(input.url.toString())
        if (!res.ok) throw new Error(`Failed to fetch media URL (${res.status}): ${input.url}`)
        return Buffer.from(await res.arrayBuffer())
      }
      return await resolveMediaInput(input.url, depth + 1)
    }
    if (input.stream !== undefined && input.stream !== null) {
      return await toBuffer(input.stream)
    }
    if (input.buffer !== undefined && input.buffer !== null) {
      return await resolveMediaInput(input.buffer, depth + 1)
    }
    if (input.data !== undefined && input.data !== null) {
      return typeof input.data === 'string' && !/^[./\\]|^[a-zA-Z]:/.test(input.data)
        ? Buffer.from(input.data, 'base64')
        : await resolveMediaInput(input.data, depth + 1)
    }
    if (typeof input.base64 === 'string') {
      const clean = input.base64.startsWith('data:') ? (input.base64.split(',')[1] || '') : input.base64
      return Buffer.from(clean, 'base64')
    }
    const pathProp = input.encFilePath ?? input.filePath ?? input.originalFilePath ?? input.encBodyPath ?? input.bodyPath ?? input.mediaPath ?? input.path ?? input.file
    if (typeof pathProp === 'string' && pathProp.length > 0) {
      return await resolveMediaInput(pathProp, depth + 1)
    }
    const nested = input.media ?? input.image ?? input.video ?? input.audio ?? input.document ?? input.sticker
    if (nested !== undefined && nested !== null) {
      return await resolveMediaInput(nested, depth + 1)
    }
  }
  if (typeof input === 'string') {
    if (/^https?:\/\//i.test(input)) {
      const res = await fetch(input)
      if (!res.ok) throw new Error(`Failed to fetch media URL (${res.status}): ${input}`)
      return Buffer.from(await res.arrayBuffer())
    }
    if (input.startsWith('data:')) {
      const base64 = input.split(',')[1] || ''
      return Buffer.from(base64, 'base64')
    }
    if (input.startsWith('file://')) {
      return await fs.promises.readFile(new URL(input))
    }
    return await fs.promises.readFile(input)
  }
  return input
}

const VOICE_NOTE_MIMETYPE = 'audio/ogg; codecs=opus'
const OPUS_HEAD_MARKER = Buffer.from('OpusHead')
let _ffmpegMissing = false

function isOggOpusBuffer(buf: Uint8Array | null | undefined): boolean {
  if (!buf || buf.length < 36) return false
  if (buf[0] !== 0x4f || buf[1] !== 0x67 || buf[2] !== 0x67 || buf[3] !== 0x53) return false
  const headLen = Math.min(buf.length, 160)
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength)
  const idx = b.indexOf(OPUS_HEAD_MARKER, 0)
  return idx !== -1 && idx < headLen
}

function isMonoOggOpusBuffer(buf: Uint8Array | null | undefined): boolean {
  if (!buf || buf.length < 36) return false
  if (buf[0] !== 0x4f || buf[1] !== 0x67 || buf[2] !== 0x67 || buf[3] !== 0x53) return false
  const headLen = Math.min(buf.length, 160)
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength)
  const idx = b.indexOf(OPUS_HEAD_MARKER, 0)
  return idx !== -1 && idx < headLen && idx + 9 < b.length && b[idx + 9] === 1
}

function runFfmpeg(args: string[], timeoutMs = 45000): Promise<Buffer | null> {
  if (_ffmpegMissing) return Promise.resolve(null)
  return new Promise((resolve) => {
    let settled = false
    const finish = (val: Buffer | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(val)
    }

    let child: any
    try {
      child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (err: any) {
      if (err && err.code === 'ENOENT') _ffmpegMissing = true
      finish(null)
      return
    }

    const chunks: Buffer[] = []
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch {}
      finish(null)
    }, timeoutMs)

    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.on('error', (err: any) => {
      if (err && err.code === 'ENOENT') _ffmpegMissing = true
      finish(null)
    })
    child.on('close', (code: number | null) => {
      if (code === 0 && chunks.length > 0) {
        finish(Buffer.concat(chunks))
      } else {
        finish(null)
      }
    })
  })
}

async function withTempAudioFile<T>(input: any, fn: (tmpPath: string, buf?: Buffer) => Promise<T>): Promise<T | null> {
  if (typeof input === 'string') {
    return await fn(input)
  }
  const buf = Buffer.isBuffer(input)
    ? input
    : (input instanceof Uint8Array
        ? Buffer.from(input.buffer, input.byteOffset, input.byteLength)
        : await toBuffer(input))
  if (!buf || buf.length === 0) return null
  const tmpPath = path.join(os.tmpdir(), `zapo-vn-${crypto.randomBytes(8).toString('hex')}.bin`)
  await fs.promises.writeFile(tmpPath, buf)
  try {
    return await fn(tmpPath, buf)
  } finally {
    await fs.promises.unlink(tmpPath).catch(() => {})
  }
}

async function transcodeToOggOpus(inputPath: string): Promise<Buffer | null> {
  return await runFfmpeg([
    '-y',
    '-v', 'error',
    '-i', inputPath,
    '-vn',
    '-map_metadata', '-1',
    '-ac', '1',
    '-ar', '48000',
    '-c:a', 'libopus',
    '-b:a', '32k',
    '-application', 'voip',
    '-vbr', 'on',
    '-compression_level', '10',
    '-f', 'ogg',
    'pipe:1'
  ])
}

async function analyzeAudioWaveform(inputPath: string): Promise<{ waveform: Uint8Array; durationSeconds: number } | null> {
  const pcm = await runFfmpeg([
    '-v', 'error',
    '-i', inputPath,
    '-vn',
    '-ac', '1',
    '-ar', '8000',
    '-f', 's16le',
    'pipe:1'
  ])
  if (!pcm || pcm.length < 2) return null

  const totalSamples = Math.floor(pcm.length / 2)
  const durationSeconds = Math.max(1, Math.round(totalSamples / 8000))
  const samples = 64
  const blockSize = Math.max(1, Math.floor(totalSamples / samples))
  const rawBars: number[] = new Array(samples)
  let maxBar = 0

  for (let i = 0; i < samples; i++) {
    const start = i * blockSize
    const end = Math.min(totalSamples, start + blockSize)
    let sum = 0
    let count = 0
    for (let j = start; j < end; j++) {
      sum += Math.abs(pcm.readInt16LE(j * 2)) / 32768
      count++
    }
    const avg = count > 0 ? sum / count : 0
    rawBars[i] = avg
    if (avg > maxBar) maxBar = avg
  }

  const waveform = new Uint8Array(samples)
  if (maxBar > 0) {
    for (let i = 0; i < samples; i++) {
      waveform[i] = Math.min(100, Math.max(0, Math.round((rawBars[i] / maxBar) * 100)))
    }
  }
  return { waveform, durationSeconds }
}

async function prepareVoiceNoteAudio(
  media: any,
  opts: { mimetype?: string; seconds?: number; waveform?: Uint8Array } = {}
): Promise<{ media: Buffer; mimetype: string; seconds?: number; waveform?: Uint8Array }> {
  const buf = Buffer.isBuffer(media)
    ? media
    : (media instanceof Uint8Array
        ? Buffer.from(media.buffer, media.byteOffset, media.byteLength)
        : (media ? await toBuffer(media) : Buffer.alloc(0)))

  let outMedia = buf
  let isOggOpus = isOggOpusBuffer(buf)
  const isMonoOpus = isMonoOggOpusBuffer(buf)
  let seconds = opts.seconds !== undefined && Number.isFinite(Number(opts.seconds)) && Number(opts.seconds) > 0
    ? Math.floor(Number(opts.seconds))
    : undefined
  let waveform = opts.waveform ? ensureUint8(opts.waveform) : undefined

  if (buf.length > 0 && (!_ffmpegMissing) && (!isMonoOpus || seconds === undefined || !waveform)) {
    await withTempAudioFile(buf, async (tmpPath) => {
      if (!isMonoOpus) {
        const converted = await transcodeToOggOpus(tmpPath)
        if (converted && converted.length > 0 && isOggOpusBuffer(converted)) {
          outMedia = converted
          isOggOpus = true
        }
      }
      if (seconds === undefined || !waveform) {
        const analyzed = await analyzeAudioWaveform(tmpPath)
        if (analyzed) {
          if (!waveform && analyzed.waveform) waveform = analyzed.waveform
          if (seconds === undefined && analyzed.durationSeconds !== undefined) {
            seconds = analyzed.durationSeconds
          }
        }
      }
    })
  }

  const mimetype = isOggOpus ? VOICE_NOTE_MIMETYPE : (opts.mimetype || VOICE_NOTE_MIMETYPE)
  return { media: outMedia, mimetype, seconds, waveform }
}

let _ffprobeMissing = false
const IMAGE_EXT_RE = /\.(jpe?g|png|gif|webp|bmp|tiff?|avif|heic|heif)$/i
const MAX_INLINE_THUMB_BYTES = 32 * 1024

function runFfprobe(args: string[], timeoutMs = 15000): Promise<string | null> {
  if (_ffprobeMissing) return Promise.resolve(null)
  return new Promise((resolve) => {
    let settled = false
    const finish = (val: string | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(val)
    }

    let child: ReturnType<typeof spawn>
    try {
      child = spawn('ffprobe', args, { stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (err: any) {
      if (err && err.code === 'ENOENT') _ffprobeMissing = true
      finish(null)
      return
    }

    const chunks: Buffer[] = []
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch {}
      finish(null)
    }, timeoutMs)

    child.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.on('error', (err: any) => {
      if (err && err.code === 'ENOENT') _ffprobeMissing = true
      finish(null)
    })
    child.on('close', (code: number | null) => {
      if (code === 0 && chunks.length > 0) {
        finish(Buffer.concat(chunks).toString('utf8'))
      } else {
        finish(null)
      }
    })
  })
}

function parseJpegDimensions(buf: Buffer | Uint8Array | null): { width: number; height: number } | null {
  if (!buf || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength)
  let offset = 2
  while (offset + 4 < b.length) {
    if (b[offset] !== 0xff) {
      offset++
      continue
    }
    const marker = b[offset + 1]
    if (marker === 0xd8 || marker === 0xd9) {
      offset += 2
      continue
    }
    if (offset + 4 > b.length) break
    const segLen = b.readUInt16BE(offset + 2)
    if (segLen < 2 || offset + 2 + segLen > b.length) break
    if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
      if (segLen >= 7) {
        const height = b.readUInt16BE(offset + 5)
        const width = b.readUInt16BE(offset + 7)
        if (width > 0 && height > 0) return { width, height }
      }
      break
    }
    offset += 2 + segLen
  }
  return null
}

function looksLikeImageBytes(buf: Buffer | Uint8Array | ArrayBufferView | null): boolean {
  if (!buf) return false
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength)
  if (b.length < 12) return false
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return true // JPEG
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return true // PNG
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return true // GIF
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return true // WebP
  if (b[0] === 0x42 && b[1] === 0x4d) return true // BMP
  if ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0x00) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0x00 && b[3] === 0x2a)) return true // TIFF
  if (b.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = b.subarray(8, 12).toString('ascii').toLowerCase()
    return brand.startsWith('he') || brand.startsWith('mi') || brand.startsWith('av')
  }
  return false
}

async function looksLikeImageInput(input: any): Promise<boolean> {
  if (typeof input === 'string') {
    let fh: fs.promises.FileHandle | undefined
    try {
      fh = await fs.promises.open(input, 'r')
      const head = Buffer.alloc(12)
      const { bytesRead } = await fh.read(head, 0, 12, 0)
      if (bytesRead >= 12) return looksLikeImageBytes(head)
      return false
    } catch {
      return IMAGE_EXT_RE.test(input)
    } finally {
      if (fh) await fh.close().catch(() => {})
    }
  }
  if (Buffer.isBuffer(input) || input instanceof Uint8Array || ArrayBuffer.isView(input)) {
    return looksLikeImageBytes(input)
  }
  return false
}

async function probeMediaFile(inputPath: string): Promise<{ width?: number; height?: number; durationSeconds?: number }> {
  if (_ffprobeMissing) return {}
  const raw = await runFfprobe([
    '-v', 'error',
    '-show_entries', 'stream=codec_type,width,height,duration,side_data_list:stream_tags=rotate:format=duration',
    '-of', 'json',
    inputPath
  ])
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    const streams = Array.isArray(parsed?.streams) ? parsed.streams : []
    const videoStream = streams.find((s: any) => s?.codec_type === 'video' && Number(s?.width) > 0 && Number(s?.height) > 0)
      || streams.find((s: any) => Number(s?.width) > 0 && Number(s?.height) > 0)
    let width = videoStream ? Math.round(Number(videoStream.width)) : undefined
    let height = videoStream ? Math.round(Number(videoStream.height)) : undefined
    if (videoStream && width && height) {
      let rotation = Number(videoStream?.tags?.rotate || 0)
      if (!rotation && Array.isArray(videoStream?.side_data_list)) {
        const rotEntry = videoStream.side_data_list.find((sd: any) => sd && sd.rotation !== undefined)
        if (rotEntry) rotation = Number(rotEntry.rotation)
      }
      if (Number.isFinite(rotation) && Math.abs(Math.round(rotation)) % 180 === 90) {
        const tmp = width
        width = height
        height = tmp
      }
    }
    const formatDur = Number(parsed?.format?.duration)
    const streamDur = Number(videoStream?.duration ?? streams.find((s: any) => Number(s?.duration) > 0)?.duration)
    const durationRaw = Number.isFinite(formatDur) && formatDur > 0 ? formatDur : (Number.isFinite(streamDur) && streamDur > 0 ? streamDur : undefined)
    const durationSeconds = durationRaw !== undefined ? Math.max(1, Math.round(durationRaw)) : undefined
    return {
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
      ...(durationSeconds !== undefined ? { durationSeconds } : {})
    }
  } catch {
    return {}
  }
}

async function encodeJpegThumb(inputPath: string, maxEdge: number, quality: number, seekSec?: number): Promise<Buffer | null> {
  const edge = Math.max(32, Math.min(512, Math.round(Number(maxEdge) || 192)))
  const args = ['-y', '-v', 'error']
  if (seekSec !== undefined && seekSec > 0) {
    args.push('-ss', String(seekSec))
  }
  args.push(
    '-i', inputPath,
    '-frames:v', '1',
    '-vf', `scale='min(${edge},iw)':'min(${edge},ih)':force_original_aspect_ratio=decrease`,
    '-q:v', String(quality),
    '-f', 'image2pipe',
    '-vcodec', 'mjpeg',
    'pipe:1'
  )
  return await runFfmpeg(args, 20000)
}

async function generateImageThumbFromFile(inputPath: string, maxEdge = 192): Promise<{ jpegThumbnail: Uint8Array; width: number; height: number } | null> {
  if (_ffmpegMissing) return null
  const probedPromise = probeMediaFile(inputPath)
  let thumb = await encodeJpegThumb(inputPath, maxEdge, 8)
  if (thumb && thumb.length > MAX_INLINE_THUMB_BYTES) {
    const smaller = await encodeJpegThumb(inputPath, Math.min(maxEdge, 128), 14)
    if (smaller && smaller.length > 0) thumb = smaller
  }
  const probed = await probedPromise
  if (!thumb || thumb.length === 0) return null
  const thumbDims = parseJpegDimensions(thumb)
  const width = probed.width || thumbDims?.width || 0
  const height = probed.height || thumbDims?.height || 0
  return {
    jpegThumbnail: new Uint8Array(thumb),
    width,
    height
  }
}

async function generateVideoThumbFromFile(inputPath: string, maxEdge = 320): Promise<{ jpegThumbnail: Uint8Array; width: number; height: number } | null> {
  if (_ffmpegMissing) return null
  const probedPromise = probeMediaFile(inputPath)
  let thumb = await encodeJpegThumb(inputPath, maxEdge, 8, 0.1)
  if (!thumb || thumb.length === 0) {
    thumb = await encodeJpegThumb(inputPath, maxEdge, 8, 0)
  }
  if (thumb && thumb.length > MAX_INLINE_THUMB_BYTES) {
    const smaller = await encodeJpegThumb(inputPath, Math.min(maxEdge, 160), 14, 0.1)
      || await encodeJpegThumb(inputPath, Math.min(maxEdge, 160), 14, 0)
    if (smaller && smaller.length > 0) thumb = smaller
  }
  const probed = await probedPromise
  if (!thumb || thumb.length === 0) return null
  const thumbDims = parseJpegDimensions(thumb)
  const width = probed.width || thumbDims?.width || 0
  const height = probed.height || thumbDims?.height || 0
  return {
    jpegThumbnail: new Uint8Array(thumb),
    width,
    height
  }
}

async function generateStickerThumbFromFile(inputPath: string, maxEdge = 96): Promise<{ pngThumbnail: Uint8Array; width: number; height: number } | null> {
  if (_ffmpegMissing) return null
  const edge = Math.max(32, Math.min(256, Math.round(Number(maxEdge) || 96)))
  const png = await runFfmpeg([
    '-y', '-v', 'error',
    '-i', inputPath,
    '-frames:v', '1',
    '-vf', `scale='min(${edge},iw)':'min(${edge},ih)':force_original_aspect_ratio=decrease`,
    '-f', 'image2pipe',
    '-vcodec', 'png',
    'pipe:1'
  ], 15000)
  if (!png || png.length === 0) return null
  const probed = await probeMediaFile(inputPath)
  return {
    pngThumbnail: new Uint8Array(png),
    width: probed.width || 512,
    height: probed.height || 512
  }
}

function createDefaultMediaProcessor() {
  return {
    async generateImageThumbnail(input: any, maxEdge = 192): Promise<{ jpegThumbnail: Uint8Array; width: number; height: number } | null> {
      if (_ffmpegMissing || !(await looksLikeImageInput(input))) return null
      return await withTempAudioFile(input, async (tmpPath) => await generateImageThumbFromFile(tmpPath, maxEdge))
    },
    async generateVideoThumbnail(input: any, maxEdge = 320): Promise<{ jpegThumbnail: Uint8Array; width: number; height: number } | null> {
      if (_ffmpegMissing) return null
      return await withTempAudioFile(input, async (tmpPath) => await generateVideoThumbFromFile(tmpPath, maxEdge))
    },
    async probeMedia(input: any): Promise<{ width?: number; height?: number; durationSeconds?: number }> {
      if (_ffprobeMissing) return {}
      return (await withTempAudioFile(input, async (tmpPath) => await probeMediaFile(tmpPath))) || {}
    },
    async generateStickerThumbnail(input: any, maxEdge = 96): Promise<{ pngThumbnail: Uint8Array; width: number; height: number } | null> {
      if (_ffmpegMissing) return null
      return await withTempAudioFile(input, async (tmpPath) => await generateStickerThumbFromFile(tmpPath, maxEdge))
    },
    async normalizeVoiceNote(input: any): Promise<Readable | null> {
      if (_ffmpegMissing) return null
      if (input instanceof Uint8Array && isMonoOggOpusBuffer(input)) return null
      const converted = await withTempAudioFile(input, async (tmpPath, buf) => {
        if (buf && isMonoOggOpusBuffer(buf)) return null
        return await transcodeToOggOpus(tmpPath)
      })
      if (!converted || converted.length === 0) return null
      return Readable.from([converted])
    },
    async computeWaveform(input: any): Promise<{ waveform: Uint8Array; durationSeconds: number } | null> {
      if (_ffmpegMissing) return null
      return await withTempAudioFile(input, async (tmpPath) => await analyzeAudioWaveform(tmpPath))
    }
  }
}

export async function prepareWAMessageMedia(message, options: any = {}) {
  const uploadFn = options.upload
  if (typeof uploadFn !== 'function') {
    throw new Error('prepareWAMessageMedia requires options.upload')
  }

  let mediaType = null
  let protoKey = null
  let rawMedia = null
  let defaultMime = 'application/octet-stream'

  if (message.image) {
    mediaType = 'image'
    protoKey = 'imageMessage'
    rawMedia = message.image
    defaultMime = message.mimetype || 'image/jpeg'
  } else if (message.video) {
    mediaType = message.gifPlayback ? 'gif' : (message.ptv ? 'ptv' : 'video')
    protoKey = message.ptv ? 'ptvMessage' : 'videoMessage'
    rawMedia = message.video
    defaultMime = message.mimetype || 'video/mp4'
  } else if (message.audio) {
    mediaType = message.ptt ? 'ptt' : 'audio'
    protoKey = 'audioMessage'
    rawMedia = message.audio
    defaultMime = message.mimetype || (message.ptt ? VOICE_NOTE_MIMETYPE : 'audio/mpeg')
  } else if (message.sticker) {
    mediaType = 'sticker'
    protoKey = 'stickerMessage'
    rawMedia = message.sticker
    defaultMime = message.mimetype || 'image/webp'
  } else if (message.document) {
    mediaType = 'document'
    protoKey = 'documentMessage'
    rawMedia = message.document
    defaultMime = message.mimetype || 'application/octet-stream'
  } else {
    throw new Error('Unsupported media payload in prepareWAMessageMedia')
  }

  let resolved = await resolveMediaInput(rawMedia)
  let finalMime = defaultMime
  let audioSeconds = message.seconds !== undefined && Number.isFinite(Number(message.seconds))
    ? Number(message.seconds)
    : undefined
  let audioWaveform = message.waveform ? ensureUint8(message.waveform) : undefined

  if (mediaType === 'ptt') {
    const vn = await prepareVoiceNoteAudio(resolved, {
      mimetype: message.mimetype,
      seconds: audioSeconds,
      waveform: audioWaveform
    })
    resolved = vn.media
    finalMime = vn.mimetype
    audioSeconds = vn.seconds
    audioWaveform = vn.waveform
  }

  let autoThumb: Uint8Array | undefined
  let autoWidth = message.width !== undefined && Number.isFinite(Number(message.width)) ? Number(message.width) : undefined
  let autoHeight = message.height !== undefined && Number.isFinite(Number(message.height)) ? Number(message.height) : undefined
  const canAutoInspect = typeof resolved === 'string' || Buffer.isBuffer(resolved) || resolved instanceof Uint8Array

  if (canAutoInspect && !message.jpegThumbnail && (mediaType === 'image' || mediaType === 'video' || mediaType === 'ptv' || mediaType === 'gif')) {
    try {
      const thumbRes = await withTempAudioFile(resolved, async (tmpPath) => {
        const isVid = mediaType === 'video' || mediaType === 'ptv' || mediaType === 'gif'
        const thumb = isVid
          ? await generateVideoThumbFromFile(tmpPath, 320)
          : ((await looksLikeImageInput(resolved)) ? await generateImageThumbFromFile(tmpPath, 192) : null)
        const probed = isVid && audioSeconds === undefined ? await probeMediaFile(tmpPath) : null
        return { thumb, probed }
      })
      if (thumbRes?.thumb?.jpegThumbnail) {
        autoThumb = thumbRes.thumb.jpegThumbnail
        if (!autoWidth && thumbRes.thumb.width) autoWidth = thumbRes.thumb.width
        if (!autoHeight && thumbRes.thumb.height) autoHeight = thumbRes.thumb.height
      }
      if (thumbRes?.probed?.durationSeconds !== undefined && audioSeconds === undefined) {
        audioSeconds = thumbRes.probed.durationSeconds
      }
    } catch {}
  }

  const uploaded = await uploadFn(resolved, {
    mediaType: mediaType === 'gif' ? 'video' : mediaType,
    mimetype: finalMime
  })

  const msgNode: Record<string, any> = {
    url: uploaded.url || uploaded.mediaUrl,
    directPath: uploaded.directPath,
    mediaKey: ensureUint8(uploaded.mediaKey),
    fileSha256: ensureUint8(uploaded.fileSha256),
    fileEncSha256: ensureUint8(uploaded.fileEncSha256),
    fileLength: uploaded.fileLength,
    mediaKeyTimestamp: uploaded.mediaKeyTimestamp || Math.floor(Date.now() / 1000),
    mimetype: mediaType === 'ptt' ? finalMime : (uploaded.mimetype || finalMime)
  }

  if (message.caption) msgNode.caption = message.caption
  if (message.fileName) msgNode.fileName = message.fileName
  if (message.ptt !== undefined) msgNode.ptt = Boolean(message.ptt)
  if (audioSeconds !== undefined) msgNode.seconds = audioSeconds
  if (audioWaveform) msgNode.waveform = audioWaveform
  if (autoWidth !== undefined) msgNode.width = autoWidth
  if (autoHeight !== undefined) msgNode.height = autoHeight
  if (message.gifPlayback !== undefined) msgNode.gifPlayback = Boolean(message.gifPlayback)
  if (message.jpegThumbnail) msgNode.jpegThumbnail = ensureUint8(message.jpegThumbnail)
  else if (autoThumb) msgNode.jpegThumbnail = autoThumb
  if (message.isAnimated !== undefined) msgNode.isAnimated = Boolean(message.isAnimated)
  if (message.isLottie !== undefined) msgNode.isLottie = Boolean(message.isLottie)
  if (message.contextInfo) msgNode.contextInfo = message.contextInfo

  return { [protoKey]: msgNode } as Record<string, any>
}

export async function generateWAMessageContent(content, options: any = {}) {
  if (!content || typeof content !== 'object') return {}
  if (typeof content.text === 'string') {
    const ext: Record<string, any> = { text: content.text }
    if (options.backgroundColor) ext.backgroundArgb = options.backgroundColor
    if (content.mentions || content.contextInfo) {
      ext.contextInfo = {
        ...(content.contextInfo || {}),
        ...(content.mentions ? { mentionedJid: content.mentions } : {})
      }
    }
    return { extendedTextMessage: ext }
  }
  if (content.image || content.video || content.audio || content.sticker || content.document) {
    return await prepareWAMessageMedia(content, options)
  }
  if (content.location) {
    return { locationMessage: content.location }
  }
  if (content.contacts) {
    const list = content.contacts.contacts || []
    if (list.length === 1) {
      return {
        contactMessage: {
          displayName: content.contacts.displayName || list[0].displayName || 'Contact',
          vcard: list[0].vcard
        }
      }
    }
    return {
      contactsArrayMessage: {
        displayName: content.contacts.displayName || 'Contacts',
        contacts: list
      }
    }
  }
  return { ...content }
}

export function generateForwardMessageContent(message, forceForward = false) {
  let content = message?.message || message
  if (!content || typeof content !== 'object') return {}
  content = JSON.parse(JSON.stringify(content, (_k, v) => {
    if (v && v.type === 'Buffer' && Array.isArray(v.data)) return { __buf: Buffer.from(v.data).toString('base64') }
    if (v instanceof Uint8Array) return { __buf: Buffer.from(v).toString('base64') }
    return v
  }), (_k, v) => {
    if (v && typeof v === 'object' && typeof v.__buf === 'string') return new Uint8Array(Buffer.from(v.__buf, 'base64'))
    return v
  })
  const mtype = getContentType(content)
  if (!mtype || !content[mtype]) return content
  const inner = content[mtype]
  if (mtype === 'conversation' && typeof inner === 'string') {
    if (!forceForward) return content
    const existingExt = content.extendedTextMessage && typeof content.extendedTextMessage === 'object' && !Array.isArray(content.extendedTextMessage)
      ? content.extendedTextMessage
      : {}
    const score = Number(existingExt?.contextInfo?.forwardingScore || 0)
    delete content.conversation
    content.extendedTextMessage = {
      ...existingExt,
      text: inner,
      contextInfo: {
        ...(existingExt.contextInfo || {}),
        isForwarded: true,
        forwardingScore: Math.max(1, score + 1)
      }
    }
    return content
  }
  if (!inner || typeof inner !== 'object' || Array.isArray(inner)) return content
  const score = Number(inner?.contextInfo?.forwardingScore || 0)
  if (forceForward || score > 0) {
    inner.contextInfo = {
      ...(inner.contextInfo || {}),
      isForwarded: true,
      forwardingScore: Math.max(1, score + (forceForward ? 1 : 0))
    }
  }
  return content
}

export function generateWAMessageFromContent(jid, message, options: any = {}) {
  const id = options.messageId || generateMessageID()
  const timestamp = options.timestamp
    ? Math.floor((options.timestamp instanceof Date ? options.timestamp.getTime() : Number(options.timestamp)) / 1000)
    : Math.floor(Date.now() / 1000)

  const cloned = message && typeof message === 'object' ? { ...message } : {}
  const mtype = getContentType(cloned)
  if (mtype && cloned[mtype] && typeof cloned[mtype] === 'object' && options.quoted) {
    const q = options.quoted
    const qKey = q.key || {}
    const quotedParticipant = qKey.participant || q.participant || q.sender || (qKey.fromMe ? options.userJid : qKey.remoteJid)
    const quotedMsg = q.message || (q.text ? { conversation: q.text } : undefined)
    cloned[mtype] = {
      ...cloned[mtype],
      contextInfo: {
        ...(cloned[mtype].contextInfo || {}),
        ...(qKey.id ? { stanzaId: qKey.id } : {}),
        ...(quotedParticipant ? { participant: quotedParticipant } : {}),
        ...(quotedMsg ? { quotedMessage: quotedMsg } : {})
      }
    }
  }

  return {
    key: {
      remoteJid: jid,
      fromMe: true,
      id,
      ...(options.participant ? { participant: options.participant } : {})
    },
    message: cloned,
    messageTimestamp: timestamp,
    status: 1
  }
}

export async function generateWAMessage(jid, content, options: any = {}) {
  const msgContent = await generateWAMessageContent(content, options)
  return generateWAMessageFromContent(jid, msgContent, options)
}

export function makeCacheableSignalKeyStore(keys) {
  return keys
}

export async function fetchLatestBaileysVersion() {
  try {
    const latest = await fetchLatestWaWebVersion()
    return {
      version: Array.isArray(latest.parts) ? [...latest.parts] : [2, 3000, 1055156383],
      isLatest: true
    }
  } catch {
    const parts = String(WA_VERSION || '2.3000.1055156383').split('.').map(Number)
    return {
      version: parts.length === 3 && parts.every(n => !Number.isNaN(n)) ? parts : [2, 3000, 1055156383],
      isLatest: false
    }
  }
}

let _sharedZapoStore = null
let _sharedSessionDir = './sessions'
const _authStateStoreMap = new WeakMap<object, any>()
const _authStateSessionMap = new WeakMap<object, string>()

function buildBaileysAuthState(zapoStore: any, sessionId = 'default') {
  const existingCreds = zapoStore.getCredentials(sessionId)
  const creds = {
    registered: Boolean(existingCreds?.meJid),
    me: existingCreds?.meJid
      ? {
          id: jidNormalizedUser(existingCreds.meJid),
          lid: existingCreds.meLid ? jidNormalizedUser(existingCreds.meLid) : undefined,
          name: existingCreds.pushName || existingCreds.name || ''
        }
      : undefined
  }

  const state = {
    creds,
    keys: {
      get: async () => ({}),
      set: async () => {}
    }
  }
  _authStateStoreMap.set(state, zapoStore)
  _authStateSessionMap.set(state, sessionId)

  return {
    state,
    saveCreds: async () => {
      await zapoStore.flush(sessionId).catch(() => {})
    },
    zapoStore
  }
}

export async function useMultiFileAuthState(sessionDir = './sessions', options: Record<string, any> = {}) {
  _sharedSessionDir = sessionDir
  const sessionId = String(options?.sessionId || 'default')
  const zapoStore = createZapoStore(sessionDir, options)
  _sharedZapoStore = zapoStore
  if (typeof zapoStore.init === 'function') {
    await zapoStore.init(sessionId)
  }
  return buildBaileysAuthState(zapoStore, sessionId)
}

export async function useSqliteAuthState(dbPath: any = './sessions/zapo-store.sqlite', options: Record<string, any> = {}) {
  const sessionId = String(options?.sessionId || 'default')
  const zapoStore = createZapoSqliteStore(dbPath, options)
  _sharedZapoStore = zapoStore
  if (typeof dbPath === 'string' && dbPath !== ':memory:') {
    _sharedSessionDir = zapoStore.sessionDir
  }
  await zapoStore.init(sessionId)
  return buildBaileysAuthState(zapoStore, sessionId)
}

function mapGroupMetadataToBaileys(meta) {
  if (!meta) return null
  const participants = (meta.participants || []).map((p) => {
    const isSuper = Boolean(p.isSuperAdmin || p.type === 'superadmin')
    const isAdmin = Boolean(isSuper || p.isAdmin || p.type === 'admin')
    const pnJid = p.phoneNumber || (p.jid && p.jid.endsWith('@s.whatsapp.net') ? p.jid : undefined)
    const lidJid = p.lid || (p.jid && p.jid.endsWith('@lid') ? p.jid : undefined)
    const primary = pnJid || p.jid || lidJid || ''
    return {
      id: primary,
      jid: pnJid || p.jid || primary,
      lid: lidJid || null,
      phoneNumber: pnJid || undefined,
      username: p.username || undefined,
      displayName: p.displayName || undefined,
      admin: isSuper ? 'superadmin' : (isAdmin ? 'admin' : null)
    }
  })

  return {
    id: meta.jid,
    subject: meta.subject || '',
    subjectOwner: meta.subjectOwner || undefined,
    subjectTime: meta.subjectTime || undefined,
    owner: meta.owner || undefined,
    ownerPn: meta.ownerPhoneNumber || undefined,
    creation: meta.creation || undefined,
    desc: meta.desc || '',
    descId: meta.descId || undefined,
    descOwner: meta.descOwner || undefined,
    descTime: meta.descTime || undefined,
    restrict: Boolean(meta.restrict),
    announce: Boolean(meta.announce),
    ephemeralDuration: meta.ephemeral || undefined,
    size: meta.size ?? participants.length,
    addressingMode: meta.addressingMode || undefined,
    joinApprovalMode: Boolean(meta.membershipApprovalEnabled),
    memberAddMode: meta.memberAddMode === 'all_member_add',
    linkedParent: meta.linkedParentJid || undefined,
    isCommunity: Boolean(meta.isParentGroup),
    isCommunityAnnounce: Boolean(meta.defaultSubgroup && meta.linkedParentJid),
    participants
  }
}

function normalizeNewsletterJid(jid: any): string {
  const raw = String(jid || '').trim()
  if (!raw) return ''
  if (raw.includes('@')) return raw
  return `${raw}@newsletter`
}

function extractNewsletterInviteCode(input: any): string {
  const raw = String(input || '').trim()
  if (!raw) return ''
  const match = raw.match(/(?:https?:\/\/)?(?:www\.)?whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i)
  return match ? match[1] : raw
}

function mapBusinessProfileToBaileys(profile: any): any {
  if (!profile || typeof profile !== 'object') return null
  const websites = Array.isArray(profile.websites)
    ? profile.websites.map((w: any) => (typeof w === 'string' ? w : w?.url)).filter(Boolean)
    : (Array.isArray(profile.website) ? profile.website.filter(Boolean) : [])
  const categories = Array.isArray(profile.categories) ? profile.categories : []
  const hours = profile.businessHours || profile.business_hours
  const configSrc = Array.isArray(hours?.config)
    ? hours.config
    : (Array.isArray(hours?.business_config) ? hours.business_config : [])
  const businessConfig = configSrc.map((c: any) => ({
    day_of_week: c?.dayOfWeek ?? c?.day_of_week,
    mode: c?.mode,
    ...(c?.openTime !== undefined ? { open_time: String(c.openTime) } : (c?.open_time !== undefined ? { open_time: String(c.open_time) } : {})),
    ...(c?.closeTime !== undefined ? { close_time: String(c.closeTime) } : (c?.close_time !== undefined ? { close_time: String(c.close_time) } : {}))
  }))
  return {
    wid: profile.jid || profile.wid || '',
    address: profile.address,
    description: profile.description ?? '',
    website: websites,
    email: profile.email,
    category: categories[0]?.name ?? profile.category,
    business_hours: {
      timezone: hours?.timezone,
      business_config: businessConfig
    },
    ...(profile.tag !== undefined ? { tag: profile.tag } : {}),
    ...(categories.length ? { categories } : {}),
    ...(profile.latitude !== undefined ? { latitude: profile.latitude } : {}),
    ...(profile.longitude !== undefined ? { longitude: profile.longitude } : {}),
    ...(profile.profileOptions !== undefined ? { profile_options: profile.profileOptions } : {})
  }
}

function buildNewsletterPicObject(pic: any): any {
  if (!pic) return undefined
  const directPath = pic.directPath
  const url = directPath
    ? (directPath.startsWith('http') ? directPath : `https://mmg.whatsapp.net${directPath}`)
    : undefined
  return {
    id: pic.id,
    direct_path: directPath,
    directPath,
    ...(url ? { url } : {})
  }
}

function mapNewsletterMetadataToBaileys(meta: any): any {
  if (!meta) return null
  const picture = buildNewsletterPicObject(meta.picture)
  const preview = buildNewsletterPicObject(meta.preview)
  return {
    id: meta.jid,
    state: { type: meta.state || 'ACTIVE' },
    thread_metadata: {
      ...(meta.creationTime !== undefined ? { creation_time: String(meta.creationTime) } : {}),
      ...(meta.name !== undefined ? {
        name: {
          text: meta.name,
          ...(meta.nameUpdateTime !== undefined ? { update_time: String(meta.nameUpdateTime) } : {})
        }
      } : {}),
      ...(meta.description !== undefined ? {
        description: {
          text: meta.description,
          ...(meta.descriptionUpdateTime !== undefined ? { update_time: String(meta.descriptionUpdateTime) } : {})
        }
      } : {}),
      ...(meta.invite !== undefined ? { invite: meta.invite } : {}),
      ...(meta.handle !== undefined ? { handle: meta.handle } : {}),
      ...(meta.subscribersCount !== undefined ? { subscribers_count: String(meta.subscribersCount) } : {}),
      ...(meta.verification !== undefined ? { verification: meta.verification } : {}),
      ...(picture ? { picture } : {}),
      ...(preview ? { preview } : {})
    },
    viewer_metadata: {
      ...(meta.viewerRole !== undefined ? { role: meta.viewerRole } : {}),
      ...(meta.mutedFollower !== undefined ? { mute: meta.mutedFollower ? 'ON' : 'OFF' } : {}),
      ...(meta.mutedAdmin !== undefined ? { mutedAdmin: meta.mutedAdmin } : {}),
      ...(meta.mutedFollower !== undefined ? { mutedFollower: meta.mutedFollower } : {})
    },
    jid: meta.jid,
    name: meta.name,
    description: meta.description,
    invite: meta.invite,
    handle: meta.handle,
    subscribers: meta.subscribersCount,
    verification: meta.verification,
    role: meta.viewerRole,
    ...(picture ? { picture } : {}),
    ...(preview ? { preview } : {})
  }
}

function resolveNewsletterServerId(targetKey: any): number | null {
  const candidates = [targetKey?.serverId, targetKey?.server_id]
  for (const c of candidates) {
    if (c !== undefined && c !== null && c !== '') {
      const n = Number(c)
      if (Number.isFinite(n) && n > 0) return Math.floor(n)
    }
  }
  const rawId = targetKey?.id !== undefined ? String(targetKey.id).trim() : ''
  if (/^\d+$/.test(rawId)) return Number(rawId)
  return null
}

const LEGACY_NEWSLETTER_METADATA_QUERY_IDS = ['6563316087068696', '6620195908089573']
const ZAPO_FETCH_NEWSLETTER_DOC_ID = '27456920720571478'

const argoStr = (key = 'String') => ({ type: 'BLOCK' as const, key, dedupe: true, of: { type: 'STRING' as const } })
const argoNull = (of: any) => ({ type: 'NULLABLE' as const, of })
const argoField = (name: string, of: any, omittable = false) => ({ name, of, omittable })
const argoRec = (fields: any[]) => ({ type: 'RECORD' as const, fields })
const argoNewsletterPicWire = () => argoNull(argoRec([
  argoField('id', argoNull(argoStr('ID'))),
  argoField('type', argoNull(argoStr('XWA2PictureType'))),
  argoField('direct_path', argoNull(argoStr()))
]))
const argoNewsletterTextWire = () => argoNull(argoRec([
  argoField('id', argoNull(argoStr('ID'))),
  argoField('text', argoNull(argoStr())),
  argoField('update_time', argoNull(argoStr()))
]))

// Verified against real 562B format="argo" (flags=0x04) FetchNewsletter response from docId 27456920720571478.
export const FETCH_NEWSLETTER_ARGO_WIRE: any = argoRec([
  argoField('data', argoNull(argoRec([
    argoField('xwa2_newsletter', argoNull(argoRec([
      argoField('id', argoStr('ID')),
      argoField('state', argoNull(argoRec([
        argoField('type', argoNull(argoStr('XWA2NewsletterStateType')))
      ]))),
      argoField('thread_metadata', argoNull(argoRec([
        argoField('creation_time', argoNull(argoStr()), true),
        argoField('name', argoNewsletterTextWire()),
        argoField('picture', argoNewsletterPicWire(), true),
        argoField('preview', argoNewsletterPicWire()),
        argoField('description', argoNewsletterTextWire()),
        argoField('invite', argoNull(argoStr())),
        argoField('handle', argoNull(argoStr())),
        argoField('subscribers_count', argoNull(argoStr())),
        argoField('verification', argoNull(argoStr('XWA2NewsletterVerificationState'))),
        argoField('settings', argoNull(argoRec([
          argoField('reaction_codes', argoNull(argoRec([
            argoField('value', argoNull(argoStr('XWA2NewsletterReactionCodesSettingValue')))
          ])))
        ]))),
        argoField('wamo_sub', argoNull(argoRec([
          argoField('plan_id', argoNull(argoStr()))
        ])), true),
        argoField('pinned_messages', argoNull({
          type: 'ARRAY',
          of: argoRec([
            argoField('message_id', argoNull(argoStr('ID'))),
            argoField('expiry_ts', argoNull(argoStr()))
          ])
        }), true)
      ]))),
      argoField('viewer_metadata', argoNull(argoRec([
        argoField('role', argoNull(argoStr('XWA2NewsletterRole'))),
        argoField('settings', argoNull({
          type: 'ARRAY',
          of: argoRec([
            argoField('type', argoNull(argoStr('XWA2NewsletterMuteSettingType'))),
            argoField('value', argoNull(argoStr('XWA2NewsletterMuteSettingValue')))
          ])
        })),
        argoField('wamo_sub_status', argoNull(argoStr('XWA2NewsletterWamoSubStatus')), true)
      ])), true),
      argoField('status_metadata', argoNull(argoRec([
        argoField('last_status_sent_time', argoNull(argoStr())),
        argoField('last_status_server_id', argoNull(argoStr()))
      ])), true)
    ])))
  ]))),
  argoField('errors', argoNull({ type: 'ARRAY', of: { type: 'ERROR' } }), true),
  argoField('extensions', { type: 'EXTENSIONS' }, true)
])

if (typeof registerMexArgoWireType === 'function') {
  registerMexArgoWireType('FetchNewsletter', FETCH_NEWSLETTER_ARGO_WIRE)
}

function isMissingMexArgoWireError(err: any): boolean {
  const msg = String(err?.message || err || '')
  return /argo response has no known wire type|mex\/FetchNewsletter argo decode failed/i.test(msg)
}

function nodeContentToUint8(content: any): Uint8Array {
  if (content instanceof Uint8Array) return content
  if (Buffer.isBuffer(content)) return new Uint8Array(content.buffer, content.byteOffset, content.byteLength)
  if (typeof content === 'string') return new Uint8Array(Buffer.from(content, 'utf8'))
  return new Uint8Array(0)
}

function findStanzaChild(node: any, tag: string): any {
  const content = node?.content
  if (!Array.isArray(content)) return undefined
  for (let i = 0; i < content.length; i++) {
    if (content[i]?.tag === tag) return content[i]
  }
  return undefined
}

function decodeSelfDescribingMexArgo(bytes: Uint8Array): { data: any; errors: any[] } | null {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) return null
  const flags = bytes[0]
  const inlineEverything = (flags & 0x01) !== 0
  const selfDescribing = (flags & 0x02) !== 0
  const nullTerminatedStrings = (flags & 0x10) !== 0
  const noDeduplication = (flags & 0x20) !== 0
  const hasUserFlags = (flags & 0x40) !== 0
  const headerContinuation = (flags & 0x80) !== 0
  if (!selfDescribing || headerContinuation) return null

  const td = new TextDecoder()
  const makeReader = (buf: Uint8Array, start = 0) => {
    let pos = start
    let view: DataView | null = null
    return {
      get pos() { return pos },
      get end() { return buf.length },
      byte() {
        if (pos >= buf.length) throw new Error('mex argo: reader out of bounds')
        return buf[pos++]
      },
      take(len: number) {
        if (len < 0 || pos + len > buf.length) throw new Error('mex argo: reader out of bounds')
        const sub = buf.subarray(pos, pos + len)
        pos += len
        return sub
      },
      uvarint() {
        let value = 0
        let scale = 1
        let b = 0
        do {
          if (pos >= buf.length) throw new Error('mex argo: reader out of bounds')
          b = buf[pos++]
          value += (b & 0x7f) * scale
          scale *= 128
        } while (b & 0x80)
        return value
      },
      label() {
        const z = this.uvarint()
        return z % 2 === 0 ? z / 2 : -((z + 1) / 2)
      },
      float64() {
        if (pos + 8 > buf.length) throw new Error('mex argo: reader out of bounds')
        if (!view) view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
        const v = view.getFloat64(pos, true)
        pos += 8
        return v
      }
    }
  }

  const rootReader = makeReader(bytes, 1)
  if (hasUserFlags) {
    let more = true
    while (more) more = (rootReader.byte() & 1) === 1
  }

  let core: ReturnType<typeof makeReader>
  let slices: Uint8Array[] = []
  if (inlineEverything) {
    core = rootReader
  } else {
    const segments: Uint8Array[] = []
    while (rootReader.pos < rootReader.end) {
      segments.push(rootReader.take(rootReader.label()))
    }
    if (!segments.length) throw new Error('mex argo: missing core segment')
    core = makeReader(segments[segments.length - 1])
    slices = segments.slice(0, -1)
  }

  const blocks = new Map<string, { reader: ReturnType<typeof makeReader>; dedupe: boolean; seen: Array<string | Uint8Array> }>()
  let nextSlice = 0
  const useBlock = (key: string, dedupe: boolean) => {
    const existing = blocks.get(key)
    if (existing) return existing
    let reader: ReturnType<typeof makeReader>
    if (inlineEverything) {
      reader = core
    } else {
      if (nextSlice >= slices.length) throw new Error(`mex argo: block '${key}' has no payload slice left`)
      reader = makeReader(slices[nextSlice++])
    }
    const block = { reader, dedupe: dedupe && !noDeduplication, seen: [] as Array<string | Uint8Array> }
    blocks.set(key, block)
    return block
  }
  const readBlockBytes = (block: { reader: ReturnType<typeof makeReader>; dedupe: boolean; seen: Array<string | Uint8Array> }) => {
    const label = core.label()
    if (block.dedupe && label < -3) {
      const prev = block.seen[-label - 4]
      if (prev === undefined || typeof prev === 'string') throw new Error('mex argo: invalid bytes backreference')
      return prev
    }
    const val = block.reader.take(label)
    if (block.dedupe) block.seen.push(val)
    return val
  }
  const readBlockString = (block: { reader: ReturnType<typeof makeReader>; dedupe: boolean; seen: Array<string | Uint8Array> }) => {
    const label = core.label()
    if (block.dedupe && label < -3) {
      const prev = block.seen[-label - 4]
      if (prev === undefined || typeof prev !== 'string') throw new Error('mex argo: invalid string backreference')
      return prev
    }
    const val = td.decode(block.reader.take(label))
    if (nullTerminatedStrings && block.reader.byte() !== 0) throw new Error('mex argo: missing string terminator')
    if (block.dedupe) block.seen.push(val)
    return val
  }
  const readDesc = (): any => {
    const marker = core.label()
    switch (marker) {
      case -1: return null
      case 0: return false
      case 1: return true
      case 2: {
        const len = core.label()
        const blk = useBlock('String', true)
        const obj: Record<string, any> = {}
        for (let i = 0; i < len; i++) obj[readBlockString(blk)] = readDesc()
        return obj
      }
      case 3: {
        const len = core.label()
        const arr = new Array(len)
        for (let i = 0; i < len; i++) arr[i] = readDesc()
        return arr
      }
      case 4: return readBlockString(useBlock('String', true))
      case 5: return readBlockBytes(useBlock('Bytes', true))
      case 6: return useBlock('Int', false).reader.label()
      case 7: return useBlock('Float', false).reader.float64()
      default: throw new Error(`mex argo: unknown self-describing marker ${marker}`)
    }
  }

  const decoded = readDesc()
  if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) {
    return {
      data: 'data' in decoded ? decoded.data : decoded,
      errors: Array.isArray(decoded.errors) ? decoded.errors : []
    }
  }
  return { data: decoded, errors: [] }
}

function parseRawNewsletterEnvelope(envelope: any): any {
  if (!envelope || typeof envelope !== 'object') return null
  const meta = envelope.thread_metadata
  const viewer = envelope.viewer_metadata
  const name = meta?.name
  const description = meta?.description
  const toNum = (v: any): number | undefined => {
    if (v === undefined || v === null || v === '') return undefined
    const n = Number(v)
    return Number.isFinite(n) ? n : undefined
  }
  const parsePic = (raw: any) => {
    if (!raw || (!raw.id && !raw.direct_path)) return undefined
    return { id: raw.id, directPath: raw.direct_path }
  }
  let mutedAdmin: boolean | undefined
  let mutedFollower: boolean | undefined
  for (const setting of viewer?.settings || []) {
    if (setting?.type === 'MUTE_ADMIN_ACTIVITY') mutedAdmin = setting.value === 'ON'
    else if (setting?.type === 'MUTE_FOLLOWER_ACTIVITY') mutedFollower = setting.value === 'ON'
  }
  if (mutedFollower === undefined && typeof viewer?.mute === 'string') {
    mutedFollower = viewer.mute.toUpperCase() === 'ON'
  }
  return {
    jid: envelope.id || '',
    state: envelope.state?.type || 'ACTIVE',
    creationTime: toNum(meta?.creation_time),
    name: name?.text,
    nameUpdateTime: toNum(name?.update_time),
    description: description?.text,
    descriptionUpdateTime: toNum(description?.update_time),
    picture: parsePic(meta?.picture),
    preview: parsePic(meta?.preview),
    invite: meta?.invite,
    handle: meta?.handle,
    subscribersCount: toNum(meta?.subscribers_count),
    verification: meta?.verification,
    viewerRole: viewer?.role,
    mutedAdmin,
    mutedFollower
  }
}

const NEWSLETTER_DISALLOWED_CONTEXT_KEYS = [
  'mentionedJids',
  'mentionedJid',
  'isSpoiler',
  'expiration',
  'expirationSeconds',
  'ephemeralSettingTimestamp',
  'disappearingMode',
  'disappearingModeInitiator',
  'disappearingModeTrigger',
  'groupSubject',
  'parentGroupJid'
]

function deleteDisallowedNewsletterContextKeys(obj: Record<string, any>): void {
  for (const key of NEWSLETTER_DISALLOWED_CONTEXT_KEYS) {
    delete obj[key]
  }
}

function stripNewsletterContextInfo(ctx: any): any {
  if (!ctx || typeof ctx !== 'object') return undefined
  const clean: Record<string, any> = { ...ctx }
  deleteDisallowedNewsletterContextKeys(clean)
  if (clean.raw && typeof clean.raw === 'object' && !Array.isArray(clean.raw)) {
    const cleanRaw: Record<string, any> = { ...clean.raw }
    deleteDisallowedNewsletterContextKeys(cleanRaw)
    if (Object.keys(cleanRaw).length > 0) {
      clean.raw = cleanRaw
    } else {
      delete clean.raw
    }
  }
  return Object.keys(clean).length > 0 ? clean : undefined
}

function mergeNewsletterQuoteContext(contextInfo: any, quote: any, targetJid: string): any {
  const merged: Record<string, any> = contextInfo && typeof contextInfo === 'object' ? { ...contextInfo } : {}
  if (merged.raw && typeof merged.raw === 'object' && !Array.isArray(merged.raw)) {
    merged.raw = { ...merged.raw }
  }
  if (quote?.key?.id) {
    merged.quotedMessageId = quote.key.id
    if (merged.raw) merged.raw.stanzaId = quote.key.id
    if (quote.key.participant) {
      merged.quotedParticipant = quote.key.participant
      if (merged.raw) merged.raw.participant = quote.key.participant
    }
    if (quote.key.remoteJid && quote.key.remoteJid !== targetJid) {
      merged.quotedRemoteJid = quote.key.remoteJid
      if (merged.raw) merged.raw.remoteJid = quote.key.remoteJid
    }
    if (quote.message) {
      merged.quotedMessage = quote.message
      if (merged.raw) merged.raw.quotedMessage = quote.message
    }
  }
  return Object.keys(merged).length > 0 ? merged : undefined
}

function hasNewsletterQuoteFields(sendOpts: any): boolean {
  if (!sendOpts || typeof sendOpts !== 'object') return false
  if (sendOpts.quote?.key?.id) return true
  const ctx = sendOpts.contextInfo
  if (!ctx || typeof ctx !== 'object') return false
  return Boolean(
    ctx.quotedMessageId ||
    ctx.quotedMessage ||
    ctx.raw?.stanzaId ||
    ctx.raw?.quotedMessage
  )
}

function stripNewsletterMessageContextInfo(msg: any, seen = new WeakSet()): any {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg instanceof Uint8Array || Buffer.isBuffer(msg)) {
    return msg
  }
  if (seen.has(msg)) return msg
  seen.add(msg)
  const out: Record<string, any> = {}
  for (const [key, val] of Object.entries(msg)) {
    if (key === 'contextInfo') {
      const cleaned = stripNewsletterContextInfo(val)
      if (cleaned) out.contextInfo = cleaned
    } else if (val && typeof val === 'object' && !Array.isArray(val) && !(val instanceof Uint8Array) && !Buffer.isBuffer(val)) {
      out[key] = stripNewsletterMessageContextInfo(val, seen)
    } else {
      out[key] = val
    }
  }
  return out
}

function mapDisconnectCode(reason, code, isLogout) {
  if (isLogout) return DisconnectReason.loggedOut
  if (reason === WA_DISCONNECT_REASONS.STREAM_ERROR_REPLACED) return DisconnectReason.connectionReplaced
  if (reason === WA_DISCONNECT_REASONS.FAILURE_NOT_AUTHORIZED || reason === WA_DISCONNECT_REASONS.STREAM_ERROR_DEVICE_REMOVED) {
    return DisconnectReason.loggedOut
  }
  if (reason === WA_DISCONNECT_REASONS.FAILURE_BANNED || reason === WA_DISCONNECT_REASONS.FAILURE_LOCKED) {
    return DisconnectReason.forbidden
  }
  if (reason === WA_DISCONNECT_REASONS.FAILURE_SERVICE_UNAVAILABLE) return DisconnectReason.unavailableService
  if (typeof code === 'number') return code
  return DisconnectReason.connectionClosed
}

function buildQuoteOption(quoted) {
  if (!quoted) return undefined
  if (quoted.key && quoted.key.id) {
    return {
      key: {
        remoteJid: quoted.key.remoteJid || quoted.chat || '',
        id: quoted.key.id,
        fromMe: Boolean(quoted.key.fromMe),
        ...(quoted.key.participant ? { participant: quoted.key.participant } : {})
      },
      message: quoted.message
    }
  }
  return undefined
}

function buildContextInfoFromOptions(content, options) {
  const ctx: Record<string, any> = {}
  const srcCtx = content?.contextInfo || options?.contextInfo
  if (srcCtx && typeof srcCtx === 'object') {
    if (srcCtx.stanzaId) ctx.quotedMessageId = srcCtx.stanzaId
    if (srcCtx.participant) ctx.quotedParticipant = srcCtx.participant
    if (srcCtx.remoteJid) ctx.quotedRemoteJid = srcCtx.remoteJid
    if (srcCtx.quotedMessage) ctx.quotedMessage = srcCtx.quotedMessage
    if (srcCtx.isForwarded) ctx.isForwarded = Boolean(srcCtx.isForwarded)
    if (srcCtx.forwardingScore) ctx.forwardingScore = Number(srcCtx.forwardingScore)
    if (Array.isArray(srcCtx.mentionedJid)) ctx.mentionedJids = srcCtx.mentionedJid
    if (Array.isArray(srcCtx.mentionedJids)) ctx.mentionedJids = srcCtx.mentionedJids
    if (srcCtx.expiration) ctx.expirationSeconds = Number(srcCtx.expiration)
    ctx.raw = { ...srcCtx }
  }
  const explicitMentions = Array.isArray(content?.mentions) && content.mentions.length
    ? content.mentions
    : (Array.isArray(options?.mentions) && options.mentions.length ? options.mentions : null)
  if (explicitMentions) {
    ctx.mentionedJids = explicitMentions
    if (ctx.raw) {
      ctx.raw.mentionedJid = [...explicitMentions]
    }
  }
  return Object.keys(ctx).length ? ctx : undefined
}

const BUTTON_CONTENT_KEYS = [
  'interactiveMessage',
  'buttonsMessage',
  'listMessage',
  'templateMessage',
  'interactiveResponseMessage',
  'buttonsResponseMessage',
  'listResponseMessage',
  'templateButtonReplyMessage'
]

function isButtonContentObject(msg: any): boolean {
  if (!msg || typeof msg !== 'object') return false
  return BUTTON_CONTENT_KEYS.some((k) => msg[k] !== undefined && msg[k] !== null)
}

function normalizeNativeFlowMessage(interactiveMsg: any): any {
  if (!interactiveMsg || typeof interactiveMsg !== 'object' || !interactiveMsg.nativeFlowMessage) {
    return interactiveMsg
  }
  const nf = interactiveMsg.nativeFlowMessage
  const normalizedButtons = Array.isArray(nf.buttons)
    ? nf.buttons.map((btn: any) => {
        if (!btn || typeof btn !== 'object') return btn
        const params = btn.buttonParamsJson
        return {
          ...btn,
          buttonParamsJson:
            typeof params === 'string'
              ? params
              : params !== undefined && params !== null
                ? JSON.stringify(params)
                : '{}'
        }
      })
    : nf.buttons
  return {
    ...interactiveMsg,
    nativeFlowMessage: {
      ...nf,
      ...(normalizedButtons !== undefined ? { buttons: normalizedButtons } : {}),
      messageParamsJson: typeof nf.messageParamsJson === 'string' ? nf.messageParamsJson : '',
      messageVersion: nf.messageVersion !== undefined ? Number(nf.messageVersion) : 1
    }
  }
}

function normalizeGroupInviteMessage(message: any) {
  if (!message || typeof message !== 'object' || !message.groupInviteMessage || typeof message.groupInviteMessage !== 'object') {
    return message
  }
  const inv = { ...message.groupInviteMessage }
  if (inv.groupJid !== undefined && inv.groupJid !== null) {
    inv.groupJid = String(inv.groupJid).trim()
  }
  if (inv.inviteCode !== undefined && inv.inviteCode !== null) {
    inv.inviteCode = String(inv.inviteCode).trim()
  }
  if (inv.groupName === null) {
    delete inv.groupName
  } else if (inv.groupName !== undefined) {
    inv.groupName = String(inv.groupName)
  }
  if (inv.caption !== undefined && inv.caption !== null) {
    inv.caption = String(inv.caption)
  }
  if (inv.inviteExpiration !== undefined && inv.inviteExpiration !== null) {
    if (typeof inv.inviteExpiration === 'object') {
      const low = Number(inv.inviteExpiration.low)
      const high = Number(inv.inviteExpiration.high || 0)
      if (Number.isFinite(low) && Number.isFinite(high)) {
        if (high === 0 && (low > 0xffffffff || low < -0x80000000)) {
          inv.inviteExpiration = Math.floor(low)
        } else {
          inv.inviteExpiration = {
            low: low >>> 0 === low ? low : (low | 0),
            high: high | 0,
            unsigned: Boolean(inv.inviteExpiration.unsigned)
          }
        }
      } else {
        delete inv.inviteExpiration
      }
    } else if (typeof inv.inviteExpiration === 'bigint') {
      inv.inviteExpiration = Number(inv.inviteExpiration)
    } else {
      const n = Number(inv.inviteExpiration)
      if (Number.isFinite(n)) inv.inviteExpiration = Math.floor(n)
      else delete inv.inviteExpiration
    }
  }
  if (inv.jpegThumbnail !== undefined && inv.jpegThumbnail !== null) {
    if (typeof inv.jpegThumbnail === 'string') {
      const clean = inv.jpegThumbnail.startsWith('data:')
        ? (inv.jpegThumbnail.split(',')[1] || '')
        : inv.jpegThumbnail
      inv.jpegThumbnail = clean ? ensureUint8(Buffer.from(clean, 'base64')) : undefined
    } else if (Buffer.isBuffer(inv.jpegThumbnail) || inv.jpegThumbnail instanceof Uint8Array || ArrayBuffer.isView(inv.jpegThumbnail)) {
      inv.jpegThumbnail = ensureUint8(inv.jpegThumbnail)
    }
    if (!inv.jpegThumbnail || inv.jpegThumbnail.length === 0) delete inv.jpegThumbnail
  }
  return { ...message, groupInviteMessage: inv }
}

function isQueryTimeoutError(err: any) {
  return Boolean(err && /query timeout/i.test(String(err.message || err)))
}

function isClientDisconnectedError(err: any) {
  return Boolean(err && /client is not connected|not connected|connection closed|socket closed/i.test(String(err.message || err)))
}

function unwrapButtonEnvelope(message: any): any {
  if (!message || typeof message !== 'object') return message
  let current = message
  let outerCtxInfo = current.messageContextInfo
  for (let i = 0; i < 4; i++) {
    const env =
      current.viewOnceMessage?.message ||
      current.viewOnceMessageV2?.message ||
      current.viewOnceMessageV2Extension?.message
    if (!env || typeof env !== 'object' || !isButtonContentObject(env)) break
    outerCtxInfo = {
      ...(outerCtxInfo || {}),
      ...(env.messageContextInfo || {})
    }
    current = env
  }
  const out = current === message ? { ...message } : { ...current }
  if (current !== message && outerCtxInfo && Object.keys(outerCtxInfo).length > 0) {
    out.messageContextInfo = outerCtxInfo
  }
  if (out.interactiveMessage?.nativeFlowMessage) {
    out.interactiveMessage = normalizeNativeFlowMessage(out.interactiveMessage)
  }
  if (out === message || (current === message && !out.interactiveMessage?.nativeFlowMessage)) {
    return message
  }
  return out
}

function sanitizeAdditionalNodesForMessage(to: string, message: any, additionalNodes: any): any[] {
  const isGroup = isGroupJid(to)
  const inner: any = unwrapMessage(message) || {}
  const zapoAutoAddsBiz = Boolean(
    inner.listMessage ||
    inner.buttonsMessage ||
    inner.interactiveMessage?.nativeFlowMessage
  )
  const zapoAutoAddsMeta = Boolean(
    inner.pollCreationMessage ||
    inner.pollCreationMessageV2 ||
    inner.pollCreationMessageV3 ||
    inner.pollCreationMessageV5 ||
    inner.pollCreationMessageV6 ||
    inner.pollUpdateMessage ||
    inner.eventMessage ||
    inner.encEventResponseMessage ||
    message?.viewOnceMessage ||
    message?.viewOnceMessageV2
  )
  const needsFallbackBiz = Boolean(!zapoAutoAddsBiz && inner.interactiveMessage)

  const out: any[] = []
  let hasBiz = false
  let hasMeta = false
  let hasBot = false

  if (Array.isArray(additionalNodes)) {
    for (const node of additionalNodes) {
      if (!node || typeof node !== 'object' || typeof node.tag !== 'string') continue
      if (node.tag === 'biz') {
        if (zapoAutoAddsBiz || hasBiz) continue
        hasBiz = true
      } else if (node.tag === 'meta') {
        if (zapoAutoAddsMeta || hasMeta) continue
        hasMeta = true
      } else if (node.tag === 'bot') {
        if (isGroup || hasBot) continue
        hasBot = true
      }
      out.push({
        tag: node.tag,
        attrs: node.attrs && typeof node.attrs === 'object' ? { ...node.attrs } : {},
        content: node.content
      })
    }
  }

  if (needsFallbackBiz && !hasBiz) {
    out.push({
      tag: 'biz',
      attrs: {},
      content: [
        {
          tag: 'interactive',
          attrs: { type: 'native_flow', v: '1' },
          content: [
            {
              tag: 'native_flow',
              attrs: { v: '9', name: 'mixed' },
              content: undefined
            }
          ]
        }
      ]
    })
  }

  return out
}

function normalizeSectionsList(sections: any[]): any[] {
  return sections.map((sec: any) => ({
    title: sec.title || '',
    ...(sec.highlight_label ? { highlight_label: sec.highlight_label } : {}),
    rows: Array.isArray(sec.rows)
      ? sec.rows.map((r: any) => ({
          ...(r.header ? { header: String(r.header) } : {}),
          title: String(r.title || ''),
          ...(r.description ? { description: String(r.description) } : {}),
          id: String(r.id ?? r.rowId ?? r.title ?? '')
        }))
      : []
  }))
}

function buildNativeFlowButtonsFromContent(content: any): any[] {
  const buttons: any[] = []
  if (Array.isArray(content.nativeFlow)) {
    for (const btn of content.nativeFlow) {
      if (!btn || typeof btn !== 'object') continue
      if (btn.name && btn.buttonParamsJson !== undefined) {
        const params = btn.buttonParamsJson
        buttons.push({
          name: String(btn.name),
          buttonParamsJson:
            typeof params === 'string'
              ? params
              : params !== undefined && params !== null
                ? JSON.stringify(params)
                : '{}'
        })
      } else if (Array.isArray(btn.sections) && btn.sections.length > 0) {
        buttons.push({
          name: 'single_select',
          buttonParamsJson: JSON.stringify({
            title: String(btn.text ?? btn.title ?? btn.displayText ?? content.buttonText ?? 'Menu'),
            sections: normalizeSectionsList(btn.sections)
          })
        })
      } else if (btn.url) {
        buttons.push({
          name: 'cta_url',
          buttonParamsJson: JSON.stringify({
            display_text: String(btn.text ?? btn.displayText ?? ''),
            url: String(btn.url),
            merchant_url: String(btn.merchant_url ?? btn.url)
          })
        })
      } else if (btn.copy !== undefined || btn.copy_code !== undefined || btn.copyCode !== undefined) {
        const copyCode = String(btn.copy_code ?? btn.copyCode ?? btn.copy ?? '')
        buttons.push({
          name: 'cta_copy',
          buttonParamsJson: JSON.stringify({
            display_text: String(btn.text ?? btn.displayText ?? ''),
            ...(btn.id !== undefined ? { id: String(btn.id) } : {}),
            copy_code: copyCode
          })
        })
      } else if (btn.phone !== undefined || btn.phoneNumber !== undefined || btn.phone_number !== undefined) {
        buttons.push({
          name: 'cta_call',
          buttonParamsJson: JSON.stringify({
            display_text: String(btn.text ?? btn.displayText ?? ''),
            phone_number: String(btn.phone_number ?? btn.phoneNumber ?? btn.phone ?? '')
          })
        })
      } else if (btn.id !== undefined || btn.text !== undefined || btn.displayText !== undefined) {
        const displayText = String(btn.text ?? btn.displayText ?? btn.id ?? '')
        buttons.push({
          name: 'quick_reply',
          buttonParamsJson: JSON.stringify({
            display_text: displayText,
            id: String(btn.id ?? displayText)
          })
        })
      }
    }
  }
  if (Array.isArray(content.interactiveButtons)) {
    for (const btn of content.interactiveButtons) {
      if (!btn || typeof btn !== 'object') continue
      const params = btn.buttonParamsJson
      buttons.push({
        name: String(btn.name || 'quick_reply'),
        buttonParamsJson:
          typeof params === 'string'
            ? params
            : params !== undefined && params !== null
              ? JSON.stringify(params)
              : '{}'
      })
    }
  }
  if (Array.isArray(content.buttons)) {
    for (const btn of content.buttons) {
      if (!btn || typeof btn !== 'object') continue
      if (btn.name && btn.buttonParamsJson !== undefined) {
        buttons.push({
          name: String(btn.name),
          buttonParamsJson:
            typeof btn.buttonParamsJson === 'string'
              ? btn.buttonParamsJson
              : JSON.stringify(btn.buttonParamsJson)
        })
      } else {
        const displayText = btn.buttonText?.displayText ?? btn.displayText ?? btn.text ?? ''
        const id = btn.buttonId ?? btn.id ?? displayText
        buttons.push({
          name: 'quick_reply',
          buttonParamsJson: JSON.stringify({
            display_text: String(displayText),
            id: String(id)
          })
        })
      }
    }
  }
  if (Array.isArray(content.templateButtons)) {
    for (const btn of content.templateButtons) {
      if (!btn || typeof btn !== 'object') continue
      if (btn.urlButton) {
        buttons.push({
          name: 'cta_url',
          buttonParamsJson: JSON.stringify({
            display_text: String(btn.urlButton.displayText || ''),
            url: String(btn.urlButton.url || ''),
            merchant_url: String(btn.urlButton.url || '')
          })
        })
      } else if (btn.callButton) {
        buttons.push({
          name: 'cta_call',
          buttonParamsJson: JSON.stringify({
            display_text: String(btn.callButton.displayText || ''),
            phone_number: String(btn.callButton.phoneNumber || '')
          })
        })
      } else if (btn.quickReplyButton) {
        buttons.push({
          name: 'quick_reply',
          buttonParamsJson: JSON.stringify({
            display_text: String(btn.quickReplyButton.displayText || ''),
            id: String(btn.quickReplyButton.id || '')
          })
        })
      }
    }
  }
  if (Array.isArray(content.sections) && content.sections.length > 0) {
    buttons.push({
      name: 'single_select',
      buttonParamsJson: JSON.stringify({
        title: String(content.buttonText || 'Menu'),
        sections: normalizeSectionsList(content.sections)
      })
    })
  }
  return buttons
}

function buildStubMessageFromGroupEvent(event) {
  const action = event.action
  const groupJid = event.groupJid || event.chatJid
  const authorJid = event.authorJid
  if (!groupJid) return null

  const pJids = (event.participants || []).map(p => p.phoneJid || p.jid || p.lidJid).filter(Boolean)
  let stubType = null
  let stubParams = []

  if (action === 'add' || action === 'invite') {
    stubType = WAMessageStubType.GROUP_PARTICIPANT_ADD
    stubParams = pJids
  } else if (action === 'remove') {
    stubType = WAMessageStubType.GROUP_PARTICIPANT_REMOVE
    stubParams = pJids
  } else if (action === 'promote') {
    stubType = WAMessageStubType.GROUP_PARTICIPANT_PROMOTE
    stubParams = pJids
  } else if (action === 'demote') {
    stubType = WAMessageStubType.GROUP_PARTICIPANT_DEMOTE
    stubParams = pJids
  } else if (action === 'subject' && event.subject) {
    stubType = WAMessageStubType.GROUP_CHANGE_SUBJECT
    stubParams = [event.subject]
  } else if (action === 'description') {
    stubType = WAMessageStubType.GROUP_CHANGE_DESCRIPTION
    stubParams = [event.description || '']
  } else if (action === 'announce') {
    stubType = WAMessageStubType.GROUP_CHANGE_ANNOUNCE
    stubParams = [event.enabled ? 'on' : 'off']
  } else if (action === 'restrict') {
    stubType = WAMessageStubType.GROUP_CHANGE_RESTRICT
    stubParams = [event.enabled ? 'on' : 'off']
  } else if (action === 'revoke_invite') {
    stubType = WAMessageStubType.GROUP_CHANGE_INVITE_LINK
    stubParams = [event.code || '']
  }

  return { groupJid, authorJid, stubType, stubParams, pJids }
}

/**
 * Baileys-compatible WASocket facade built directly on top of zapo-js WaClient.
 * Keeps existing handler.js and all 200+ plugins working unchanged.
 */
export function makeWASocket(connectionOptions: any = {}) {
  const authMappedStore = connectionOptions.auth ? _authStateStoreMap.get(connectionOptions.auth) : null
  const authMappedSessionId = connectionOptions.auth ? _authStateSessionMap.get(connectionOptions.auth) : null
  const zapoStore = connectionOptions.zapoStore || authMappedStore || _sharedZapoStore || createZapoStore(_sharedSessionDir)
  const sessionId = connectionOptions.sessionId || authMappedSessionId || 'default'

  const versionStr = Array.isArray(connectionOptions.version)
    ? connectionOptions.version.join('.')
    : (typeof connectionOptions.version === 'string' ? connectionOptions.version : undefined)

  const positiveTimeout = (val: any, fallback: number) => {
    const n = Number(val)
    return Number.isFinite(n) && n > 0 ? n : fallback
  }
  const queryTimeoutFallback = 30000
  const defaultQueryTimeoutMs = positiveTimeout(connectionOptions.defaultQueryTimeoutMs, queryTimeoutFallback)
  let lastSignalKeyFetchError: { message: string; at: number } | null = null
  const pendingQueryMeta = new Map<string, { tag?: string; type?: string; timeoutMs?: number; at: number }>()
  const recordQueryMeta = (id: any, tag: any, type: any, timeoutMs: any) => {
    if (!id) return
    if (pendingQueryMeta.size >= 256) {
      const oldestKey = pendingQueryMeta.keys().next().value
      if (oldestKey !== undefined) pendingQueryMeta.delete(oldestKey)
    }
    pendingQueryMeta.set(String(id), { tag: tag ? String(tag) : undefined, type: type ? String(type) : undefined, timeoutMs, at: Date.now() })
  }
  const createTimeoutDiagnosticLogger = (bindings: Record<string, any> = {}): any => {
    const noop = () => {}
    return {
      level: 'error',
      trace: noop,
      debug: (msg: string, meta?: Record<string, any>) => {
        if (msg === 'sending query node' && bindings?.id && meta && typeof meta === 'object') {
          recordQueryMeta(bindings.id, meta.tag, meta.type, meta.timeoutMs)
        }
      },
      info: noop,
      warn: (msg: string, meta?: Record<string, any>) => {
        const text = String(msg || '')
        const isSignalKeyWarn =
          text === 'signal batch key fetch failed' ||
          text === 'signal key bundle missing' ||
          /signal.*(key|session)|direct fanout/i.test(text)
        if (isSignalKeyWarn && meta?.message) {
          lastSignalKeyFetchError = { message: String(meta.message), at: Date.now() }
        }
        if (
          text === 'query node timeout' ||
          (text === 'query failed' && /query timeout/i.test(String(meta?.message || ''))) ||
          isSignalKeyWarn
        ) {
          const qMeta = bindings?.id ? pendingQueryMeta.get(String(bindings.id)) : undefined
          let detail = ''
          try {
            const merged = {
              ...(qMeta ? { tag: qMeta.tag, type: qMeta.type } : {}),
              ...bindings,
              ...(meta && typeof meta === 'object' ? meta : {})
            }
            detail = ' ' + JSON.stringify(merged)
          } catch {}
          console.warn(`[zapo-adapter] ${text}${detail}`)
        }
      },
      error: noop,
      child: (childBindings?: Record<string, any>) => createTimeoutDiagnosticLogger({ ...bindings, ...(childBindings && typeof childBindings === 'object' ? childBindings : {}) })
    }
  }
  const client = new WaClient(
    {
      store: zapoStore.store,
      sessionId,
      version: versionStr,
      connectTimeoutMs: positiveTimeout(connectionOptions.connectTimeoutMs, 60000),
      iqTimeoutMs: positiveTimeout(connectionOptions.iqTimeoutMs, defaultQueryTimeoutMs),
      nodeQueryTimeoutMs: positiveTimeout(connectionOptions.nodeQueryTimeoutMs, defaultQueryTimeoutMs),
      signalFetchKeyBundlesTimeoutMs: positiveTimeout(connectionOptions.signalFetchKeyBundlesTimeoutMs, 30000),
      messageAckTimeoutMs: positiveTimeout(connectionOptions.messageAckTimeoutMs, 20000),
      markOnlineOnConnect: connectionOptions.markOnlineOnConnect ?? true,
      recoverFromClientTooOld: true,
      history: { enabled: Boolean(connectionOptions.syncFullHistory) },
      media: connectionOptions.media || {
        processor: createDefaultMediaProcessor(),
        normalizeVoiceNote: true,
        generateWaveform: true,
        generateThumbnail: true,
        generateProbe: true
      }
    },
    createTimeoutDiagnosticLogger()
  )

  const GROUP_META_TTL_MS = 60_000
  const groupMetaCache = new Map<string, { data: any; ts: number }>()
  const groupMetaInFlight = new Map<string, Promise<any>>()

  function normalizeGroupKey(jid: any): string {
    const raw = normalizeRecipientJid(String(jid || ''))
    return isGroupJid(raw) ? jidNormalizedUser(raw) : raw
  }

  async function syncCoreGroupMetadataCache(groupJid: string, rawMeta: any): Promise<void> {
    if (!groupJid || !rawMeta || !isGroupJid(groupJid)) return
    try {
      const sessionStore = zapoStore?.store?.session?.(sessionId)
      const groupMetaStore = sessionStore?.groupMetadata
      if (!groupMetaStore || typeof groupMetaStore.upsertGroupMetadata !== 'function') return
      const seen = new Set<string>()
      const participants: string[] = []
      for (const p of rawMeta.participants || []) {
        const candidate = p?.jid || p?.phoneNumber || p?.lid
        if (candidate && typeof candidate === 'string' && !seen.has(candidate)) {
          seen.add(candidate)
          participants.push(candidate)
        }
      }
      await groupMetaStore.upsertGroupMetadata({
        groupJid,
        participants,
        ephemeral: rawMeta.ephemeral,
        ephemeralTrigger: rawMeta.ephemeralTrigger,
        updatedAtMs: Date.now()
      })
    } catch {
      // Ignore cache sync errors to avoid disrupting primary flow
    }
  }

  async function queryNewsletterMetadataViaMex(
    queryId: string,
    key: string,
    keyType: string,
    opts?: any,
    includeModernFlags = false
  ): Promise<{ ok: boolean; metadata?: any; argoCapture?: any }> {
    const variables = {
      input: {
        key,
        type: keyType,
        view_role: opts?.viewRole ?? 'SUBSCRIBER'
      },
      fetch_viewer_metadata: opts?.fetchViewerMetadata ?? true,
      fetch_full_image: opts?.fetchFullImage ?? keyType !== 'INVITE',
      fetch_creation_time: opts?.fetchCreationTime ?? true,
      ...(includeModernFlags ? {
        fetch_wamo_sub: opts?.fetchWamoSub ?? false,
        fetch_status_metadata: false,
        fetch_pinned_messages: true
      } : {})
    }
    const payload = includeModernFlags
      ? JSON.stringify({ queryId, variables })
      : JSON.stringify({ variables })
    const response: any = await (client as any).queryWithContext('newsletter.fetch.mex', {
      tag: 'iq',
      attrs: {
        to: S_WHATSAPP_NET,
        type: 'get',
        xmlns: 'w:mex'
      },
      content: [
        {
          tag: 'query',
          attrs: { query_id: queryId },
          content: Buffer.from(payload, 'utf8')
        }
      ]
    })
    if (response?.attrs?.type === 'error') {
      const errNode = findStanzaChild(response, 'error')
      const code = errNode?.attrs?.code || ''
      const text = errNode?.attrs?.text || ''
      throw new Error(`mex/FetchNewsletter(${queryId}) iq error${code ? ` ${code}` : ''}${text ? `: ${text}` : ''}`)
    }
    const resultNode = findStanzaChild(response, 'result')
    if (!resultNode) {
      throw new Error(`mex/FetchNewsletter(${queryId}) response missing <result>`)
    }
    const format = resultNode.attrs?.format ?? 'json'
    const rawBytes = nodeContentToUint8(resultNode.content)
    if (format === 'argo') {
      const decoded = decodeSelfDescribingMexArgo(rawBytes)
      if (decoded) {
        if (decoded.errors?.length) {
          const summary = decoded.errors.map((e: any) => `${e?.extensions?.error_code ?? e?.extensions?.code ?? '?'}: ${e?.message ?? '?'}`).join('; ')
          throw new Error(`mex/FetchNewsletter(${queryId}) errors: ${summary}`)
        }
        const env = decoded.data?.xwa2_newsletter
        if (!env) throw new Error(`mex/FetchNewsletter(${queryId}) returned no xwa2_newsletter envelope`)
        return { ok: true, metadata: parseRawNewsletterEnvelope(env) }
      }
      return {
        ok: false,
        argoCapture: {
          queryId,
          length: rawBytes.length,
          flags: rawBytes.length ? `0x${rawBytes[0].toString(16).padStart(2, '0')}` : 'none',
          base64: Buffer.from(rawBytes).toString('base64'),
          bytes: rawBytes
        }
      }
    }
    const json = JSON.parse(Buffer.from(rawBytes).toString('utf8'))
    if (Array.isArray(json?.errors) && json.errors.length > 0) {
      const summary = json.errors
        .map((e: any) => `${e?.extensions?.error_code ?? '?'}: ${e?.message ?? '?'} @${(e?.path || []).join('.')}`)
        .join('; ')
      throw new Error(`mex/FetchNewsletter(${queryId}) errors: ${summary}`)
    }
    const env = json?.data?.xwa2_newsletter
    if (!env) throw new Error(`mex/FetchNewsletter(${queryId}) returned no xwa2_newsletter envelope`)
    return { ok: true, metadata: parseRawNewsletterEnvelope(env) }
  }

  async function fetchNewsletterMetadataWithFallback(key: string, keyType: string, opts?: any): Promise<any> {
    try {
      return keyType === 'INVITE'
        ? await client.newsletter.fetchByInvite(key, opts)
        : await client.newsletter.fetch(key, opts)
    } catch (primaryErr: any) {
      if (!isMissingMexArgoWireError(primaryErr)) throw primaryErr
      const argoCaptures: any[] = []
      const fallbackErrors: string[] = []
      if (typeof (client as any).queryWithContext === 'function') {
        for (const queryId of LEGACY_NEWSLETTER_METADATA_QUERY_IDS) {
          try {
            const res = await queryNewsletterMetadataViaMex(queryId, key, keyType, opts, false)
            if (res.ok && res.metadata) return res.metadata
            if (res.argoCapture) argoCaptures.push(res.argoCapture)
          } catch (err: any) {
            fallbackErrors.push(err?.message || String(err))
          }
        }
      }
      if (keyType === 'JID') {
        try {
          const list = await client.newsletter.listSubscribed()
          const target = normalizeNewsletterJid(key)
          const found = (list || []).find((item: any) => item?.jid === target)
          if (found) return found
        } catch {}
      }
      if (typeof (client as any).queryWithContext === 'function') {
        try {
          const res = await queryNewsletterMetadataViaMex(ZAPO_FETCH_NEWSLETTER_DOC_ID, key, keyType, opts, true)
          if (res.ok && res.metadata) return res.metadata
          if (res.argoCapture) argoCaptures.push(res.argoCapture)
        } catch (err: any) {
          fallbackErrors.push(err?.message || String(err))
        }
      }
      const primaryCapture = argoCaptures.find(c => c.queryId === ZAPO_FETCH_NEWSLETTER_DOC_ID) || argoCaptures[0]
      if (primaryCapture) {
        console.warn('[zapo-adapter] FetchNewsletter argo capture (register via registerMexArgoWireType): ' + JSON.stringify({
          queryId: primaryCapture.queryId,
          flags: primaryCapture.flags,
          bytes: primaryCapture.length,
          base64: primaryCapture.base64
        }))
        primaryErr.rawArgoQueryId = primaryCapture.queryId
        primaryErr.rawArgoFlags = primaryCapture.flags
        primaryErr.rawArgoBytes = primaryCapture.bytes
        primaryErr.rawArgoBase64 = primaryCapture.base64
      }
      if (argoCaptures.length) {
        primaryErr.argoCaptures = argoCaptures.map(({ bytes, ...rest }) => rest)
      }
      if (fallbackErrors.length) {
        primaryErr.fallbackErrors = fallbackErrors
      }
      throw primaryErr
    }
  }

  const ev = new EventEmitter()
  ev.setMaxListeners(100)
  const wsEmitter = new EventEmitter()
  wsEmitter.setMaxListeners(100)

  const lidMappings = zapoStore.getLidMappings()
  const lidMappingCache = new Map()
  for (const [lid, pn] of Object.entries(lidMappings)) {
    const lDigits = String(lid).replace(/@.+$/, '').replace(/:\d+$/, '')
    const pDigits = String(pn).replace(/@.+$/, '').replace(/:\d+$/, '')
    if (lDigits && pDigits) {
      lidMappingCache.set(`lid:${lDigits}`, pDigits)
      lidMappingCache.set(`pn:${pDigits}`, lDigits)
    }
  }

  function rememberLidPair(lid, pn) {
    if (!lid || !pn) return
    const cleanLid = jidNormalizedUser(String(lid))
    const cleanPn = jidNormalizedUser(String(pn))
    if (!cleanLid.endsWith('@lid') || !cleanPn.endsWith('@s.whatsapp.net')) return
    const lDigits = cleanLid.split('@')[0]
    const pDigits = cleanPn.split('@')[0]
    lidMappingCache.set(`lid:${lDigits}`, pDigits)
    lidMappingCache.set(`pn:${pDigits}`, lDigits)
    zapoStore.storeLidMapping(cleanLid, cleanPn)
    if (!sock.isLid) sock.isLid = {}
    if (!sock._pnToLid) sock._pnToLid = {}
    sock.isLid[cleanLid] = cleanPn
    sock._pnToLid[cleanPn] = cleanLid
  }

  function isDirectFanoutMissingSessionError(err: any): boolean {
    return /direct fanout missing signal sessions/i.test(String(err?.message || err || ''))
  }

  function enrichQueryTimeoutError(err: any): any {
    if (!isQueryTimeoutError(err)) return err
    const msg = String(err?.message || err)
    const idMatch = msg.match(/query timeout \(([^)]+)\)/i)
    const qId = idMatch ? idMatch[1] : null
    const qMeta = qId ? pendingQueryMeta.get(qId) : null
    if (qId) pendingQueryMeta.delete(qId)
    if (qMeta && (qMeta.tag || qMeta.type) && !/\(tag:/i.test(msg)) {
      const parts: string[] = []
      if (qMeta.tag) parts.push(`tag: ${qMeta.tag}`)
      if (qMeta.type) parts.push(`type: ${qMeta.type}`)
      return new Error(`${msg} (${parts.join(', ')})`, { cause: err })
    }
    return err
  }

  function enrichDirectFanoutError(err: any): any {
    if (!isDirectFanoutMissingSessionError(err)) return enrichQueryTimeoutError(err)
    if (lastSignalKeyFetchError && (Date.now() - lastSignalKeyFetchError.at) < 15000) {
      return new Error(`${err?.message || String(err)} (cause: ${lastSignalKeyFetchError.message})`, { cause: err })
    }
    return err
  }

  async function resolveKnownLidForPn(pnJid: string): Promise<string | null> {
    const cleanPn = jidNormalizedUser(String(pnJid || ''))
    if (!cleanPn.endsWith('@s.whatsapp.net')) return null
    const pDigits = cleanPn.split('@')[0]
    const cachedDigits = lidMappingCache.get(`pn:${pDigits}`)
    if (cachedDigits) return `${cachedDigits}@lid`
    const mapLid = sock?._pnToLid?.[cleanPn]
    if (mapLid && String(mapLid).endsWith('@lid')) {
      rememberLidPair(mapLid, cleanPn)
      return jidNormalizedUser(String(mapLid))
    }
    try {
      const contacts = zapoStore?.store?.session?.(sessionId)?.contacts
      if (contacts) {
        const byPhone = typeof contacts.getByPhoneNumber === 'function'
          ? await contacts.getByPhoneNumber(cleanPn)
          : null
        const row = byPhone || (typeof contacts.getByJid === 'function' ? await contacts.getByJid(cleanPn) : null)
        const rawLid = row?.lid || (row?.jid && String(row.jid).endsWith('@lid') ? row.jid : null)
        if (rawLid) {
          const cleanLid = jidNormalizedUser(String(rawLid))
          if (cleanLid.endsWith('@lid')) {
            rememberLidPair(cleanLid, cleanPn)
            return cleanLid
          }
        }
      }
    } catch {}
    return null
  }

  async function sendDirectWithLidFallback(to: string, payload: any, sendOpts: any): Promise<any> {
    if (isNewsletterJid(to) && hasNewsletterQuoteFields(sendOpts) && typeof (client as any).newsletter?.send === 'function') {
      const nlCtx = mergeNewsletterQuoteContext(stripNewsletterContextInfo(sendOpts?.contextInfo), sendOpts?.quote, to)
      return await (client as any).newsletter.send(to, payload, {
        stanzaId: sendOpts?.id,
        contextInfo: nlCtx,
        additionalAttributes: sendOpts?.additionalAttributes
      })
    }
    const isPnUser = isUserJid(to)
    const knownLid = isPnUser ? await resolveKnownLidForPn(to) : null
    const primaryTarget = knownLid || to
    try {
      return await client.message.send(primaryTarget, payload, sendOpts)
    } catch (err: any) {
      if (isClientDisconnectedError(err)) throw err
      if (!isDirectFanoutMissingSessionError(err)) throw enrichQueryTimeoutError(err)
      if (wsReadyState === 3) throw enrichDirectFanoutError(err)
      if (primaryTarget !== to) {
        try {
          return await client.message.send(to, payload, sendOpts)
        } catch (fallbackErr: any) {
          throw enrichDirectFanoutError(fallbackErr)
        }
      }
      if (isPnUser && typeof (client as any).profile?.getLidsByPhoneNumbers === 'function') {
        try {
          const cleanPn = jidNormalizedUser(to)
          const pDigits = cleanPn.split('@')[0]
          const results = await (client as any).profile.getLidsByPhoneNumbers([pDigits])
          const match = (results || []).find((r: any) => r?.lidJid && String(r.lidJid).endsWith('@lid'))
          if (match?.lidJid) {
            const fetchedLid = jidNormalizedUser(String(match.lidJid))
            rememberLidPair(fetchedLid, cleanPn)
            return await client.message.send(fetchedLid, payload, sendOpts)
          }
        } catch (fallbackErr: any) {
          throw enrichDirectFanoutError(fallbackErr)
        }
      }
      throw enrichDirectFanoutError(err)
    }
  }

  const authCreds = connectionOptions.auth?.creds || { registered: false, me: undefined }

  function syncIdentityFromClient() {
    const creds = client.getCredentials() || zapoStore.getCredentials(sessionId)
    if (!creds) return
    const meJid = creds.meJid ? jidNormalizedUser(creds.meJid) : undefined
    const meLid = creds.meLid ? jidNormalizedUser(creds.meLid) : undefined
    const pushName = creds.pushName || creds.name || authCreds.me?.name || ''
    if (meJid) {
      authCreds.registered = true
      authCreds.me = {
        id: meJid,
        ...(meLid ? { lid: meLid } : {}),
        name: pushName
      }
      sock.user = {
        id: meJid,
        jid: meJid,
        ...(meLid ? { lid: meLid } : {}),
        name: pushName
      }
      if (meLid) rememberLidPair(meLid, meJid)
    }
  }

  let wsReadyState = 0 // 0=CONNECTING, 1=OPEN, 3=CLOSED

  const wsShim = {
    get readyState() { return wsReadyState },
    on: (...args: any[]) => (wsEmitter.on as any)(...args),
    off: (...args: any[]) => (wsEmitter.off as any)(...args),
    once: (...args: any[]) => (wsEmitter.once as any)(...args),
    removeListener: (...args: any[]) => (wsEmitter.removeListener as any)(...args),
    close: () => {
      wsReadyState = 3
      client.disconnect().catch(() => {})
    }
  }

  const sock = {
    zapo: client,
    _zapo: client,
    ev,
    ws: wsShim,
    authState: {
      creds: authCreds,
      keys: connectionOptions.auth?.keys || { get: async () => ({}), set: async () => {} }
    },
    user: authCreds.me ? { ...authCreds.me, jid: authCreds.me.id } : undefined,
    isLid: { ...lidMappings },
    _pnToLid: Object.fromEntries(Object.entries(lidMappings).map(([l, p]) => [p, l])),
    signalRepository: {
      lidMapping: {
        mappingCache: lidMappingCache,
        async getPNForLID(lid) {
          const clean = jidNormalizedUser(String(lid || ''))
          const digits = clean.split('@')[0]
          const hit = lidMappingCache.get(`lid:${digits}`)
          return hit ? `${hit}@s.whatsapp.net` : (lidMappings[clean] || null)
        },
        async getPNsForLIDs(lids = []) {
          const out = []
          for (const lid of lids) {
            const clean = jidNormalizedUser(String(lid || ''))
            const pn = await this.getPNForLID(clean)
            if (pn) out.push({ lid: clean, pn })
          }
          return out
        },
        async storeLIDPNMappings(pairs = []) {
          for (const p of pairs) {
            if (p?.lid && p?.pn) rememberLidPair(p.lid, p.pn)
          }
        }
      }
    },

    async query(node, timeoutMs) {
      return await client.lowlevel.query(node, timeoutMs)
    },

    async sendNode(node) {
      return await client.lowlevel.sendNode(node)
    },

    async waUploadToServer(mediaSource: any, opts: any = {}) {
      let source = mediaSource
      if (source === null || source === undefined) {
        source = opts?.encFilePath
          ?? opts?.encBodyPath
          ?? opts?.filePath
          ?? opts?.originalFilePath
          ?? opts?.bodyPath
          ?? opts?.mediaPath
          ?? opts?.path
          ?? opts?.file
          ?? opts?.media
          ?? opts?.document
          ?? opts?.image
          ?? opts?.video
          ?? opts?.audio
          ?? opts?.sticker
          ?? opts?.buffer
          ?? opts?.stream
          ?? (opts?.data !== undefined && opts?.data !== null ? { data: opts.data } : null)
          ?? (typeof opts?.base64 === 'string' && opts.base64.length > 0 ? { base64: opts.base64 } : null)
          ?? opts?.url
          ?? null
      }

      const rawType = opts?.mediaType || 'image'
      const validTypes = ['image', 'video', 'audio', 'document', 'sticker', 'ptv', 'gif', 'ptt']
      const uploadType = validTypes.includes(rawType) ? rawType : 'document'

      const encPathCandidate = typeof source === 'string'
        ? source
        : (source && typeof source === 'object'
            ? (typeof source.encFilePath === 'string'
                ? source.encFilePath
                : (typeof source.encBodyPath === 'string' ? source.encBodyPath : null))
            : null)
      let uploadMediaKey = opts?.mediaKey ? ensureUint8(opts.mediaKey) : undefined
      let resolved: any

      if (encPathCandidate && _encryptedTempMeta.has(path.resolve(encPathCandidate))) {
        const keyPath = path.resolve(encPathCandidate)
        const meta = _encryptedTempMeta.get(keyPath)
        _encryptedTempMeta.delete(keyPath)
        if (!uploadMediaKey && meta.mediaKey) {
          uploadMediaKey = ensureUint8(meta.mediaKey)
        }
        if (meta.originalFilePath && fs.existsSync(meta.originalFilePath)) {
          resolved = await fs.promises.readFile(meta.originalFilePath)
        } else {
          const encBytes = await fs.promises.readFile(keyPath)
          const decrypted = await WaMediaCrypto.decryptBytes(
            meta.mediaType || uploadType,
            meta.mediaKey,
            encBytes,
            meta.fileSha256,
            meta.fileEncSha256
          )
          resolved = Buffer.from(decrypted.plaintext)
        }
      } else {
        resolved = await resolveMediaInput(source)
      }

      if (resolved === null || resolved === undefined) {
        const sourceType = mediaSource === null ? 'null' : typeof mediaSource
        const optsKeys = opts && typeof opts === 'object' ? Object.keys(opts).join(',') : ''
        throw new Error(
          `waUploadToServer received empty media source (null/undefined) for rawMediaType="${String(opts?.mediaType)}" uploadType="${uploadType}" sourceType=${sourceType} optsKeys=[${optsKeys}]`
        )
      }
      if (ArrayBuffer.isView(resolved) && !(resolved instanceof Uint8Array)) {
        resolved = Buffer.from(resolved.buffer, resolved.byteOffset, resolved.byteLength)
      } else if (!(resolved instanceof Uint8Array) && typeof resolved !== 'string' && !isPipeableReadable(resolved)) {
        if (typeof resolved === 'object' && (typeof resolved.getReader === 'function' || typeof resolved[Symbol.asyncIterator] === 'function' || typeof resolved.arrayBuffer === 'function')) {
          resolved = await toBuffer(resolved)
        } else {
          const desc = typeof resolved === 'object'
            ? `object(${Object.keys(resolved).slice(0, 6).join(',')})`
            : typeof resolved
          throw new Error(`waUploadToServer received unsupported media source type: ${desc}`)
        }
      }
      const result = await client.message.upload(resolved, {
        type: uploadType,
        mimetype: opts.mimetype,
        mediaKey: uploadMediaKey,
        timeoutMs: opts.timeoutMs
      })
      return {
        ...result,
        mediaUrl: result.url
      }
    },

    async relayMessage(jid, message, options: any = {}) {
      const to = normalizeGroupKey(jid)
      const isNewsletter = isNewsletterJid(to)
      const baseMessage = normalizeGroupInviteMessage(unwrapButtonEnvelope(message))
      const normalizedMessage = isNewsletter ? stripNewsletterMessageContextInfo(baseMessage) : baseMessage
      const customNodes = sanitizeAdditionalNodesForMessage(to, normalizedMessage, options.additionalNodes)
      const messageId = options.messageId || generateMessageID()
      const quote = buildQuoteOption(options.quoted)
      const rawContextInfo = buildContextInfoFromOptions(normalizedMessage, options)
      const contextInfo = isNewsletter ? stripNewsletterContextInfo(rawContextInfo) : rawContextInfo
      const mentions = !isNewsletter && Array.isArray(options.mentions) && options.mentions.length
        ? options.mentions
        : undefined
      const sendOpts: Record<string, any> = {
        id: messageId,
        ...(quote ? { quote } : {}),
        ...(contextInfo ? { contextInfo } : {}),
        ...(mentions ? { mentions } : {}),
        ...(options.additionalAttributes ? { additionalAttributes: options.additionalAttributes } : {}),
        ...(customNodes.length ? { customNodes } : {})
      }
      if (!isNewsletter && options.ephemeralExpiration !== undefined) {
        sendOpts.expirationSeconds = Number(options.ephemeralExpiration)
      } else if (isGroupJid(to)) {
        const cachedEphem = Number(groupMetaCache.get(to)?.data?.ephemeralDuration)
        if (Number.isFinite(cachedEphem) && cachedEphem > 0) {
          sendOpts.expirationSeconds = cachedEphem
        } else if (normalizedMessage?.groupInviteMessage) {
          sendOpts.disableGroupEphemeralAutoInject = true
        }
      }
      let res: any
      try {
        res = await sendDirectWithLidFallback(to, normalizedMessage, sendOpts)
      } catch (err: any) {
        if (isNewsletter) {
          console.warn('[zapo-adapter] newsletter relayMessage failed:', to, err?.message || String(err))
          throw enrichQueryTimeoutError(err)
        }
        if (!isQueryTimeoutError(err) || wsReadyState === 3) throw enrichQueryTimeoutError(err)
        const enrichedErr = enrichQueryTimeoutError(err)
        console.warn('[zapo-adapter] relayMessage timeout:', {
          to,
          messageId,
          hasGroupInvite: Boolean(normalizedMessage?.groupInviteMessage),
          message: enrichedErr?.message || String(enrichedErr)
        })
        await delay(500)
        if (wsReadyState === 3) throw enrichedErr
        res = await sendDirectWithLidFallback(to, normalizedMessage, {
          ...sendOpts,
          disableGroupEphemeralAutoInject: true,
          disableDirectEphemeralAutoInject: true
        })
      }
      return res?.id || messageId
    },

    async sendMessage(jid, content, options: any = {}) {
      const to = normalizeRecipientJid(String(jid || ''))
      const isNewsletter = isNewsletterJid(to)
      const quote = buildQuoteOption(options.quoted)
      const rawContextInfo = buildContextInfoFromOptions(content, options)
      const contextInfo = isNewsletter ? stripNewsletterContextInfo(rawContextInfo) : rawContextInfo
      const sendOpts: Record<string, any> = {
        ...(options.messageId ? { id: options.messageId } : {}),
        ...(quote ? { quote } : {}),
        ...(contextInfo ? { contextInfo } : {}),
        ...(!isNewsletter && Array.isArray(content?.mentions) && content.mentions.length ? { mentions: content.mentions } : {}),
        ...(content?.viewOnce ? { viewOnce: true } : {}),
        ...(!isNewsletter && options.ephemeralExpiration !== undefined ? { expirationSeconds: Number(options.ephemeralExpiration) } : {})
      }

      let zapoContent: any = null
      let syntheticMessage: any = null

      if (content && typeof content === 'object') {
        if (content.react) {
          const targetKey = content.react.key || options.quoted?.key
          const emoji = String(content.react.text || '')
          if (isNewsletter) {
            const parentMessageServerId = resolveNewsletterServerId(targetKey)
            if (!parentMessageServerId) {
              throw new Error('Newsletter reaction requires numeric serverId (use m.key.serverId or newsletterReactMessage)')
            }
            const res = await client.newsletter.react({
              newsletterJid: to,
              parentMessageServerId,
              reactionCode: emoji,
              revoke: emoji.length === 0,
              stanzaId: options.messageId
            })
            return {
              key: {
                remoteJid: to,
                fromMe: true,
                id: res?.stanzaId || options.messageId || generateMessageID(),
                isNewsletter: true,
                serverId: parentMessageServerId,
                server_id: String(parentMessageServerId)
              },
              message: { reactionMessage: { text: emoji, key: targetKey } },
              messageTimestamp: Math.floor(Date.now() / 1000)
            }
          }
          zapoContent = {
            type: 'reaction',
            emoji,
            target: {
              remoteJid: targetKey?.remoteJid || to,
              id: targetKey?.id || '',
              fromMe: Boolean(targetKey?.fromMe),
              ...(targetKey?.participant ? { participant: targetKey.participant } : {})
            }
          }
          syntheticMessage = { reactionMessage: { text: emoji, key: targetKey } }
        } else if (content.delete) {
          const delKey = content.delete
          if (isNewsletter) {
            const res = await client.newsletter.revoke({
              newsletterJid: to,
              originalMessageId: String(delKey.id || '')
            })
            return {
              key: {
                remoteJid: to,
                fromMe: true,
                id: res?.stanzaId || delKey.id || generateMessageID(),
                isNewsletter: true
              },
              message: { protocolMessage: { key: delKey, type: 0 } },
              messageTimestamp: Math.floor(Date.now() / 1000)
            }
          }
          zapoContent = {
            type: 'revoke',
            target: {
              remoteJid: delKey.remoteJid || to,
              id: delKey.id,
              fromMe: Boolean(delKey.fromMe),
              ...(delKey.participant ? { participant: delKey.participant } : {})
            }
          }
          syntheticMessage = { protocolMessage: { key: delKey, type: 0 } }
        } else if (content.edit) {
          if (isNewsletter) {
            const parentId = String(content.edit.id || '')
            let editPayload: any
            if (content.image !== undefined) {
              editPayload = {
                type: 'image',
                media: await resolveMediaInput(content.image),
                mimetype: content.mimetype || 'image/jpeg',
                ...(content.caption !== undefined ? { caption: String(content.caption) } : {})
              }
              syntheticMessage = { imageMessage: { caption: content.caption || '', mimetype: editPayload.mimetype } }
            } else if (content.video !== undefined) {
              editPayload = {
                type: 'video',
                media: await resolveMediaInput(content.video),
                mimetype: content.mimetype || 'video/mp4',
                ...(content.caption !== undefined ? { caption: String(content.caption) } : {})
              }
              syntheticMessage = { videoMessage: { caption: content.caption || '', mimetype: editPayload.mimetype } }
            } else if (content.document !== undefined) {
              editPayload = {
                type: 'document',
                media: await resolveMediaInput(content.document),
                mimetype: content.mimetype || 'application/octet-stream',
                fileName: content.fileName || 'file',
                ...(content.caption !== undefined ? { caption: String(content.caption) } : {})
              }
              syntheticMessage = { documentMessage: { fileName: editPayload.fileName, mimetype: editPayload.mimetype, caption: content.caption || '' } }
            } else {
              editPayload = { type: 'text', text: String(content.text ?? content.caption ?? '') }
              syntheticMessage = { conversation: editPayload.text }
            }
            const res: any = await client.newsletter.editMessage(to, parentId, editPayload)
            return {
              key: {
                remoteJid: to,
                fromMe: true,
                id: res?.id || parentId,
                isNewsletter: true,
                ...(res?.serverId !== undefined ? { serverId: res.serverId, server_id: String(res.serverId) } : {})
              },
              message: syntheticMessage,
              messageTimestamp: Math.floor(Date.now() / 1000)
            }
          }
          sendOpts.editKey = {
            id: content.edit.id,
            ...(content.edit.participant ? { participant: content.edit.participant } : {})
          }
          zapoContent = {
            type: 'text',
            text: String(content.text || '')
          }
          syntheticMessage = { conversation: String(content.text || '') }
        } else if (content.forward) {
          const fwd = generateForwardMessageContent(content.forward, true)
          zapoContent = fwd
          syntheticMessage = fwd
        } else if (content.poll) {
          const pollName = String(content.poll.name || '')
          const pollOptions = Array.isArray(content.poll.values) ? content.poll.values.map(String) : []
          const selectableCount = Number(content.poll.selectableCount || 1)
          const pollProto = {
            pollCreationMessage: {
              name: pollName,
              options: pollOptions.map(optionName => ({ optionName })),
              selectableOptionsCount: selectableCount
            }
          }
          if (isNewsletter) {
            zapoContent = pollProto
          } else {
            zapoContent = {
              type: 'poll',
              name: pollName,
              options: pollOptions,
              selectableCount
            }
          }
          syntheticMessage = pollProto
        } else if (Array.isArray(content.album)) {
          const items = content.album.filter((it: any) => it && typeof it === 'object' && (it.image !== undefined || it.video !== undefined))
          if (items.length === 0) {
            throw new Error('album message requires at least one image or video item')
          }
          const hasAnyItemCaption = items.some((it: any) => it.caption !== undefined && it.caption !== '')
          if (items.length === 1) {
            const single = items[0]
            const singleCaption = single.caption !== undefined
              ? String(single.caption)
              : (content.caption !== undefined ? String(content.caption) : undefined)
            return await sock.sendMessage(
              to,
              {
                ...single,
                ...(singleCaption !== undefined ? { caption: singleCaption } : {})
              },
              options
            )
          }

          const expectedImageCount = items.filter((it: any) => it.image !== undefined).length
          const expectedVideoCount = items.filter((it: any) => it.video !== undefined).length
          const associationType = proto.MessageAssociation?.AssociationType?.MEDIA_ALBUM ?? 1
          const albumDelayMs = options.delay !== undefined && Number.isFinite(Number(options.delay))
            ? Math.max(0, Number(options.delay))
            : 300

          const parentPayload = {
            albumMessage: {
              expectedImageCount,
              expectedVideoCount
            },
            messageContextInfo: {
              messageSecret: crypto.randomBytes(32)
            }
          }
          const parentRes = await client.message.send(to, parentPayload, sendOpts)
          const parentId = parentRes?.id || options.messageId || generateMessageID()
          const parentKey = {
            remoteJid: to,
            fromMe: true,
            id: parentId
          }

          for (let idx = 0; idx < items.length; idx++) {
            const item = items[idx]
            const itemCaption = item.caption !== undefined
              ? String(item.caption)
              : (idx === 0 && !hasAnyItemCaption && content.caption !== undefined ? String(content.caption) : undefined)

            const mediaPayload = item.image !== undefined
              ? {
                  image: item.image,
                  ...(item.mimetype ? { mimetype: item.mimetype } : {}),
                  ...(itemCaption !== undefined ? { caption: itemCaption } : {}),
                  ...(item.jpegThumbnail ? { jpegThumbnail: item.jpegThumbnail } : {})
                }
              : {
                  video: item.video,
                  ...(item.mimetype ? { mimetype: item.mimetype } : {}),
                  ...(itemCaption !== undefined ? { caption: itemCaption } : {}),
                  ...(item.gifPlayback ? { gifPlayback: true } : {}),
                  ...(item.jpegThumbnail ? { jpegThumbnail: item.jpegThumbnail } : {})
                }

            const uploadedMedia = await prepareWAMessageMedia(mediaPayload, {
              upload: sock.waUploadToServer
            })

            const childMessage = {
              ...uploadedMedia,
              messageContextInfo: {
                messageSecret: crypto.randomBytes(32),
                messageAssociation: {
                  associationType,
                  parentMessageKey: parentKey
                }
              }
            }

            const childCtx = buildContextInfoFromOptions(item, {})
            const childSendOpts = {
              id: generateMessageID(),
              ...(childCtx ? { contextInfo: childCtx } : {}),
              ...(Array.isArray(item.mentions) && item.mentions.length ? { mentions: item.mentions } : {}),
              ...(options.ephemeralExpiration !== undefined ? { expirationSeconds: Number(options.ephemeralExpiration) } : {})
            }

            await client.message.send(to, childMessage, childSendOpts)
            if (albumDelayMs > 0 && idx < items.length - 1) {
              await delay(albumDelayMs)
            }
          }

          return {
            key: parentKey,
            message: {
              albumMessage: {
                expectedImageCount,
                expectedVideoCount
              }
            },
            messageTimestamp: Math.floor(Date.now() / 1000)
          }
        } else if (
          (Array.isArray(content.nativeFlow) && content.nativeFlow.length > 0) ||
          (Array.isArray(content.interactiveButtons) && content.interactiveButtons.length > 0) ||
          (Array.isArray(content.buttons) && content.buttons.length > 0) ||
          (Array.isArray(content.templateButtons) && content.templateButtons.length > 0) ||
          (Array.isArray(content.sections) && content.sections.length > 0)
        ) {
          const nfButtons = buildNativeFlowButtonsFromContent(content)
          let header: Record<string, any> = {
            title: String(content.title || ''),
            ...(content.subtitle ? { subtitle: String(content.subtitle) } : {}),
            hasMediaAttachment: false
          }
          if (content.image !== undefined || content.video !== undefined || content.document !== undefined) {
            const mediaPayload = content.image !== undefined
              ? {
                  image: content.image,
                  mimetype: content.mimetype,
                  ...(content.jpegThumbnail ? { jpegThumbnail: content.jpegThumbnail } : {})
                }
              : content.video !== undefined
                ? {
                    video: content.video,
                    mimetype: content.mimetype,
                    gifPlayback: content.gifPlayback,
                    ...(content.jpegThumbnail ? { jpegThumbnail: content.jpegThumbnail } : {})
                  }
                : {
                    document: content.document,
                    mimetype: content.mimetype,
                    fileName: content.fileName,
                    ...(content.jpegThumbnail ? { jpegThumbnail: content.jpegThumbnail } : {})
                  }
            const uploadedHeader = await prepareWAMessageMedia(mediaPayload, {
              upload: sock.waUploadToServer
            })
            header = {
              title: String(content.title || ''),
              ...(content.subtitle ? { subtitle: String(content.subtitle) } : {}),
              hasMediaAttachment: true,
              ...uploadedHeader
            }
          }
          zapoContent = {
            interactiveMessage: {
              header,
              body: { text: String(content.text ?? content.caption ?? '') },
              ...(content.footer !== undefined ? { footer: { text: String(content.footer) } } : {}),
              nativeFlowMessage: {
                buttons: nfButtons,
                messageParamsJson: typeof content.messageParamsJson === 'string' ? content.messageParamsJson : '',
                messageVersion: content.messageVersion !== undefined ? Number(content.messageVersion) : 1
              },
              ...(content.contextInfo ? { contextInfo: content.contextInfo } : {})
            }
          }
          syntheticMessage = zapoContent
        } else if (content.image !== undefined) {
          const media = await resolveMediaInput(content.image)
          zapoContent = {
            type: 'image',
            media,
            mimetype: content.mimetype || 'image/jpeg',
            ...(content.caption !== undefined ? { caption: String(content.caption) } : {}),
            ...(content.jpegThumbnail ? { jpegThumbnail: ensureUint8(content.jpegThumbnail) } : {}),
            ...(content.width !== undefined && Number.isFinite(Number(content.width)) ? { width: Number(content.width) } : {}),
            ...(content.height !== undefined && Number.isFinite(Number(content.height)) ? { height: Number(content.height) } : {}),
            ...(contextInfo ? { contextInfo } : {})
          }
          syntheticMessage = { imageMessage: { caption: content.caption || '', mimetype: zapoContent.mimetype } }
        } else if (content.video !== undefined) {
          const media = await resolveMediaInput(content.video)
          zapoContent = {
            type: content.ptv ? 'ptv' : 'video',
            media,
            mimetype: content.mimetype || 'video/mp4',
            ...(content.caption !== undefined ? { caption: String(content.caption) } : {}),
            ...(content.gifPlayback ? { gifPlayback: true } : {}),
            ...(content.jpegThumbnail ? { jpegThumbnail: ensureUint8(content.jpegThumbnail) } : {}),
            ...(content.seconds !== undefined && Number.isFinite(Number(content.seconds)) ? { seconds: Number(content.seconds) } : {}),
            ...(content.width !== undefined && Number.isFinite(Number(content.width)) ? { width: Number(content.width) } : {}),
            ...(content.height !== undefined && Number.isFinite(Number(content.height)) ? { height: Number(content.height) } : {}),
            ...(contextInfo ? { contextInfo } : {})
          }
          syntheticMessage = { videoMessage: { caption: content.caption || '', mimetype: zapoContent.mimetype } }
        } else if (content.audio !== undefined) {
          const media = await resolveMediaInput(content.audio)
          const isPtt = Boolean(content.ptt)
          const rawSeconds = content.seconds !== undefined && Number.isFinite(Number(content.seconds))
            ? Number(content.seconds)
            : undefined
          const rawWaveform = content.waveform ? ensureUint8(content.waveform) : undefined
          const audioData = isPtt
            ? await prepareVoiceNoteAudio(media, {
                mimetype: content.mimetype,
                seconds: rawSeconds,
                waveform: rawWaveform
              })
            : {
                media,
                mimetype: content.mimetype || 'audio/mpeg',
                seconds: rawSeconds,
                waveform: rawWaveform
              }
          zapoContent = {
            type: 'audio',
            media: audioData.media,
            mimetype: audioData.mimetype,
            ptt: isPtt,
            ...(audioData.seconds !== undefined ? { seconds: audioData.seconds } : {}),
            ...(audioData.waveform ? { waveform: audioData.waveform } : {}),
            ...(contextInfo ? { contextInfo } : {})
          }
          syntheticMessage = {
            audioMessage: {
              mimetype: zapoContent.mimetype,
              ptt: isPtt,
              ...(audioData.seconds !== undefined ? { seconds: audioData.seconds } : {}),
              ...(audioData.waveform ? { waveform: audioData.waveform } : {})
            }
          }
        } else if (content.sticker !== undefined) {
          const media = await resolveMediaInput(content.sticker)
          zapoContent = {
            type: 'sticker',
            media,
            mimetype: content.mimetype || 'image/webp',
            ...(content.isAnimated !== undefined ? { isAnimated: Boolean(content.isAnimated) } : {}),
            ...(contextInfo ? { contextInfo } : {})
          }
          syntheticMessage = { stickerMessage: { mimetype: 'image/webp' } }
        } else if (content.document !== undefined) {
          const media = await resolveMediaInput(content.document)
          zapoContent = {
            type: 'document',
            media,
            mimetype: content.mimetype || 'application/octet-stream',
            fileName: content.fileName || 'file',
            ...(content.caption !== undefined ? { caption: String(content.caption) } : {}),
            ...(content.jpegThumbnail ? { jpegThumbnail: ensureUint8(content.jpegThumbnail) } : {}),
            ...(contextInfo ? { contextInfo } : {})
          }
          syntheticMessage = { documentMessage: { fileName: zapoContent.fileName, mimetype: zapoContent.mimetype, caption: content.caption || '' } }
        } else if (content.contacts) {
          const list = content.contacts.contacts || []
          if (list.length === 1) {
            zapoContent = {
              contactMessage: {
                displayName: content.contacts.displayName || list[0].displayName || 'Contact',
                vcard: list[0].vcard
              }
            }
          } else {
            zapoContent = {
              contactsArrayMessage: {
                displayName: content.contacts.displayName || 'Contacts',
                contacts: list.map(c => ({ displayName: c.displayName || '', vcard: c.vcard }))
              }
            }
          }
          syntheticMessage = zapoContent
        } else if (content.location) {
          zapoContent = {
            locationMessage: {
              degreesLatitude: content.location.degreesLatitude,
              degreesLongitude: content.location.degreesLongitude,
              name: content.location.name,
              address: content.location.address
            }
          }
          syntheticMessage = zapoContent
        } else if (typeof content.text === 'string') {
          zapoContent = {
            type: 'text',
            text: content.text,
            ...(contextInfo ? { contextInfo } : {})
          }
          syntheticMessage = { extendedTextMessage: { text: content.text } }
        } else {
          // Raw Proto.IMessage passthrough
          const baseContent = normalizeGroupInviteMessage(unwrapButtonEnvelope(content))
          zapoContent = isNewsletter ? stripNewsletterMessageContextInfo(baseContent) : baseContent
          const sanitizedNodes = sanitizeAdditionalNodesForMessage(to, zapoContent, options.additionalNodes)
          if (sanitizedNodes.length) {
            sendOpts.customNodes = sanitizedNodes
          }
          if (options.additionalAttributes) {
            sendOpts.additionalAttributes = options.additionalAttributes
          }
          syntheticMessage = zapoContent
        }
      } else if (typeof content === 'string') {
        zapoContent = { type: 'text', text: content }
        syntheticMessage = { conversation: content }
      }

      let res: any
      try {
        res = await sendDirectWithLidFallback(to, zapoContent, sendOpts)
      } catch (err: any) {
        if (isNewsletter) {
          console.warn('[zapo-adapter] newsletter sendMessage failed:', to, err?.message || String(err))
        }
        throw err
      }
      const msgId = res?.id || options.messageId || generateMessageID()
      return {
        key: {
          remoteJid: to,
          fromMe: true,
          id: msgId,
          ...(isNewsletter ? { isNewsletter: true } : {}),
          ...(res?.serverId !== undefined ? { serverId: res.serverId, server_id: String(res.serverId) } : {})
        },
        message: syntheticMessage || {},
        messageTimestamp: Math.floor(Date.now() / 1000)
      }
    },

    async groupMetadata(jid) {
      const key = normalizeGroupKey(jid)
      const cached = groupMetaCache.get(key)
      if (cached && (Date.now() - cached.ts) < GROUP_META_TTL_MS) {
        return cached.data
      }
      if (wsReadyState === 3 && cached?.data) {
        console.warn('[zapo-adapter] groupMetadata returning cached data while disconnected:', key)
        return cached.data
      }
      const inFlight = groupMetaInFlight.get(key)
      if (inFlight) return await inFlight

      const promise = (async () => {
        try {
          let meta: any
          try {
            meta = await client.group.queryGroupMetadata(key)
          } catch (err) {
            if (!isQueryTimeoutError(err) || wsReadyState === 3) throw err
            await delay(1000)
            if (wsReadyState === 3) throw err
            meta = await client.group.queryGroupMetadata(key)
          }
          const mapped = mapGroupMetadataToBaileys(meta)
          if (mapped?.participants) {
            for (const p of mapped.participants) {
              if (p.lid && p.phoneNumber) rememberLidPair(p.lid, p.phoneNumber)
            }
          }
          if (mapped) {
            groupMetaCache.set(key, { data: mapped, ts: Date.now() })
            await syncCoreGroupMetadataCache(key, meta)
          }
          return mapped
        } catch (err: any) {
          const enrichedErr = enrichQueryTimeoutError(err)
          if (isQueryTimeoutError(err) || isClientDisconnectedError(err)) {
            console.warn(
              isQueryTimeoutError(err)
                ? '[zapo-adapter] groupMetadata timeout:'
                : '[zapo-adapter] groupMetadata skipped while disconnected:',
              key,
              enrichedErr?.message || String(enrichedErr)
            )
            if (cached?.data) return cached.data
          }
          throw enrichedErr
        } finally {
          groupMetaInFlight.delete(key)
        }
      })()

      groupMetaInFlight.set(key, promise)
      return await promise
    },

    async groupFetchAllParticipating() {
      const list = await client.group.queryAllGroups()
      const out: Record<string, any> = {}
      const now = Date.now()
      const syncTasks: Promise<void>[] = []
      for (const meta of list || []) {
        const mapped = mapGroupMetadataToBaileys(meta)
        if (mapped?.id) {
          const key = normalizeGroupKey(mapped.id)
          out[mapped.id] = mapped
          groupMetaCache.set(key, { data: mapped, ts: now })
          syncTasks.push(syncCoreGroupMetadataCache(key, meta))
        }
      }
      if (syncTasks.length) await Promise.all(syncTasks)
      return out
    },

    async groupParticipantsUpdate(jid, participants, action) {
      const list = (Array.isArray(participants) ? participants : [participants]).map(p => normalizeRecipientJid(String(p)))
      let results = []
      if (action === 'add') results = await client.group.addParticipants(jid, list)
      else if (action === 'remove') results = await client.group.removeParticipants(jid, list)
      else if (action === 'promote') results = await client.group.promoteParticipants(jid, list)
      else if (action === 'demote') results = await client.group.demoteParticipants(jid, list)
      else throw new Error(`Unsupported group action: ${action}`)
      return (results || []).map(r => ({
        status: String(r.code ?? (r.status === 'ok' ? 200 : 400)),
        jid: r.phoneNumber || r.jid,
        content: r.raw
      }))
    },

    async groupCreate(subject, participants = []) {
      const list = participants.map(p => normalizeRecipientJid(String(p)))
      const meta = await client.group.createGroup(subject, list)
      return mapGroupMetadataToBaileys(meta)
    },

    async groupLeave(jid) {
      const list = Array.isArray(jid) ? jid : [jid]
      await client.group.leaveGroup(list)
    },

    async groupUpdateSubject(jid, subject) {
      await client.group.setSubject(jid, String(subject || ''))
    },

    async groupUpdateDescription(jid, description) {
      await client.group.setDescription(jid, description === undefined ? null : description)
    },

    async groupSettingUpdate(jid, setting) {
      let res
      if (setting === 'announcement') res = await client.group.setSetting(jid, 'announcement', true)
      else if (setting === 'not_announcement') res = await client.group.setSetting(jid, 'announcement', false)
      else if (setting === 'locked') res = await client.group.setSetting(jid, 'restrict', true)
      else if (setting === 'unlocked') res = await client.group.setSetting(jid, 'restrict', false)
      else throw new Error(`Unsupported group setting: ${setting}`)
      groupMetaCache.delete(normalizeRecipientJid(String(jid || '')))
      return res
    },

    async groupInviteCode(jid) {
      return await client.group.queryInviteCode(jid)
    },

    async groupRevokeInvite(jid) {
      const res = await client.group.revokeInvite(jid)
      return res?.code || ''
    },

    async groupAcceptInvite(code) {
      const res = await client.group.joinGroupViaLink(code)
      return res?.groupJid || ''
    },

    async groupGetInviteInfo(code) {
      return await client.group.queryGroupInviteInfo(code)
    },

    async groupRequestParticipantsList(jid) {
      return await client.group.queryMembershipApprovalRequests(jid)
    },

    async groupRequestParticipantsUpdate(jid, participants, action) {
      const list = Array.isArray(participants) ? participants : [participants]
      if (action === 'approve') await client.group.approveMembershipRequests(jid, list)
      else await client.group.rejectMembershipRequests(jid, list)
      return list.map(j => ({ status: '200', jid: j }))
    },

    async groupAcceptInviteV4() {
      throw new Error('groupAcceptInviteV4 is not supported on zapo-js; use groupAcceptInvite(code)')
    },

    newsletter: client.newsletter,

    async newsletterMetadata(type: any, key?: any, role?: any) {
      if (key === undefined && type !== undefined) {
        const raw = String(type).trim()
        if (raw.endsWith('@newsletter')) {
          const meta = await fetchNewsletterMetadataWithFallback(raw, 'JID')
          return mapNewsletterMetadataToBaileys(meta)
        }
        const meta = await fetchNewsletterMetadataWithFallback(extractNewsletterInviteCode(raw), 'INVITE')
        return mapNewsletterMetadataToBaileys(meta)
      }
      const mode = String(type || 'jid').toLowerCase()
      const opts = role ? { viewRole: role } : undefined
      const meta = mode === 'invite'
        ? await fetchNewsletterMetadataWithFallback(extractNewsletterInviteCode(key), 'INVITE', opts)
        : await fetchNewsletterMetadataWithFallback(normalizeNewsletterJid(key), 'JID', opts)
      return mapNewsletterMetadataToBaileys(meta)
    },

    async newsletterCreate(name: string, description?: string, picture?: any) {
      let picBytes: Uint8Array | undefined
      if (picture !== undefined && picture !== null) {
        const resolved = await resolveMediaInput(picture)
        picBytes = resolved ? ensureUint8(Buffer.isBuffer(resolved) ? resolved : await toBuffer(resolved)) : undefined
      }
      const meta = await client.newsletter.create({
        name: String(name || ''),
        ...(description !== undefined ? { description: String(description) } : {}),
        ...(picBytes ? { picture: picBytes } : {})
      })
      return mapNewsletterMetadataToBaileys(meta)
    },

    async newsletterUpdateName(jid: string, name: string) {
      const meta = await client.newsletter.update(normalizeNewsletterJid(jid), { name: String(name || '') })
      return mapNewsletterMetadataToBaileys(meta)
    },

    async newsletterUpdateDescription(jid: string, description: string) {
      const meta = await client.newsletter.update(normalizeNewsletterJid(jid), { description: String(description || '') })
      return mapNewsletterMetadataToBaileys(meta)
    },

    async newsletterUpdatePicture(jid: string, content: any) {
      const resolved = await resolveMediaInput(content)
      const picBytes = ensureUint8(Buffer.isBuffer(resolved) ? resolved : await toBuffer(resolved))
      const meta = await client.newsletter.update(normalizeNewsletterJid(jid), { picture: picBytes })
      return mapNewsletterMetadataToBaileys(meta)
    },

    async newsletterRemovePicture(jid: string) {
      const meta = await client.newsletter.update(normalizeNewsletterJid(jid), { picture: null })
      return mapNewsletterMetadataToBaileys(meta)
    },

    async newsletterReactionMode(jid: string, mode: string) {
      const meta = await client.newsletter.update(normalizeNewsletterJid(jid), {
        reactionCodesSetting: String(mode || 'ALL').toUpperCase() as any
      })
      return mapNewsletterMetadataToBaileys(meta)
    },

    async newsletterReactMessage(jid: string, serverId: number | string, reaction?: string | null) {
      const emoji = reaction === undefined || reaction === null ? '' : String(reaction)
      return await client.newsletter.react({
        newsletterJid: normalizeNewsletterJid(jid),
        parentMessageServerId: Number(serverId),
        reactionCode: emoji,
        revoke: emoji.length === 0
      })
    },

    async newsletterFollow(jid: string) {
      return await client.newsletter.follow(normalizeNewsletterJid(jid))
    },

    async newsletterUnfollow(jid: string) {
      return await client.newsletter.unfollow(normalizeNewsletterJid(jid))
    },

    async newsletterMute(jid: string, type: 'admin' | 'follower' = 'follower') {
      return await client.newsletter.mute({
        newsletterJid: normalizeNewsletterJid(jid),
        type: type === 'admin' ? 'admin' : 'follower',
        mute: true
      })
    },

    async newsletterUnmute(jid: string, type: 'admin' | 'follower' = 'follower') {
      return await client.newsletter.mute({
        newsletterJid: normalizeNewsletterJid(jid),
        type: type === 'admin' ? 'admin' : 'follower',
        mute: false
      })
    },

    async newsletterAction(jid: string, action: string) {
      const target = normalizeNewsletterJid(jid)
      if (action === 'follow') return await client.newsletter.follow(target)
      if (action === 'unfollow') return await client.newsletter.unfollow(target)
      if (action === 'mute') return await client.newsletter.mute({ newsletterJid: target, type: 'follower', mute: true })
      if (action === 'unmute') return await client.newsletter.mute({ newsletterJid: target, type: 'follower', mute: false })
      throw new Error(`Unsupported newsletter action: ${action}`)
    },

    async newsletterDelete(jid: string) {
      return await client.newsletter.delete(normalizeNewsletterJid(jid))
    },

    async newsletterSubscribers(jid: string) {
      const meta = await fetchNewsletterMetadataWithFallback(normalizeNewsletterJid(jid), 'JID')
      return { subscribers: meta?.subscribersCount ?? 0 }
    },

    async newsletterAdminCount(jid: string) {
      return await client.newsletter.fetchAdminInfo(normalizeNewsletterJid(jid))
    },

    async newsletterChangeOwner(jid: string, userJid: string) {
      return await client.newsletter.changeOwner({
        newsletterJid: normalizeNewsletterJid(jid),
        userJid: normalizeRecipientJid(String(userJid || ''))
      })
    },

    async newsletterDemote(jid: string, userJid: string) {
      return await client.newsletter.demoteAdmin({
        newsletterJid: normalizeNewsletterJid(jid),
        userJid: normalizeRecipientJid(String(userJid || ''))
      })
    },

    async newsletterSubscribed() {
      const list = await client.newsletter.listSubscribed()
      return (list || []).map(mapNewsletterMetadataToBaileys).filter(Boolean)
    },

    async newsletterFetchAllParticipating() {
      const list = await client.newsletter.listSubscribed()
      const out: Record<string, any> = {}
      for (const meta of list || []) {
        const mapped = mapNewsletterMetadataToBaileys(meta)
        if (mapped?.id) out[mapped.id] = mapped
      }
      return out
    },

    async newsletterSubscribeUpdates(jid: string) {
      return await client.newsletter.subscribeLiveUpdates(normalizeNewsletterJid(jid))
    },

    async subscribeNewsletterUpdates(jid: string) {
      return await client.newsletter.subscribeLiveUpdates(normalizeNewsletterJid(jid))
    },

    async newsletterFetchMessages(typeOrJid: any, keyOrCount?: any, countOrSince?: any, after?: any) {
      const first = String(typeOrJid || '')
      if (first.toLowerCase() === 'jid' || first.toLowerCase() === 'invite') {
        const newsletterJid = first.toLowerCase() === 'invite'
          ? (await fetchNewsletterMetadataWithFallback(extractNewsletterInviteCode(keyOrCount), 'INVITE'))?.jid
          : normalizeNewsletterJid(keyOrCount)
        if (!newsletterJid) throw new Error('Could not resolve newsletter JID')
        return await client.newsletter.fetchMessages({
          newsletterJid,
          count: Number(countOrSince || 50),
          ...(after !== undefined ? { after: Number(after) } : {})
        })
      }
      const opts = (countOrSince && typeof countOrSince === 'object') ? countOrSince : {}
      return await client.newsletter.fetchMessages({
        newsletterJid: normalizeNewsletterJid(first),
        count: Number(keyOrCount || 50),
        ...opts
      })
    },

    async newsletterFetchUpdates(jid: string, count = 50, options: any = {}) {
      return await client.newsletter.fetchMessageUpdates({
        newsletterJid: normalizeNewsletterJid(jid),
        count: Number(count),
        ...options
      })
    },

    async newsletterSearch(searchText: string, options: any = {}) {
      return await client.newsletter.searchDirectory({
        searchText: String(searchText || ''),
        ...options
      })
    },

    async newsletterUploadMedia(input: any = {}) {
      const resolved = await resolveMediaInput(input.media)
      return await client.newsletter.uploadMedia({
        type: input.type || 'image',
        media: resolved,
        mimetype: input.mimetype
      })
    },

    async newsletterVotePoll(jid: string, serverId: number | string, votes: any, contentType?: any) {
      return await client.newsletter.votePoll({
        newsletterJid: normalizeNewsletterJid(jid),
        parentMessageServerId: Number(serverId),
        votes: Array.isArray(votes) ? votes : [votes],
        ...(contentType !== undefined ? { contentType } : {})
      })
    },

    async newsletterSendViewReceipt(jid: string, serverIds: any) {
      const list = (Array.isArray(serverIds) ? serverIds : [serverIds]).map(Number).filter(n => Number.isFinite(n) && n > 0)
      if (!list.length) return
      return await client.newsletter.sendViewReceipt({
        newsletterJid: normalizeNewsletterJid(jid),
        itemServerIds: list
      })
    },

    async profilePictureUrl(jid, type = 'image') {
      const targetJid = String(jid || '').trim()
      if (!targetJid || isStatusBroadcastJid(targetJid) || isBroadcastJid(targetJid)) {
        return null
      }
      if (isNewsletterJid(targetJid)) {
        try {
          const meta = await fetchNewsletterMetadataWithFallback(normalizeNewsletterJid(targetJid), 'JID', {
            fetchFullImage: type === 'image'
          })
          const pic = type === 'image' ? (meta?.picture || meta?.preview) : (meta?.preview || meta?.picture)
          const rawUrl = pic?.url || pic?.directPath
          if (rawUrl) {
            return rawUrl.startsWith('http')
              ? rawUrl
              : `https://mmg.whatsapp.net${rawUrl}`
          }
        } catch (err: any) {
          console.warn('[zapo-adapter] newsletter profilePictureUrl failed:', err?.message || err)
        }
        return null
      }
      const picType = type === 'image' ? 'image' : 'preview'
      const res = await client.profile.getProfilePicture(targetJid, picType)
      return res?.url || null
    },

    business: (client as any).business,

    async getBusinessProfile(jid: string | string[]) {
      const isBatch = Array.isArray(jid)
      const rawList = isBatch ? jid : [jid]
      const targets: string[] = []
      for (const item of rawList) {
        const raw = String(item || '').trim()
        if (!raw) continue
        const normalized = jidNormalizedUser(normalizeRecipientJid(raw))
        if (!normalized || isGroupJid(normalized) || isNewsletterJid(normalized) || isStatusBroadcastJid(normalized)) {
          continue
        }
        targets.push(normalized)
      }
      if (!targets.length) return isBatch ? [] : null
      const profiles = await (client as any).business.getBusinessProfile(targets)
      const mapped = (profiles || []).map(mapBusinessProfileToBaileys).filter(Boolean)
      return isBatch ? mapped : (mapped[0] || null)
    },

    async getBussinessProfile(jid: string | string[]) {
      return await sock.getBusinessProfile(jid)
    },

    async updateProfilePicture(jid, content) {
      const bytes = await resolveMediaInput(content)
      const u8 = Buffer.isBuffer(bytes) ? new Uint8Array(bytes) : bytes
      const selfJid = sock.user?.id
      const target = jid && selfJid && !areJidsSameUser(jid, selfJid) ? jid : undefined
      return await client.profile.setProfilePicture(u8, target)
    },

    async removeProfilePicture(jid) {
      const selfJid = sock.user?.id
      const target = jid && selfJid && !areJidsSameUser(jid, selfJid) ? jid : undefined
      return await client.profile.deleteProfilePicture(target)
    },

    async updateProfileStatus(status) {
      return await client.profile.setStatus(String(status || ''))
    },

    async updateProfileName(name) {
      return await client.profile.setPushName(String(name || ''))
    },

    async fetchStatus(...jids) {
      const list = jids.flat().filter(Boolean)
      if (!list.length) return []
      if (list.length === 1) {
        const res = await client.profile.getStatus(list[0])
        return { status: res?.status || '' }
      }
      const out = []
      for (const j of list) {
        try {
          const res = await client.profile.getStatus(j)
          out.push({ id: j, status: res?.status || '' })
        } catch {
          out.push({ id: j, status: '' })
        }
      }
      return out
    },

    async fetchBlocklist() {
      const res = await client.privacy.getBlocklist()
      return res?.jids ? [...res.jids] : []
    },

    async updateBlockStatus(jid, action) {
      if (action === 'block') return await client.privacy.blockUser(jid)
      return await client.privacy.unblockUser(jid)
    },

    async onWhatsApp(...jids) {
      const rawList = jids.flat().filter(Boolean)
      if (!rawList.length) return []
      const numbers = rawList.map(j => String(j).replace(/@.+$/, '').replace(/[^0-9]/g, '')).filter(Boolean)
      if (!numbers.length) return []
      try {
        const results = await client.profile.getLidsByPhoneNumbers(numbers)
        return rawList.map((raw, idx) => {
          const num = numbers[idx]
          const match = results.find(r => r.phoneJid?.startsWith(num + '@') || r.pnJid?.startsWith(num + '@')) || results[idx]
          if (match && match.status !== 'out') {
            const jid = `${num}@s.whatsapp.net`
            if (match.lidJid) rememberLidPair(match.lidJid, jid)
            return { exists: true, jid, lid: match.lidJid || undefined }
          }
          return { exists: false, jid: `${num}@s.whatsapp.net` }
        })
      } catch {
        return numbers.map(num => ({ exists: true, jid: `${num}@s.whatsapp.net` }))
      }
    },

    async sendPresenceUpdate(type, toJid) {
      if (type === 'available' || type === 'unavailable') {
        return await client.presence.send(type)
      }
      if (!toJid || isNewsletterJid(String(toJid))) return
      if (type === 'composing') return await client.presence.sendChatstate(toJid, { state: 'composing' })
      if (type === 'recording') return await client.presence.sendChatstate(toJid, { state: 'composing', media: 'audio' })
      if (type === 'paused') return await client.presence.sendChatstate(toJid, { state: 'paused' })
    },

    async presenceSubscribe(jid) {
      if (isNewsletterJid(String(jid || ''))) return
      return await client.presence.subscribe(jid)
    },

    async readMessages(keys = []) {
      const byChat = new Map<string, any[]>()
      const newsletterViews = new Map<string, number[]>()
      for (const k of Array.isArray(keys) ? keys : [keys]) {
        if (!k?.remoteJid) continue
        if (isNewsletterJid(String(k.remoteJid))) {
          const sid = resolveNewsletterServerId(k)
          if (sid) {
            if (!newsletterViews.has(k.remoteJid)) newsletterViews.set(k.remoteJid, [])
            newsletterViews.get(k.remoteJid)!.push(sid)
          }
          continue
        }
        if (!k?.id) continue
        if (!byChat.has(k.remoteJid)) byChat.set(k.remoteJid, [])
        byChat.get(k.remoteJid)!.push(k)
      }
      for (const [chatJid, list] of byChat.entries()) {
        const participant = list[0].participant
        await client.message.sendReceipt(
          chatJid,
          list.map(x => x.id),
          { type: 'read', ...(participant ? { participant } : {}) }
        ).catch(() => {})
      }
      for (const [newsletterJid, serverIds] of newsletterViews.entries()) {
        await client.newsletter.sendViewReceipt({
          newsletterJid,
          itemServerIds: serverIds
        }).catch(() => {})
      }
    },

    async rejectCall(callId, callFrom) {
      if (!callId) return
      await client.lowlevel.sendNode({
        tag: 'call',
        attrs: {
          to: callFrom || '',
          id: generateMessageID('CALL')
        },
        content: [
          {
            tag: 'reject',
            attrs: {
              'call-id': callId,
              'call-creator': callFrom || '',
              count: '0'
            }
          }
        ]
      }).catch(() => {})
    },

    async downloadMediaMessage(msg: any, type = 'buffer', options: any = {}) {
      return await downloadMediaMessage(msg, type, options, {
        zapoStore,
        sessionId,
        sock,
        reuploadRequest: (target: any) => sock.updateMediaMessage(target)
      })
    },

    async updateMediaMessage(msg) {
      const target = msg?.key && msg?.message ? msg : null
      if (!target) return msg
      const retry = await client.message.requestMediaReupload(target)
      if (retry?.result === 'success' && retry.directPath) {
        const mtype = getContentType(target.message)
        if (mtype && target.message[mtype]) {
          target.message[mtype].directPath = retry.directPath
        }
      }
      return target
    },

    async requestPairingCode(phoneNumber: string, customPairingCodeOrNotify?: string | boolean, customCode?: string) {
      const clean = String(phoneNumber || '').replace(/[^0-9]/g, '')
      if (typeof startConnect === 'function' && !connectStarted) {
        startConnect()
      }
      if (typeof customPairingCodeOrNotify === 'string') {
        const trimmed = customPairingCodeOrNotify.trim()
        return await client.auth.requestPairingCode(clean, true, trimmed || undefined)
      }
      const shouldNotify = typeof customPairingCodeOrNotify === 'boolean' ? customPairingCodeOrNotify : true
      const normalizedCustom = typeof customCode === 'string' && customCode.trim() ? customCode.trim() : undefined
      return await client.auth.requestPairingCode(clean, shouldNotify, normalizedCustom)
    },

    async chatModify(mod, jid) {
      if (mod?.clear) {
        return await client.chat?.clear?.(jid).catch(() => {})
      }
      if (mod?.archive !== undefined) {
        return await client.chat?.archive?.(jid, Boolean(mod.archive)).catch(() => {})
      }
      if (mod?.pin !== undefined) {
        return await client.chat?.pin?.(jid, Boolean(mod.pin)).catch(() => {})
      }
      if (mod?.mute !== undefined) {
        return await client.chat?.mute?.(jid, mod.mute).catch(() => {})
      }
    },

    async logout() {
      await client.logout().catch(() => {})
    },

    async end() {
      wsReadyState = 3
      await client.disconnect().catch(() => {})
    }
  }

  syncIdentityFromClient()

  const socketVaultEntry = { zapoStore, sessionId, sock }
  _mediaVault.sockets.add(socketVaultEntry)
  ev.on('messages.upsert', (payload: any) => {
    for (const msg of payload?.messages || []) {
      if (msg?.message) {
        recordMediaInVault(msg.key?.id, msg.key, msg.message, msg.messageTimestamp)
      }
    }
  })
  ev.on('messages.update', (updates: any) => {
    for (const item of updates || []) {
      if (item?.key?.id && item?.update?.message) {
        recordMediaInVault(item.key.id, item.key, item.update.message)
      }
    }
  })

  // --- Wire zapo-js events -> Baileys events ---

  client.on('auth_qr', ({ qr }) => {
    ev.emit('connection.update', { qr, connection: 'connecting' })
  })

  client.on('auth_pairing_code', ({ code }) => {
    ev.emit('connection.update', { pairingCode: code })
  })

  client.on('auth_paired', async ({ credentials }) => {
    try {
      syncIdentityFromClient()
      await zapoStore.flush(sessionId).catch(() => {})
      ev.emit('creds.update', {
        registered: true,
        me: credentials?.meJid ? {
          id: jidNormalizedUser(credentials.meJid),
          lid: credentials.meLid ? jidNormalizedUser(credentials.meLid) : undefined
        } : undefined
      })
      ev.emit('connection.update', { isNewLogin: true })
    } catch (err: any) {
      console.warn('[zapo-adapter] auth_paired handler failed:', err?.message || String(err))
    }
  })

  client.on('connection', (event) => {
    if (event.status === 'open') {
      wsReadyState = 1
      syncIdentityFromClient()
      ev.emit('creds.update', sock.authState.creds)
      ev.emit('connection.update', {
        connection: 'open',
        isNewLogin: Boolean(event.isNewLogin),
        isOnline: true,
        receivedPendingNotifications: true
      })
    } else if (event.status === 'close') {
      wsReadyState = 3
      const statusCode = mapDisconnectCode(event.reason, event.code, event.isLogout)
      const err: any = new Error(event.reason || 'connection_closed')
      err.output = { statusCode }
      ev.emit('connection.update', {
        connection: 'close',
        isOnline: false,
        lastDisconnect: { error: err, date: new Date() }
      })
    }
  })

  client.on('message', (event) => {
    try {
      const k = event.key || {}
      if (k.remoteJid && k.remoteJidAlt) {
        rememberLidPair(k.remoteJid, k.remoteJidAlt)
        rememberLidPair(k.remoteJidAlt, k.remoteJid)
      }
      if (k.participant && k.participantAlt) {
        rememberLidPair(k.participant, k.participantAlt)
        rememberLidPair(k.participantAlt, k.participant)
      }
      if (!k.remoteJid || !k.id) return
      const rawPlainMsg = toPlainMessageObject(event.message)
      if (!shouldForwardIncomingMessage(rawPlainMsg)) return
      const plainMsg = normalizeIncomingButtonResponse(rawPlainMsg)
      const isNewsletterMsg = Boolean(k.isNewsletter || isNewsletterJid(String(k.remoteJid)))
      const serverId = k.serverId ?? (k.server_id !== undefined ? Number(k.server_id) : undefined)
      const webMsgObj = {
        key: {
          remoteJid: k.remoteJid,
          fromMe: Boolean(k.fromMe),
          id: k.id,
          ...(k.participant ? { participant: k.participant } : {}),
          ...(k.remoteJidAlt ? { remoteJidAlt: k.remoteJidAlt } : {}),
          ...(k.participantAlt ? { participantAlt: k.participantAlt } : {})
        },
        message: plainMsg,
        messageTimestamp: event.timestampSeconds || Math.floor(Date.now() / 1000),
        pushName: event.pushName || (k.fromMe ? sock.user?.name : undefined) || undefined,
        ...(k.participant ? { participant: k.participant } : {})
      }
      if (event.message) {
        const saved = recordMediaInVault(k.id, k, event.message, event.timestampSeconds)
        if (saved?.isViewOnce) {
          persistMediaToZapoStore(zapoStore, sessionId, k, event.message, event.timestampSeconds).catch(() => {})
        }
      }
      const webMsg: any = proto?.WebMessageInfo?.fromObject
        ? proto.WebMessageInfo.fromObject(webMsgObj)
        : webMsgObj
      if (event.message && webMsg?.message) {
        try {
          Object.defineProperty(webMsg.message, '__zapoRaw', {
            value: event.message.__zapoRaw || event.message,
            enumerable: false,
            configurable: true
          })
        } catch {}
      }
      if (isNewsletterMsg && webMsg?.key) {
        webMsg.key.isNewsletter = true
        if (serverId !== undefined && Number.isFinite(Number(serverId))) {
          webMsg.key.serverId = Number(serverId)
          webMsg.key.server_id = String(serverId)
          webMsg.newsletterServerId = Number(serverId)
        }
      }
      ev.emit('messages.upsert', {
        messages: [webMsg],
        type: event.offline ? 'append' : 'notify'
      })
    } catch (err) {
      console.warn('[zapo-adapter] message event error:', err?.message || err)
    }
  })

  client.on('message_protocol', (event) => {
    try {
      const pm = event.protocolMessage
      if (!pm) return
      // Type 0 === REVOKE
      if (pm.type === 0 && pm.key) {
        ev.emit('message.delete', {
          keys: [pm.key],
          key: pm.key
        })
      }
    } catch {}
  })

  client.on('group', (event) => {
    try {
      const info = buildStubMessageFromGroupEvent(event)
      if (!info) return
      const { groupJid, authorJid, stubType, stubParams, pJids } = info

      if (event.action === 'add' || event.action === 'remove' || event.action === 'promote' || event.action === 'demote' || event.action === 'invite') {
        const participants = (event.participants || []).map(p => ({
          id: p.phoneJid || p.jid || p.lidJid || '',
          jid: p.phoneJid || p.jid || p.lidJid || '',
          lid: p.lidJid || undefined,
          phoneNumber: p.phoneJid || undefined,
          admin: p.role === 'superadmin' || p.role === 'admin' ? p.role : null
        }))
        groupMetaCache.delete(normalizeRecipientJid(String(groupJid || '')))
        ev.emit('group-participants.update', {
          id: groupJid,
          participants,
          action: event.action === 'invite' ? 'add' : event.action,
          author: authorJid
        })
      } else if (event.action === 'created_membership_requests' || event.action === 'revoked_membership_requests' || event.action === 'membership_approval_request') {
        for (const req of event.membershipRequests || []) {
          ev.emit('group.join-request', {
            id: groupJid,
            author: authorJid,
            participant: req.phoneJid || req.jid,
            participantPn: req.phoneJid,
            action: event.action === 'revoked_membership_requests' ? 'revoked' : 'created',
            method: event.requestMethod
          })
        }
      } else {
        groupMetaCache.delete(normalizeRecipientJid(String(groupJid || '')))
        const update: Record<string, any> = { id: groupJid, author: authorJid }
        if (event.subject !== undefined) update.subject = event.subject
        if (event.description !== undefined) update.desc = event.description
        if (event.code !== undefined) update.inviteCode = event.code
        if (event.action === 'announce') update.announce = Boolean(event.enabled)
        if (event.action === 'restrict') update.restrict = Boolean(event.enabled)
        if (event.action === 'ephemeral') update.ephemeral = event.expirationSeconds
        ev.emit('groups.update', [update])
      }

      if (stubType != null && stubParams.length) {
        ev.emit('messages.upsert', {
          type: 'notify',
          messages: [{
            key: {
              remoteJid: groupJid,
              fromMe: false,
              id: event.stanzaId || generateMessageID(),
              ...(authorJid ? { participant: authorJid } : {})
            },
            messageStubType: stubType,
            messageStubParameters: stubParams,
            messageTimestamp: event.timestampSeconds || Math.floor(Date.now() / 1000)
          }]
        })
      }
    } catch (err) {
      console.warn('[zapo-adapter] group event error:', err?.message || err)
    }
  })

  client.on('presence', (event) => {
    const id = event.chatJid
    if (!id) return
    ev.emit('presence.update', {
      id,
      presences: {
        [id]: {
          lastKnownPresence: event.type === 'available' ? 'available' : 'unavailable',
          lastSeen: event.lastSeen?.timestampSeconds
        }
      }
    })
  })

  client.on('chatstate', (event) => {
    const id = event.chatJid
    const sender = event.participantJid || id
    if (!id || !sender) return
    ev.emit('presence.update', {
      id,
      presences: {
        [sender]: {
          lastKnownPresence: event.state === 'composing'
            ? (event.media === 'audio' ? 'recording' : 'composing')
            : (event.state || 'paused')
        }
      }
    })
  })

  client.on('call', (event) => {
    ev.emit('call', [{
      id: event.callId,
      from: event.callerPnJid || event.callCreatorJid || event.senderLidJid,
      status: event.type === 'offer' ? 'ringing' : (event.type || 'unknown'),
      isVideo: Boolean(event.isVideo),
      isGroup: Boolean(event.groupJid)
    }])
  })

  client.on('debug_transport_node_in', ({ node }) => {
    if (node?.tag === 'notification' && node.attrs?.type === 'w:gp2') {
      wsEmitter.emit('CB:notification,type:w:gp2', node)
    }
  })

  client.on('mex_notification', (event) => {
    if (event.kind === 'lid_change' && event.oldLidJid && event.newLidJid) {
      const pn = sock.isLid?.[event.oldLidJid]
      if (pn) rememberLidPair(event.newLidJid, pn)
    }
  })

  client.on('newsletter', (event) => {
    ev.emit('newsletter.update', event)
  })

  client.on('newsletter_message_update', (event) => {
    const upd: any = event?.update
    ev.emit('newsletter.update', event)
    if (upd?.kind === 'reaction') {
      ev.emit('newsletter.reaction', {
        id: event.chatJid,
        server_id: event.parentMessageServerId !== undefined ? String(event.parentMessageServerId) : undefined,
        reaction: upd.reactions,
        revoked: Boolean(upd.revoked),
        isSender: Boolean(upd.isSender)
      })
    } else if (upd?.kind === 'views_update' || upd?.views !== undefined) {
      ev.emit('newsletter.view', {
        id: event.chatJid,
        server_id: event.parentMessageServerId !== undefined ? String(event.parentMessageServerId) : undefined,
        count: upd.views
      })
    } else if (upd?.kind === 'edit' && upd.message) {
      ev.emit('messages.update', [{
        key: {
          remoteJid: event.chatJid,
          id: event.stanzaId,
          isNewsletter: true,
          ...(event.parentMessageServerId !== undefined ? { serverId: event.parentMessageServerId, server_id: String(event.parentMessageServerId) } : {})
        },
        update: { message: toPlainMessageObject(upd.message) }
      }])
    } else if (upd?.kind === 'revoke') {
      ev.emit('message.delete', {
        keys: [{
          remoteJid: event.chatJid,
          id: event.stanzaId,
          isNewsletter: true,
          ...(event.parentMessageServerId !== undefined ? { serverId: event.parentMessageServerId, server_id: String(event.parentMessageServerId) } : {})
        }]
      })
    }
  })

  // Start connecting once the caller attaches connection.update (so auth_qr is never missed)
  wsReadyState = 0
  let connectStarted = false
  const startConnect = () => {
    if (connectStarted) return
    connectStarted = true
    ev.emit('connection.update', { connection: 'connecting' })
    client.connect().catch((err) => {
      const msg = err?.message || String(err)
      if (!/disconnected|closed/i.test(msg)) {
        const statusCode = DisconnectReason.connectionLost
        const wrapped: any = err instanceof Error ? err : new Error(msg)
        wrapped.output = { statusCode }
        wsReadyState = 3
        ev.emit('connection.update', {
          connection: 'close',
          isOnline: false,
          lastDisconnect: { error: wrapped, date: new Date() }
        })
      }
    })
  }
  ev.on('newListener', (eventName) => {
    if (eventName === 'connection.update' && !connectStarted) {
      queueMicrotask(startConnect)
    }
  })
  const fallbackTimer = setTimeout(startConnect, 2000)
  if (typeof fallbackTimer.unref === 'function') fallbackTimer.unref()

  return sock
}

Object.assign(makeWASocket as any, {
  makeWASocket,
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
  listMexArgoWireTypeNames,
  createZapoStore,
  createZapoFileBackend,
  createZapoSqliteStore,
  createZapoSqliteBackend,
  createSqliteStore,
  openSqliteConnection,
  ensureSqliteMigrations,
  S_WHATSAPP_NET,
  DEFAULT_ORIGIN,
  STORIES_JID,
  META_AI_JID,
  Browsers,
  isJidGroup,
  isJidBroadcast,
  isJidStatusBroadcast,
  isJidUser,
  isJidNewsletter,
  isLidUser,
  isJidBot,
  isHostedJid,
  jidEncode,
  BufferJSON,
  initAuthCreds,
  makeInMemoryStore,
  getAggregateVotesInPollMessage,
  proto,
  WAProto,
  WAMessageStubType,
  DisconnectReason,
  MessageType,
  Mimetype,
  delay,
  generateMessageID,
  generateMessageIDV2,
  jidDecode,
  jidNormalizedUser,
  areJidsSameUser,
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
  useMultiFileAuthState,
  useSqliteAuthState,
  FETCH_NEWSLETTER_ARGO_WIRE
})

export default makeWASocket
