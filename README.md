# zapo-adapter

A drop-in **Baileys-compatible** `WASocket` adapter and lossless persistent JSON store built on top of [`zapo-js`](https://www.npmjs.com/package/zapo-js).
NPM package: [`https://www.npmjs.com/package/zapo-baileys`](https://www.npmjs.com/package/zapo-baileys)
GitHub repository: [`github:iyayn-ajah/zapo-baileys-adapter`](https://github.com/iyayn-ajah/zapo-baileys-adapter)

## Table of Contents

- [Requirements](#requirements)
- [Installation](#installation)
- [Quick Start](#quick-start)
- [`makeWASocket(options)`](#makewasocketoptions)
- [Pairing Code (QR & Custom Code)](#pairing-code-qr--custom-code)
- [`sock.sendMessage(jid, content, options)`](#socksendmessagejid-content-options)
  - [Send Options](#send-options)
  - [Text, Reply, Mentions & View-Once](#text-reply-mentions--view-once)
  - [Image, Video, GIF, PTV, Sticker & Document](#image-video-gif-ptv-sticker--document)
  - [Audio & Voice Notes (VN / PTT)](#audio--voice-notes-vn--ptt)
  - [Location, Contacts & Polls](#location-contacts--polls)
  - [Reactions, Edit, Delete & Forward](#reactions-edit-delete--forward)
  - [Buttons, Interactive, Lists & Templates](#buttons-interactive-lists--templates)
  - [Raw Protobuf Passthrough](#raw-protobuf-passthrough)
  - [Return Value](#return-value)
- [`relayMessage` & `error=479` Protection](#relaymessage--error479-protection)
- [Media & Message Builder Helpers](#media--message-builder-helpers)
- [Groups API](#groups-api)
- [Profile, Privacy, Presence, Chats & Calls](#profile-privacy-presence-chats--calls)
- [Events (`sock.ev`)](#events-sockev)
- [LID / PN Mapping](#lid--pn-mapping)
- [Store & Multi-Session Support](#store--multi-session-support)
- [JID Utilities](#jid-utilities)
- [Receiving Messages & Bot Compatibility](#receiving-messages--bot-compatibility)
- [Exports & Subpaths](#exports--subpaths)
- [Direct `zapo-js` Access](#direct-zapo-js-access)
- [Troubleshooting](#troubleshooting)
- [Local Workbench](#local-workbench)

---

## Requirements

- **Node.js `>=20.9.0`** — supports **Node.js 20, 22, and 24+**, including native `require(esm)`, `node:` built-in specifiers, and native TypeScript type-stripping on Node 24+.
- **Zero native addons** — no `node-gyp` or C++ compiler required.
- **Optional: `ffmpeg`** (compiled with `libopus`) in `PATH` for automatic Voice Note (PTT) transcoding to mono 48 kHz OGG/Opus and real 64-byte waveform + duration calculation. If `ffmpeg` is absent, audio sends gracefully without crashing.

---

## Installation

Choose any alias in your project's `package.json`:

### As a replacement for `zapo-baileys`
```json
{
  "dependencies": {
    "zapo-baileys": "npm:zapo-baileys"
  }
}
```

### As a replacement for `baileys`
```json
{
  "dependencies": {
    "baileys": "npm:zapo-baileys"
  }
}
```

### As a replacement for `@whiskeysockets/baileys`
```json
{
  "dependencies": {
    "@whiskeysockets/baileys": "npm:zapo-baileys"
  }
}
```

### As an alias for `zapo-js`
```json
{
  "dependencies": {
    "zapo-js": "npm:zapo-baileys"
  }
}
```

> Upstream `zapo-js` is aliased internally as `zapo-js-core` (`npm:zapo-js@^1.14.0`), so this package can be installed under the `"zapo-js"` name without circular import conflicts.

Then run:
```bash
npm install
```

---

## Quick Start

### ESM
```js
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  Browsers,
  isJidGroup,
  jidNormalizedUser
} from 'zapo-baileys'

async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState('./sessions')
  const { version } = await fetchLatestBaileysVersion()

  const sock = makeWASocket({
    version,
    auth: state,
    browser: Browsers.ubuntu('Chrome'),
    markOnlineOnConnect: true
  })

  sock.ev.on('creds.update', saveCreds)

  sock.ev.on('connection.update', ({ connection, qr, pairingCode, lastDisconnect }) => {
    if (qr) console.log('Scan QR:', qr)
    if (pairingCode) console.log('Pairing code:', pairingCode)
    if (connection === 'open') console.log('Connected:', sock.user?.id)
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode
      const shouldReconnect = code !== DisconnectReason.loggedOut
      console.log('Disconnected:', code, 'reconnect:', shouldReconnect)
      if (shouldReconnect) startBot()
    }
  })

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return
    const msg = messages[0]
    if (!msg?.message || msg.key.fromMe) return

    const from = msg.key.remoteJid
    const text = msg.message.conversation || msg.message.extendedTextMessage?.text || ''

    if (text === '!ping') {
      await sock.sendMessage(
        isJidGroup(from) ? from : jidNormalizedUser(from),
        { text: 'Pong!' },
        { quoted: msg }
      )
    }
  })
}

startBot()
```

### CommonJS (Node.js 22 / 24+)
```js
const { makeWASocket, useMultiFileAuthState, DisconnectReason } = require('zapo-baileys')
```

### TypeScript (Node.js 24 native strip-types)
```bash
node --experimental-strip-types app.ts
```

Type definitions are included via `zapo-adapter.d.ts` and `zapo-store.d.ts`. The `.ts` source modules (`zapo-adapter.ts`, `zapo-store.ts`) are compatible with `--experimental-strip-types --no-experimental-transform-types`.

---

## `makeWASocket(options)`

| Option | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `auth` | `{ creds, keys }` | — | Auth state returned by `useMultiFileAuthState(dir)`. |
| `zapoStore` | `ZapoStore` | auto | Explicit store instance (otherwise inferred from `auth` via `WeakMap`, or shared `./sessions`). |
| `sessionId` | `string` | `'default'` | Session identifier inside the store. |
| `version` | `number[] \| string` | auto | WhatsApp Web version tuple (e.g. `[2, 3000, ...]`) or dotted string. |
| `connectTimeoutMs` | `number` | `60000` | Socket connect timeout in milliseconds. |
| `markOnlineOnConnect` | `boolean` | `true` | Send available presence when connected. |
| `syncFullHistory` | `boolean` | `false` | Enable full history sync in `zapo-js`. |
| `media` | `WaMediaConfig` | built-in | Override the built-in voice-note/waveform `WaMediaProcessor` passed to `WaClient`. |

---

## Pairing Code (QR & Custom Code)

`sock.requestPairingCode(...)` automatically starts the connection if it has not begun yet, emits `{ pairingCode }` on `connection.update`, and supports both Baileys and `zapo-js` signatures:

```js
// 1. Auto-generated 8-character pairing code
const code = await sock.requestPairingCode('6281234567890')

// 2. Custom 8-character Crockford base32 code (Baileys-style; hyphens optional)
const customCode = await sock.requestPairingCode('6281234567890', 'ABCD-1234')

// 3. zapo-js-style signature: (phoneNumber, shouldShowPushNotification, customCode)
const silentCode = await sock.requestPairingCode('6281234567890', false, 'ABCD1234')
```

> Custom pairing codes must be 8 characters from Crockford base32 (`0-9`, `A-Z` excluding `I`, `L`, `O`, `U`).

---

## `sock.sendMessage(jid, content, options)`

Supports both standard Baileys payloads and a plain string shorthand (`sock.sendMessage(jid, 'Hello')`). Recipient JIDs are normalized automatically.

### Send Options

| Option | Type | Description |
| :--- | :--- | :--- |
| `quoted` | `WAMessage` | Reply to an existing message (`{ key, message }`). |
| `messageId` | `string` | Custom stanza/message ID. |
| `ephemeralExpiration` | `number` | Disappearing message timer in seconds (e.g. `86400`, `604800`). |
| `contextInfo` | `object` | Raw protobuf `contextInfo` (`quotedMessage`, `stanzaId`, `participant`, `isForwarded`, `forwardingScore`, `mentionedJid`, `expiration`, etc.). |
| `additionalNodes` | `BinaryNode[]` | Extra stanza nodes (automatically sanitized on raw proto passthrough to prevent `error=479`). |
| `additionalAttributes` | `Record<string, string>` | Extra stanza `<message>` attributes (forwarded on raw proto passthrough). |

`content` also supports `mentions: string[]` and `viewOnce: true` across supported message types.

### Text, Reply, Mentions & View-Once

```js
// Plain string shorthand
await sock.sendMessage(jid, 'Hello world!')

// Text object
await sock.sendMessage(jid, { text: 'Hello world!' })

// Reply (quoted message)
await sock.sendMessage(jid, { text: 'Replying to you' }, { quoted: msg })

// Mentions
await sock.sendMessage(jid, {
  text: 'Hey @6281234567890!',
  mentions: ['6281234567890@s.whatsapp.net']
})

// Disappearing message (24 hours)
await sock.sendMessage(jid, { text: 'Auto-deletes in 24h' }, { ephemeralExpiration: 86400 })

// Forwarded appearance via contextInfo
await sock.sendMessage(jid, {
  text: 'Forwarded style',
  contextInfo: { isForwarded: true, forwardingScore: 5 }
})
```

### Image, Video, GIF, PTV, Sticker & Document

All media fields accept any of:
- `Buffer` / `Uint8Array` / `ArrayBuffer`
- `Readable` stream (or `{ stream }`)
- `{ url: 'https://...' }` or `{ url: './local/path' }` or `{ url: 'file:///...' }` or `new URL(...)`
- Local file path string, `http(s)://` URL string, or `data:` URI string

```js
// Image
await sock.sendMessage(jid, {
  image: { url: './photo.jpg' },
  caption: 'Nice photo',
  mimetype: 'image/jpeg',       // optional, defaults to 'image/jpeg'
  jpegThumbnail: thumbBuffer,   // optional
  viewOnce: false               // optional
}, { quoted: msg })

// Video
await sock.sendMessage(jid, {
  video: { url: './clip.mp4' },
  caption: 'Check this out',
  mimetype: 'video/mp4',        // optional, defaults to 'video/mp4'
  jpegThumbnail: thumbBuffer    // optional
})

// GIF playback
await sock.sendMessage(jid, {
  video: { url: './loop.mp4' },
  gifPlayback: true,
  caption: 'Looping GIF'
})

// PTV (circular video note)
await sock.sendMessage(jid, {
  video: { url: './note.mp4' },
  ptv: true
})

// Sticker (WebP)
await sock.sendMessage(jid, {
  sticker: webpBuffer,
  mimetype: 'image/webp',       // optional
  isAnimated: true              // optional
})

// Document
await sock.sendMessage(jid, {
  document: pdfBuffer,
  mimetype: 'application/pdf',
  fileName: 'report.pdf',
  caption: 'Monthly report',    // optional
  jpegThumbnail: thumbBuffer    // optional
})
```

### Audio & Voice Notes (VN / PTT)

```js
// Voice Note (PTT) — automatically transcoded to mono 48 kHz OGG/Opus with waveform & duration
await sock.sendMessage(jid, {
  audio: audioBuffer,           // MP3, M4A, WAV, AAC, WebM, stereo OGG, or mono OGG/Opus
  ptt: true
}, { quoted: msg })

// Voice Note with explicit duration and waveform (preserved as-is)
await sock.sendMessage(jid, {
  audio: oggBuffer,
  ptt: true,
  seconds: 12,
  waveform: new Uint8Array(64)  // 0..100 per bar
})

// Regular audio file (not a voice note — format & mimetype left untouched)
await sock.sendMessage(jid, {
  audio: mp3Buffer,
  ptt: false,
  mimetype: 'audio/mpeg'
})
```

What happens automatically when `ptt: true`:
1. **Mono OGG/Opus transcoding** (via `ffmpeg` when installed): converts MP3, M4A, WAV, AAC, WebM, or stereo OGG to **48 kHz mono OGG/Opus** and enforces `mimetype: 'audio/ogg; codecs=opus'` — overriding stale mimetypes like `audio/mp4` or `audio/mpeg` commonly passed by Baileys bot helpers.
2. **Waveform & duration**: computes a 64-byte amplitude `waveform` (`Uint8Array`, values `0–100`) and duration `seconds` if not supplied (caller-provided `waveform` and `seconds > 0` are preserved).
3. **Correct `/mms/ptt` upload**: `prepareWAMessageMedia({ audio, ptt: true }, { upload: sock.waUploadToServer })` keeps `mediaType: 'ptt'` instead of downgrading it to `'audio'`.
4. **Built-in `WaClient` media processor**: direct calls to `sock.zapo.message.send(jid, { type: 'audio', ptt: true, media })` also get voice-note normalization and waveform generation (already-mono OGG/Opus buffers skip re-encoding).
5. **Graceful fallback**: if `ffmpeg` is missing (`ENOENT`), it caches that state and sends the original buffer without throwing.

### Location, Contacts & Polls

```js
// Location
await sock.sendMessage(jid, {
  location: {
    degreesLatitude: -6.2088,
    degreesLongitude: 106.8456,
    name: 'Jakarta',
    address: 'Indonesia'
  }
})

// Single contact
await sock.sendMessage(jid, {
  contacts: {
    displayName: 'Support',
    contacts: [{ displayName: 'Support', vcard: 'BEGIN:VCARD\nVERSION:3.0\nFN:Support\nTEL:+6281234567890\nEND:VCARD' }]
  }
})

// Multiple contacts (sent as contactsArrayMessage)
await sock.sendMessage(jid, {
  contacts: {
    displayName: 'Team',
    contacts: [
      { displayName: 'Alice', vcard: vcardAlice },
      { displayName: 'Bob', vcard: vcardBob }
    ]
  }
})

// Poll
await sock.sendMessage(jid, {
  poll: {
    name: 'Best time to meet?',
    values: ['Morning', 'Afternoon', 'Evening'],
    selectableCount: 1
  }
})
```

### Reactions, Edit, Delete & Forward

```js
// Add reaction
await sock.sendMessage(jid, { react: { text: '👍', key: msg.key } })

// Remove reaction
await sock.sendMessage(jid, { react: { text: '', key: msg.key } })

// Edit a sent message
const sent = await sock.sendMessage(jid, { text: 'Typo here' })
await sock.sendMessage(jid, { text: 'Fixed text', edit: sent.key })

// Delete (revoke) a message
await sock.sendMessage(jid, { delete: sent.key })

// Forward a message (increments forwardingScore automatically)
await sock.sendMessage(targetJid, { forward: msg })
```

### Buttons, Interactive, Lists & Templates

All button shorthands in `sendMessage` are converted to modern `interactiveMessage.nativeFlowMessage` payloads (supported in both groups and direct chats) and accept an optional `image`, `video`, or `document` header:

```js
// 1. Quick-reply buttons (legacy Baileys format)
await sock.sendMessage(jid, {
  text: 'Choose an action',
  title: 'Menu',           // optional
  subtitle: 'Subtitle',    // optional
  footer: 'My Bot',        // optional
  buttons: [
    { buttonId: '.menu', buttonText: { displayText: 'Menu' }, type: 1 },
    { buttonId: '.ping', buttonText: { displayText: 'Ping' }, type: 1 }
  ]
}, { quoted: msg })

// 2. Native-flow interactiveButtons (with optional image/video/document header)
await sock.sendMessage(jid, {
  image: { url: './banner.jpg' },
  caption: 'Welcome!',
  title: 'Header Title',
  footer: 'My Bot',
  interactiveButtons: [
    { name: 'quick_reply', buttonParamsJson: JSON.stringify({ display_text: 'Start', id: '.start' }) },
    { name: 'cta_url', buttonParamsJson: JSON.stringify({ display_text: 'Website', url: 'https://example.com' }) },
    { name: 'cta_copy', buttonParamsJson: JSON.stringify({ display_text: 'Copy Code', copy_code: 'PROMO2026' }) }
  ]
})

// 3. List menu (sections -> single_select button)
await sock.sendMessage(jid, {
  text: 'Pick a command from the list',
  footer: 'My Bot',
  buttonText: 'Open Menu',
  sections: [
    {
      title: 'Main',
      rows: [
        { header: 'Info', title: 'Status', description: 'Check bot status', id: '.ping' },
        { title: 'Owner', description: 'Contact owner', id: '.owner' }
      ]
    }
  ]
})

// 4. Template buttons (urlButton, callButton, quickReplyButton)
await sock.sendMessage(jid, {
  text: 'Quick links',
  footer: 'My Bot',
  templateButtons: [
    { urlButton: { displayText: 'Docs', url: 'https://example.com' } },
    { callButton: { displayText: 'Call', phoneNumber: '+6281234567890' } },
    { quickReplyButton: { displayText: 'Help', id: '.help' } }
  ]
})
```

### Raw Protobuf Passthrough

Any object that does not match the shorthands above is sent as a raw `proto.Message`:

```js
await sock.sendMessage(jid, {
  extendedTextMessage: {
    text: 'Raw proto message'
  }
})
```

Raw button/interactive/list/template payloads sent this way also receive automatic `viewOnceMessage` unwrapping and `additionalNodes` sanitization.

### Return Value

Every `sock.sendMessage` call resolves to a Baileys-compatible `WebMessageInfo`-like object:

```js
{
  key: { remoteJid: jid, fromMe: true, id: '3EB0...' },
  message: { /* synthetic proto message matching what was sent */ },
  messageTimestamp: 1734960000
}
```

---

## `relayMessage` & `error=479` Protection

Plugins using `generateWAMessageFromContent` + `sock.relayMessage` work directly:

```js
import { generateWAMessageFromContent } from 'baileys'

const msg = generateWAMessageFromContent(jid, {
  interactiveMessage: {
    body: { text: 'Hello from relayMessage!' },
    footer: { text: 'My Bot' },
    nativeFlowMessage: {
      buttons: [
        { name: 'quick_reply', buttonParamsJson: JSON.stringify({ display_text: 'Tap me', id: '.ping' }) }
      ],
      messageParamsJson: ''
    }
  }
}, { userJid: sock.user?.id, quoted: incomingMsg })

await sock.relayMessage(jid, msg.message, { messageId: msg.key.id })
```

To prevent WhatsApp **`MessagePublishNackError ... error=479`** (invalid stanza) in groups and direct chats, both `relayMessage` and raw `sendMessage` automatically:

- **Deduplicate `<biz>` nodes** — `zapo-js-core` already emits `<biz>` for `listMessage`, `buttonsMessage`, and `interactiveMessage.nativeFlowMessage`, so duplicate `<biz>` nodes passed in `options.additionalNodes` are stripped automatically.
- **Unwrap `viewOnceMessage` / `viewOnceMessageV2` / `viewOnceMessageV2Extension`** around button/interactive/list/template payloads (while keeping `messageContextInfo`) so `<meta view_once="true"/>` is never sent alongside `<biz>`.
- **Strip `<bot>` nodes in groups** (`@g.us`) and deduplicate `<bot>` / `<meta>` nodes in direct chats.
- **Add a fallback `<biz>` node** for `interactiveMessage` payloads without a top-level `nativeFlowMessage` (such as `carouselMessage`) when none is provided.
- **Normalize `nativeFlowMessage` fields** — object `buttonParamsJson` values are serialized with `JSON.stringify`, and missing `messageParamsJson` defaults to `''`.

---

## Media & Message Builder Helpers

| Helper | Usage |
| :--- | :--- |
| `sock.waUploadToServer(media, opts)` | Encrypt & upload media (`image`, `video`, `audio`, `document`, `sticker`, `ptv`, `gif`, `ptt`). Returns `{ url, mediaUrl, directPath, mediaKey, fileSha256, fileEncSha256, fileLength, mediaKeyTimestamp, mimetype }`. |
| `prepareWAMessageMedia(message, { upload })` | Upload media and return `{ imageMessage \| videoMessage \| ptvMessage \| audioMessage \| stickerMessage \| documentMessage }`. Automatically normalizes `ptt: true` audio and keeps `mediaType: 'ptt'`. |
| `generateWAMessageContent(content, options)` | Build message proto content from text, media, location, or contacts. |
| `generateWAMessageFromContent(jid, message, options)` | Wrap proto content into `{ key, message, messageTimestamp, status }` (supports `quoted`, `messageId`, `timestamp`, `participant`, `userJid`). |
| `generateWAMessage(jid, content, options)` | Shorthand combining `generateWAMessageContent` + `generateWAMessageFromContent`. |
| `generateForwardMessageContent(message, forceForward)` | Clone a message and increment its `forwardingScore` / `isForwarded`. |
| `downloadMediaMessage(msg, 'buffer' \| 'stream', options)` | Download & decrypt media from a received message (handles wrapped envelopes & base64/Buffer keys). |
| `downloadContentFromMessage(mediaMsg, mediaType, options)` | Download & decrypt a single media sub-message node as a `Readable` stream. |
| `sock.updateMediaMessage(msg)` | Request media re-upload from WhatsApp and refresh `directPath`. |
| `toBuffer(stream)` | Collect a `Readable` stream / `Uint8Array` into a `Buffer`. |
| `encryptedStream(stream, mediaType, options)` | Encrypt a readable media stream via `WaMediaCrypto`. |

Example — downloading an incoming image:
```js
import { downloadMediaMessage } from 'baileys'

const buffer = await downloadMediaMessage(msg, 'buffer')
```

---

## Groups API

| Method | Description |
| :--- | :--- |
| `sock.groupMetadata(jid)` | Fetch group metadata (also populates LID/PN mappings for participants). |
| `sock.groupFetchAllParticipating()` | Fetch all joined groups as `{ [groupJid]: metadata }`. |
| `sock.groupParticipantsUpdate(jid, participants, action)` | `action`: `'add' \| 'remove' \| 'promote' \| 'demote'`. |
| `sock.groupCreate(subject, participants)` | Create a new group. |
| `sock.groupLeave(jid)` | Leave a group (or array of group JIDs). |
| `sock.groupUpdateSubject(jid, subject)` | Change group name. |
| `sock.groupUpdateDescription(jid, description)` | Change group description (`null` clears it). |
| `sock.groupSettingUpdate(jid, setting)` | `setting`: `'announcement' \| 'not_announcement' \| 'locked' \| 'unlocked'`. |
| `sock.groupInviteCode(jid)` | Get group invite code. |
| `sock.groupRevokeInvite(jid)` | Reset invite link and return new code. |
| `sock.groupAcceptInvite(code)` | Join a group via invite code. |
| `sock.groupGetInviteInfo(code)` | Preview group info from invite code. |
| `sock.groupRequestParticipantsList(jid)` | List pending membership approval requests. |
| `sock.groupRequestParticipantsUpdate(jid, participants, action)` | `action`: `'approve' \| 'reject'`. |
| `sock.groupAcceptInviteV4()` | Not supported on `zapo-js` (throws; use `groupAcceptInvite(code)`). |

---

## Profile, Privacy, Presence, Chats & Calls

| Method | Description |
| :--- | :--- |
| `sock.profilePictureUrl(jid, type)` | `type`: `'image'` (default) or `'preview'`. Returns URL or `null`. |
| `sock.updateProfilePicture(jid, content)` | Update own or group profile picture. |
| `sock.removeProfilePicture(jid)` | Delete own or group profile picture. |
| `sock.updateProfileStatus(status)` | Update own bio/about text. |
| `sock.updateProfileName(name)` | Update own push name. |
| `sock.fetchStatus(...jids)` | Fetch bio/status for one or multiple JIDs. |
| `sock.fetchBlocklist()` | Return array of blocked JIDs. |
| `sock.updateBlockStatus(jid, action)` | `action`: `'block' \| 'unblock'`. |
| `sock.onWhatsApp(...jids)` | Check whether numbers are registered on WhatsApp (`{ exists, jid, lid }[]`). |
| `sock.sendPresenceUpdate(type, toJid)` | `type`: `'available' \| 'unavailable' \| 'composing' \| 'recording' \| 'paused'`. |
| `sock.presenceSubscribe(jid)` | Subscribe to presence updates for a JID. |
| `sock.readMessages(keys)` | Send read receipts for one or more message keys. |
| `sock.rejectCall(callId, callFrom)` | Reject an incoming call. |
| `sock.chatModify(mod, jid)` | Modify chat state (`{ clear }`, `{ archive }`, `{ pin }`, `{ mute }`). |
| `sock.logout()` | Log out and unlink session. |
| `sock.end()` | Disconnect socket and set `ws.readyState = 3`. |
| `sock.query(node, timeoutMs)` | Send a raw IQ node via `client.lowlevel.query`. |
| `sock.sendNode(node)` | Send a raw transport node via `client.lowlevel.sendNode`. |

---

## Events (`sock.ev`)

| Event | Payload |
| :--- | :--- |
| `connection.update` | `{ connection?: 'connecting' \| 'open' \| 'close', qr?, pairingCode?, isNewLogin?, isOnline?, receivedPendingNotifications?, lastDisconnect? }` |
| `creds.update` | Updated credentials object (pass `saveCreds` from `useMultiFileAuthState`). |
| `messages.upsert` | `{ messages: WebMessageInfo[], type: 'notify' \| 'append' }` |
| `message.delete` | `{ keys: MessageKey[], key: MessageKey }` (emitted on revoke `protocolMessage.type === 0`) |
| `group-participants.update` | `{ id, participants, action: 'add' \| 'remove' \| 'promote' \| 'demote', author }` |
| `group.join-request` | `{ id, author, participant, participantPn, action: 'created' \| 'revoked', method }` |
| `groups.update` | `[{ id, author, subject?, desc?, inviteCode?, announce?, restrict?, ephemeral? }]` |
| `presence.update` | `{ id, presences: { [jid]: { lastKnownPresence, lastSeen? } } }` |
| `call` | `[{ id, from, status, isVideo, isGroup }]` |

`sock.ws` also emits raw `CB:notification,type:w:gp2` nodes for legacy listeners.

---

## LID / PN Mapping

`sock.signalRepository.lidMapping` maintains a cached and store-backed bidirectional LID ↔ phone-number map (populated automatically from incoming messages, `groupMetadata`, `onWhatsApp`, and pairing):

- `getPNForLID(lid)` → `'628...@s.whatsapp.net' | null`
- `getPNsForLIDs(lids)` → `Array<{ lid, pn }>`
- `storeLIDPNMappings(pairs)` → stores `{ lid, pn }[]`
- `mappingCache` → internal `Map`

---

## Store & Multi-Session Support

`useMultiFileAuthState(sessionDir)` binds each returned `state` object to its own persistent file store via a `WeakMap`, so multiple `makeWASocket({ auth: state })` instances can run side by side in the same Node.js process:

```js
const authA = await useMultiFileAuthState('./sessions/bot-a')
const authB = await useMultiFileAuthState('./sessions/bot-b')

const sockA = makeWASocket({ auth: authA.state, sessionId: 'bot-a' })
const sockB = makeWASocket({ auth: authB.state, sessionId: 'bot-b' })
```

Additional store utilities (also importable from `baileys/store` and `baileys/zapo-store`):
- `createZapoStore(sessionDir)` — persistent JSON-backed store with batched async flushing and LID mappings.
- `createZapoFileBackend(sessionDir)` — low-level file persistence backend.
- `makeInMemoryStore()` — lightweight Baileys-compatible in-memory store shim.
- `BufferJSON` — `JSON.stringify` / `JSON.parse` replacer & reviver supporting Node 24 base64 and byte-array buffers.
- `initAuthCreds()` — initialize blank auth credentials object.

---

## JID Utilities

| Function | Description |
| :--- | :--- |
| `jidDecode(jid)` | Returns `{ user, server, device?, agent?, domainType? } \| undefined`. |
| `jidEncode(user, server, device?, agent?)` | Builds a JID string. |
| `jidNormalizedUser(jid)` | Strips device suffix and normalizes `@c.us` → `@s.whatsapp.net`. |
| `areJidsSameUser(jid1, jid2)` | Compares two JIDs ignoring device suffixes. |
| `getDevice(id)` | Infers sender device (`'ios'`, `'android'`, `'web'`, `'desktop'`, `'unknown'`). |
| `isJidGroup(jid)` | `true` for `@g.us`. |
| `isJidBroadcast(jid)` | `true` for `@broadcast`. |
| `isJidStatusBroadcast(jid)` | `true` for `status@broadcast`. |
| `isJidUser(jid)` | `true` for `@s.whatsapp.net`. |
| `isJidNewsletter(jid)` | `true` for `@newsletter`. |
| `isLidUser(jid)` | `true` for `@lid`. |
| `isJidBot(jid)` | `true` for bot JIDs. |
| `isHostedJid(jid)` | `true` for hosted device JIDs. |

Constants: `S_WHATSAPP_NET`, `DEFAULT_ORIGIN`, `STORIES_JID`, `META_AI_JID`, `Browsers`, `DisconnectReason`, `WAMessageStubType`.

---

## Receiving Messages & Bot Compatibility

- **Real `proto.WebMessageInfo` instances**: `proto.WebMessageInfo.fromObject(...)` and `proto.WebMessageInfo.create(...)` return real class instances so custom prototype getters/methods added by bot frameworks (e.g. `lib/simple.js` `serialize()` / `smsg()`) work properly.
- **Filtered incoming stream**: empty messages, metadata-only envelopes (`messageContextInfo`, `senderKeyDistributionMessage`, `fastRatchetKeySenderKeyDistributionMessage`), and internal sync `protocolMessage` types are filtered before emitting `messages.upsert`.
- **Safe session startup**: saved session identity (`sock.user` / `auth.creds.me`) is synchronized after socket construction to prevent initialization-order errors on reconnect.

---

## Exports & Subpaths

- **Top-level**: `makeWASocket` (default & named), `proto`, `WAProto`, `useMultiFileAuthState`, `fetchLatestBaileysVersion`, `makeCacheableSignalKeyStore`, `initAuthCreds`, `BufferJSON`, `DisconnectReason`, `Browsers`, `WAMessageStubType`, `delay`, `generateMessageID`, `generateMessageIDV2`, `getContentType`, `normalizeMessageContent`, `extractMessageContent`, `getAggregateVotesInPollMessage`, plus all JID, media, message builder, and store helpers listed above.
- **Subpaths**: `./store`, `./zapo-store`, `./WAProto`, `./proto`, `./client`, `./auth`, `./media`, `./message`, `./util`, `./crypto`, `./signal`, `./transport`, `./protocol`, `./retry`, `./appstate`.
- **TypeScript**: `zapo-adapter.d.ts`, `zapo-store.d.ts`, `zapo-adapter.ts`, `zapo-store.ts`.

---

## Direct `zapo-js` Access

The underlying `WaClient` instance is exposed on every socket as `sock.zapo` (alias `sock._zapo`). Upstream exports are also re-exported directly:

`WaClient`, `createStore`, `WA_DISCONNECT_REASONS`, `WA_VERSION`, `WA_BROWSERS`, `fetchLatestWaWebVersion`, `WaMediaCrypto`, `unwrapMessage`, `ConsoleLogger`, `PinoLogger`, `createPinoLogger`, `createNoopLogger`.

---

## Troubleshooting

- **Voice notes arrive as plain audio or won't play**: make sure `ffmpeg` with `libopus` is installed and available on `PATH` (`ffmpeg -version`).
- **`MessagePublishNackError ... error=479` on buttons/lists/interactive messages**: update to the latest version of this adapter so `relayMessage` and raw `sendMessage` deduplicate `<biz>`/`<meta>`, unwrap `viewOnceMessage` button envelopes, and strip `<bot>` in groups.
- **Custom pairing code rejected**: use exactly 8 characters from Crockford base32 (`0-9`, `A-Z` excluding `I`, `L`, `O`, `U`).
- **Node.js errors**: requires Node.js `>=20.9.0`. Native CommonJS `require('baileys')` requires Node.js 22+ or 24+.

---

## Local Workbench

This repository includes an optional local workbench (`server.js` + `public/index.html`). `express` is listed under `devDependencies` so downstream bots do not install it:

```bash
npm run dev
```

Open `http://localhost:3000`.
