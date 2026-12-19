# zapo-adapter

A drop-in **Baileys-compatible** `WASocket` adapter and lossless persistent JSON store built on top of [`zapo-js`](https://www.npmjs.com/package/zapo-js).
Repository: [`github:iyayn-ajah/zapo-baileys-adapter`](https://github.com/iyayn-ajah/zapo-baileys-adapter)

Designed so existing Baileys bots and projects can migrate to `zapo-js` simply by swapping their dependency in `package.json` without rewriting their code.

## Requirements

- **Node.js `>=20.9.0`** (supports **Node.js 20, 22, and 24+**, including native `require(esm)`, `node:` built-in specifiers, and native TypeScript type-stripping on Node 24+).
- **Zero native addons** (no `node-gyp` or C++ compiler required).

## Installation

Choose any alias in your project's `package.json`:

### As a replacement for `baileys`
```json
{
  "dependencies": {
    "baileys": "github:iyayn-ajah/zapo-baileys-adapter"
  }
}
```

### As a replacement for `@whiskeysockets/baileys`
```json
{
  "dependencies": {
    "@whiskeysockets/baileys": "github:iyayn-ajah/zapo-baileys-adapter"
  }
}
```

### As an alias for `zapo-js`
```json
{
  "dependencies": {
    "zapo-js": "github:iyayn-ajah/zapo-baileys-adapter"
  }
}
```

> Upstream `zapo-js` is aliased internally as `zapo-js-core` (`npm:zapo-js@^1.14.0`), so this package can be installed under the `"zapo-js"` name without circular import conflicts.

Then run:
```bash
npm install
```

## Quick Start (ESM)

```js
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  Browsers,
  isJidGroup,
  jidNormalizedUser
} from 'baileys'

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
    console.log('Disconnected:', code, 'reconnect:', code !== DisconnectReason.loggedOut)
  }
})

sock.ev.on('messages.upsert', async ({ messages }) => {
  const msg = messages[0]
  if (!msg?.message || msg.key.fromMe) return
  const from = msg.key.remoteJid
  if (isJidGroup(from)) return
  await sock.sendMessage(jidNormalizedUser(from), { text: 'Hello from zapo-adapter!' }, { quoted: msg })
})
```

### CommonJS Usage (Node.js 22 / 24+)

```js
const { makeWASocket, useMultiFileAuthState, DisconnectReason } = require('baileys')
```

## Pairing Code (QR & Custom Code)

`sock.requestPairingCode(...)` automatically starts the connection if it has not begun yet, emits `{ pairingCode }` on `connection.update`, and supports both Baileys and `zapo-js` signatures:

```js
// Auto-generated 8-character pairing code
const code = await sock.requestPairingCode('6281234567890')

// Custom 8-character Crockford base32 code (Baileys-style; hyphens optional)
const customCode = await sock.requestPairingCode('6281234567890', 'ABCD-1234')

// zapo-js-style signature: (phoneNumber, shouldShowPushNotification, customCode)
const silentCode = await sock.requestPairingCode('6281234567890', false, 'ABCD1234')
```

## Multi-Session Support

`useMultiFileAuthState` maps each returned `state` object to its own persistent file store using a `WeakMap`, so multiple `makeWASocket({ auth: state })` instances can run side by side in the same Node.js process.

## Exports

- **Socket & Auth**: `makeWASocket` (default & named), `useMultiFileAuthState`, `fetchLatestBaileysVersion`, `makeCacheableSignalKeyStore`, `initAuthCreds`, `BufferJSON`, `DisconnectReason`, `Browsers`, `S_WHATSAPP_NET`, `DEFAULT_ORIGIN`, `STORIES_JID`, `META_AI_JID`
- **JID & Validation**: `jidDecode`, `jidEncode`, `jidNormalizedUser`, `areJidsSameUser`, `isJidGroup`, `isJidBroadcast`, `isJidStatusBroadcast`, `isJidUser`, `isJidNewsletter`, `isLidUser`, `isJidBot`, `isHostedJid`
- **Message & Media**: `proto`, `WAProto`, `WAMessageStubType`, `generateMessageID`, `generateMessageIDV2`, `getDevice`, `getContentType`, `normalizeMessageContent`, `extractMessageContent`, `toBuffer`, `encryptedStream`, `downloadContentFromMessage`, `downloadMediaMessage`, `prepareWAMessageMedia`, `generateWAMessageContent`, `generateForwardMessageContent`, `generateWAMessageFromContent`, `generateWAMessage`, `getAggregateVotesInPollMessage`, `delay`
- **Store**: `createZapoStore`, `createZapoFileBackend`, `makeInMemoryStore` (also available via `./store` and `./zapo-store`)
- **`zapo-js` Re-exports**: `WaClient`, `createStore`, `WA_DISCONNECT_REASONS`, `WA_VERSION`, `WA_BROWSERS`, `fetchLatestWaWebVersion`, `WaMediaCrypto`, `unwrapMessage`, `ConsoleLogger`, `PinoLogger`, `createPinoLogger`, `createNoopLogger`
- **Subpath Exports**: `./store`, `./zapo-store`, `./WAProto`, `./proto`, `./client`, `./auth`, `./media`, `./message`, `./util`, `./crypto`, `./signal`, `./transport`, `./protocol`, `./retry`, `./appstate`
- **TypeScript**: Ships with `zapo-adapter.d.ts`, `zapo-store.d.ts`, and Node 24 type-stripping compatible `.ts` modules.

## Local Workbench

This repository includes an optional local workbench (`server.js` + `public/index.html`). `express` is kept under `devDependencies` so downstream bots do not install it:

```bash
npm run dev
```

Open `http://localhost:3000`.
