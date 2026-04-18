# Limn CRDT migration plan

**Target repo:** https://github.com/tednaleid/limn
**Current architecture:** TypeScript + React + SVG mind map; PWA in browser, Obsidian plugin, Swift wrapper hosting WebKit on macOS. Local state, keyboard-first UX, offline-capable.
**Target architecture:** CRDT-backed local state with encrypted peer-to-peer sync via a relay the server operator cannot decrypt.

This document is the implementation plan for that migration. It is written to be handed to Claude Code as the project brief.

---

## Goals

1. Preserve the current keyboard-first UX, SVG rendering, and offline behavior. None of that changes from the user's perspective when they're working alone.
2. Replace internal mutable state with an Automerge document as the source of truth.
3. Add collaborative editing via URL sharing. Sharing a URL is equivalent to sharing read/write access.
4. Ensure the sync server operator cannot read document contents, even if the server is compromised or subpoenaed. Transport TLS protects against network attackers; application-layer E2E encryption protects against the server itself.
5. Continue to work in three deployment contexts without forking logic: PWA in browser, Obsidian plugin, macOS Swift+WebKit wrapper.
6. Offline-first: every edit is applied locally first and syncs when a connection is available. Multiple offline editors converge automatically on reconnect.

## Non-goals (explicit)

- Identity-based access control (add/remove named users). The URL fragment is a capability; anyone with the URL has full access. A future phase can layer `@localfirst/auth-provider-automerge-repo` on top if needed.
- Forward secrecy of past document content. CRDTs require full history to materialize state; ratcheted keys are incompatible with this. This is inherent, not a bug.
- Post-compromise security of prior document content. If a key leaks, everyone who saw prior encrypted traffic can decrypt that traffic. Rotation protects future edits only.
- Metadata privacy. The server sees room IDs, connection counts, and traffic patterns. It does not see contents.
- Mobile clients. Out of scope for this phase.
- Serverless / true P2P via WebRTC or iroh. A centralized encrypted relay is the v1 target for simplicity; the architecture does not preclude swapping the transport later.

## Threat model

**In scope:**
- Passive network observers (ISPs, Wi-Fi sniffers, cloud provider network).
- Compromise of the sync server (RCE, credential theft, host breach, legal compulsion of the VPS provider).
- A malicious sync server operator attempting to read document contents.
- An ex-collaborator whose URL has been "revoked" by key rotation attempting to read *new* edits.

**Out of scope:**
- An attacker who obtains a live collaborative URL (they have full access; that is the capability model).
- An attacker with code execution on an authorized peer's device.
- Traffic analysis attacks that correlate encrypted message timing with user behavior.
- Supply chain attacks on npm dependencies.

## Architecture overview

Three layers, orthogonal:

**Storage layer:** Automerge documents persisted to IndexedDB in the browser/PWA/Obsidian contexts, and to the filesystem in desktop or Obsidian-vault contexts. This layer owns local durability and offline-first behavior.

**Sync layer:** Automerge-repo's standard sync protocol, carrying opaque binary sync messages between peers. The sync protocol does not change and does not know about encryption.

**Transport layer:** WebSocket connection to a room on a centralized relay server. Every sync message is encrypted with a per-document symmetric key before hitting the WebSocket and decrypted on the other side. The relay forwards opaque ciphertext.

Peer identity, document access, and key material all live in the URL fragment (`#id=...&key=...`), which browsers never transmit to servers. Sharing a URL equals sharing a capability.

## Stack choices

- **CRDT library:** `@automerge/automerge` + `@automerge/automerge-repo` (pick Automerge over Yjs — mind maps are nested maps/lists, not rich text; Automerge models this cleanly).
- **Storage adapters:** `@automerge/automerge-repo-storage-indexeddb` (browser, PWA, Obsidian), `@automerge/automerge-repo-storage-nodefs` or a custom Swift-bridged adapter (desktop filesystem where appropriate).
- **Network adapter:** Custom encrypted WebSocket adapter built on top of `@automerge/automerge-repo`'s `NetworkAdapter` base class. This is the main piece of new code.
- **Cryptography:** WebCrypto's `AES-GCM` with 256-bit keys and 96-bit random nonces. No external dependency. Rationale: ships in every browser, hardware-accelerated on Apple Silicon and modern Intel/AMD, sufficient for the nonce rate of a collaborative editor. Alternative: `libsodium-wrappers` `crypto_secretbox_xchacha20poly1305` if we later want 192-bit nonces and no reuse anxiety; adds ~150 KB.
- **Sync server:** Node.js with `ws`, ~100 lines, stateless room relay. Deployed behind Caddy for automatic TLS. Target host: a $5 VPS (Hetzner CAX11 or equivalent).
- **No dependency changes to React, SVG rendering, or the keyboard command layer.**

## Document model

Current Limn state (nodes, parent-child relationships, per-node text, collapsed flags, ordering) maps directly to an Automerge document shape. Recommended schema:

```typescript
type NodeId = string   // stable ULID or nanoid, generated client-side

type LimnDoc = {
  rootId: NodeId
  nodes: Record<NodeId, LimnNode>
  meta: {
    createdAt: number
    title: string
  }
}

type LimnNode = {
  id: NodeId
  parentId: NodeId | null
  text: Automerge.Text           // collaborative character-level text
  children: NodeId[]              // ordered; Automerge list handles concurrent inserts
  collapsed: boolean
  // add any per-node fields here; avoid deeply nested objects when flat fields work
}
```

Notes:
- Use `Automerge.Text` for node labels so two people editing the same node's text simultaneously produce a character-level merge rather than a clobber.
- `children: NodeId[]` on each node stores ordering. Automerge's list CRDT handles concurrent inserts deterministically; you don't need fractional indices.
- Keep the schema flat. Automerge performance is best when the document is a shallow map of nodes keyed by ID. Avoid representing the tree as nested objects — it makes history and merges harder.
- `id` fields are denormalized (present both as the map key and inside the node) for convenience; this is fine.

## URL and capability model

Share URLs are shaped like:

```
https://limn.app/m/#id=<12-char-room-id>&key=<43-char-base64url-256-bit-key>
```

- Everything after `#` is the fragment, which browsers never send in HTTP requests. The sync server never sees the key.
- `id` is `base64url(crypto.getRandomValues(new Uint8Array(9)))` — 12 characters, ~72 bits of entropy, enough to make room-ID guessing infeasible.
- `key` is `base64url(crypto.getRandomValues(new Uint8Array(32)))` — 43 characters, 256 bits. This is the AES-GCM key for the document.
- The URL is the entire access credential. Anyone with the URL can read and write. Losing control of a URL means the document is effectively public from that point on.

### URL lifecycle

- **Create:** On "New shared document," generate fresh `id` and `key`, construct the URL, copy to clipboard, and begin syncing under that room ID immediately.
- **Join:** When the app loads with a fragment containing `id` and `key`, parse them, import the key into WebCrypto (`crypto.subtle.importKey`), and open a WebSocket to `wss://sync.limn.app/<id>`. Automerge-repo's sync protocol handles initial state transfer.
- **Rotate:** Generate a new `key`, re-encrypt current state under it, produce a new URL, mark the old room ID dead (the old URL will no longer receive new edits from rotated peers). Implementation: spin up a new room under a new ID with the new key, have all currently-authorized peers switch over, stop speaking on the old room.
- **Revoke an individual:** Not possible without rotation. "Revoke" is implemented as rotation plus redistribution of the new URL to the remaining members via whatever out-of-band channel they already trust.

## Encrypted WebSocket network adapter

The one substantial piece of new code. Subclass `@automerge/automerge-repo`'s `NetworkAdapter`, intercept send and receive, wrap with AES-GCM.

Wire format per WebSocket frame:

```
[ 12 bytes IV ][ N bytes AES-GCM ciphertext (includes 16-byte auth tag) ]
```

Sketch:

```typescript
import { NetworkAdapter, type Message } from '@automerge/automerge-repo'

export class EncryptedWebSocketAdapter extends NetworkAdapter {
  private ws: WebSocket | null = null
  private key: CryptoKey
  private url: string

  constructor(serverUrl: string, roomId: string, key: CryptoKey) {
    super()
    this.url = `${serverUrl}/${roomId}`
    this.key = key
  }

  connect(peerId: PeerId) {
    this.peerId = peerId
    this.ws = new WebSocket(this.url)
    this.ws.binaryType = 'arraybuffer'

    this.ws.addEventListener('open', () => {
      this.emit('ready', { network: this })
      // Announce ourselves; Automerge-repo handles the handshake.
      this.emit('peer-candidate', { peerId: this.peerId!, peerMetadata: {} })
    })

    this.ws.addEventListener('message', async (ev) => {
      const framed = new Uint8Array(ev.data as ArrayBuffer)
      const iv = framed.slice(0, 12)
      const ciphertext = framed.slice(12)
      try {
        const plaintext = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv },
          this.key,
          ciphertext,
        )
        const msg: Message = decodeMessage(new Uint8Array(plaintext))
        this.emit('message', msg)
      } catch (err) {
        // Decryption failure = wrong key or tampered message. Drop silently;
        // do not surface to server via error messages that could leak info.
      }
    })

    this.ws.addEventListener('close', () => {
      this.emit('peer-disconnected', { peerId: this.peerId! })
      // Reconnect with exponential backoff — see connection lifecycle section.
    })
  }

  async send(msg: Message) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return
    const plaintext = encodeMessage(msg)
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const ciphertext = new Uint8Array(
      await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, plaintext),
    )
    const framed = new Uint8Array(iv.length + ciphertext.length)
    framed.set(iv, 0)
    framed.set(ciphertext, iv.length)
    this.ws.send(framed)
  }

  disconnect() {
    this.ws?.close()
  }
}
```

`encodeMessage` / `decodeMessage` should use the same encoding Automerge-repo expects for its internal messages — check the current `@automerge/automerge-repo` source for the `Message` union and its serialization (likely CBOR via `cbor-x` or similar). Claude Code: verify against the installed version.

### Key import helper

```typescript
export async function importDocumentKey(keyBytes: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'AES-GCM', length: 256 },
    false,        // not extractable — defense against accidental leakage
    ['encrypt', 'decrypt'],
  )
}

export async function generateDocumentKey(): Promise<{ key: CryptoKey; bytes: Uint8Array }> {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const key = await importDocumentKey(bytes)
  return { key, bytes }
}
```

### Base64url helpers

The fragment values are base64url-encoded (URL-safe, no padding). Implement once and reuse:

```typescript
export function base64UrlEncode(bytes: Uint8Array): string {
  let s = btoa(String.fromCharCode(...bytes))
  return s.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export function base64UrlDecode(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4))
  const b64 = s.replaceAll('-', '+').replaceAll('_', '/') + pad
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0))
}
```

## Connection lifecycle

- **Open:** on load, parse fragment, import key, connect WebSocket, Automerge-repo handles sync message flow.
- **Reconnect:** exponential backoff starting at 500 ms, capping at 30 s, with jitter. Automerge-repo's sync protocol is resumption-friendly; after reconnect, both sides send state summaries and exchange missing changes.
- **Offline:** when `navigator.onLine` is false or the WebSocket fails, continue editing locally. Changes accumulate in IndexedDB. When connectivity returns, the adapter reconnects and syncs.
- **Presence / awareness:** Automerge-repo doesn't ship awareness primitives by default. For v1, skip presence. For v2, add a separate ephemeral channel riding the same encrypted WebSocket (different message type) that broadcasts `{peerId, cursorNodeId, color, name}` heartbeats every 2–3 seconds. Ephemeral messages are not persisted by Automerge.

## Sync server

Single Node file, deployable as a systemd unit or a container. Intentionally minimal:

```typescript
// server/index.ts
import { WebSocketServer, WebSocket } from 'ws'
import { createServer } from 'http'

const MAX_ROOM_SIZE = 32
const MAX_MESSAGE_BYTES = 512 * 1024   // 512 KB; larger messages are refused

const rooms = new Map<string, Set<WebSocket>>()

const http = createServer((req, res) => {
  if (req.url === '/health') { res.writeHead(200); res.end('ok'); return }
  res.writeHead(404); res.end()
})

const wss = new WebSocketServer({ server: http })

wss.on('connection', (ws, req) => {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const roomId = url.pathname.slice(1)
  if (!/^[A-Za-z0-9_-]{8,32}$/.test(roomId)) { ws.close(1008, 'bad room id'); return }

  let room = rooms.get(roomId)
  if (!room) { room = new Set(); rooms.set(roomId, room) }
  if (room.size >= MAX_ROOM_SIZE) { ws.close(1008, 'room full'); return }
  room.add(ws)

  ws.on('message', (data, isBinary) => {
    if (!isBinary) { ws.close(1003, 'binary only'); return }
    const buf = data as Buffer
    if (buf.byteLength > MAX_MESSAGE_BYTES) { ws.close(1009, 'too large'); return }
    for (const peer of room!) {
      if (peer !== ws && peer.readyState === WebSocket.OPEN) peer.send(buf, { binary: true })
    }
  })

  ws.on('close', () => {
    room!.delete(ws)
    if (room!.size === 0) rooms.delete(roomId)
  })
})

http.listen(Number(process.env.PORT ?? 8080))
```

Deployment notes:
- Caddy in front for `wss://` termination with automatic Let's Encrypt.
- Systemd service with `Restart=always`, `MemoryMax=512M`.
- No persistent storage. A restart clears rooms; clients reconnect and resync from their local state. This is fine because every client is a full replica.
- Add basic abuse controls later: rate-limit connections per IP, per-room connection cap, total-process connection cap.
- Logging: log room IDs and connection counts, never message contents (which are encrypted anyway, but don't log them). Rotate and retain briefly.

## Persistence

Use `@automerge/automerge-repo`'s storage adapters. The repo auto-persists changes as they happen and reconstitutes documents from storage on startup.

- **Browser / PWA:** `IndexedDBStorageAdapter`. One IndexedDB database, one object store keyed by document ID.
- **Obsidian plugin:** Two reasonable options.
  1. Reuse `IndexedDBStorageAdapter` via the Obsidian renderer's IndexedDB. Simple, consistent with the PWA path.
  2. Write a custom adapter that stores the Automerge binary save blob as a `.limn` file inside the Obsidian vault, so the vault's own sync (iCloud, Obsidian Sync, Syncthing, Git) handles device-to-device propagation for the solo case. This composes cleanly with the WebSocket transport — Automerge merges all sources.
  
  Recommendation: start with option 1 for simplicity, add option 2 as an opt-in "save to vault" feature once the core is working.
- **macOS Swift+WebKit wrapper:** IndexedDB works inside WKWebView. If a real-filesystem artifact is desired (so the `.limn` file shows up in Finder), expose a message handler from Swift that saves/loads the Automerge binary blob, and write a thin `StorageAdapter` that calls into it via `webkit.messageHandlers`.

## Migration plan (suggested three-phase rollout)

### Phase 1 — Automerge as the source of truth (no network)

Goal: Limn continues to work exactly as it does today, but its internal state is now an Automerge document persisted to IndexedDB.

- Add `@automerge/automerge` and `@automerge/automerge-repo` and the IndexedDB storage adapter.
- Define the `LimnDoc` schema above.
- Introduce a repo singleton initialized at app startup with only a storage adapter, no network adapters.
- Route every state-mutation path through `handle.change(doc => { ... })`. This is the bulk of the work — audit every keyboard command, every drag/drop, every copy/paste, every import path.
- Subscribe to `handle.on('change', ...)` and drive React rerenders from those events. If the current app uses a store (Zustand, Redux, signals), the bridge is: Automerge change → store update → React rerender. Keep the existing store shape so React components don't have to change.
- Migration for existing users: on first launch with new code, load the old state from its current storage, construct an Automerge doc, write it via the repo. Delete the old storage key only after confirming success.
- Test: full offline round-trip. Close app, reopen, state restored. Create/edit/delete, all works.

Ship this to users. From their perspective nothing changes except that storage is now Automerge-backed.

### Phase 2 — Encrypted sync

Goal: users can share a URL and collaborate in real time.

- Build the `EncryptedWebSocketAdapter` above.
- Build the ~100-line sync server; deploy behind Caddy on a $5 VPS.
- Add URL parsing on app boot: if the fragment contains `id` and `key`, import the key, add the network adapter to the repo targeting that room, resolve the document by its ID.
- Add a "Share" button that generates a fresh `id` + `key`, produces a URL, copies to clipboard, starts syncing under that room.
- Add UI affordances: a small sync status indicator (connected / offline / syncing), a peer count ("2 others editing"), a "rotate URL" menu item.
- Test: two browsers on same URL converge; offline edits merge on reconnect; third peer joining mid-session gets full state; server restart doesn't lose data.

### Phase 3 — Polish

Goal: the collaborative experience feels as good as the solo one.

- Presence channel: ephemeral encrypted messages carrying peer name + cursor position.
- Conflict-free simultaneous text edits verified inside `Automerge.Text` for node labels.
- First-open loading state: "Loading shared document…" skeleton UI until sync completes.
- Reconnect UX: exponential backoff with a visible "reconnecting" state; don't block edits.
- "Rotate URL" flow: generate new key/room, migrate current state, show new URL, explain that others need the new URL to continue.
- Observability: client-side metric pings (opt-in) counting sync latency, disconnects, doc size. Server-side room/connection counts (already in logs).

## Security considerations and caveats

- **Fragment key in browser history.** The URL with the key sits in the user's history. Extensions with URL-read permissions can see it. Chat apps that cache pasted URLs may retain it. Educate users: sharing the URL is sharing the document.
- **Chat app link previews.** When a user pastes the URL into Slack/Discord/iMessage, the preview fetcher hits `https://limn.app/m/` *without* the fragment — the server sees the GET but not the key. Add `<meta name="referrer" content="no-referrer">` as defense in depth.
- **No forward secrecy.** Anyone who has recorded past encrypted traffic and later obtains the key can decrypt that traffic. This is inherent to the CRDT model; do not promise forward secrecy in user-facing copy.
- **No built-in abuse controls at the crypto layer.** If a collaborator goes rogue and deletes the entire tree, the CRDT will converge to "everything deleted" and other peers' Automerge copies will adopt it. Mitigation: Automerge stores history; expose a "revert" UI that materializes an older version and copies it forward as new edits.
- **Server operator sees room metadata.** Timing, size, and pattern of messages are visible. Don't claim metadata privacy.
- **Marketing language.** Phrases to use honestly:
  - "End-to-end encrypted: the sync server cannot read your documents."
  - "Sharing a link grants full read/write access to anyone who has it."
  - "Your data is stored locally on each device and synced peer-to-peer through an encrypted relay."
  - Avoid: "forward secret," "zero knowledge" (a loaded term that implies more than AES-GCM provides), "unbreakable," anything about "military-grade."
- **Dependency surface.** Audit `@automerge/automerge` and `@automerge/automerge-repo` releases; pin versions; review changelogs on updates. Repo 2.x has known breaking changes from 1.x.

## Definitions of done

**Phase 1 done when:**
- Limn's entire state is a single Automerge document persisted to IndexedDB.
- All existing keyboard commands, imports, exports work.
- Existing users' documents successfully migrate from the old storage.
- No network code is enabled yet.

**Phase 2 done when:**
- A user can click "Share," get a URL, send it to another user, and both can edit the same document simultaneously with changes appearing in under 500 ms on a normal connection.
- The sync server has zero knowledge of document contents. Verify: from a server-side tcpdump or log of forwarded bytes, the document is unreadable without the fragment key.
- Offline edits on two devices converge on reconnect without data loss.
- A third peer joining an existing room receives the full document within a few seconds.

**Phase 3 done when:**
- Cursor/selection presence visible to collaborators.
- URL rotation works and cleanly transitions an active session.
- Sync status indicators reflect real connection state.
- The collaborative experience is fluent enough that users pick it over single-player for multi-person docs.

## Open questions to resolve during implementation

1. Exact Automerge-repo `Message` wire format in the installed version — verify before implementing `encode/decodeMessage`.
2. Whether to reuse Automerge's ephemeral message API (if present in the installed version) for presence, or build a parallel channel.
3. IndexedDB storage size behavior over time — Automerge's compaction strategy and whether Limn needs periodic snapshotting to keep the stored representation small.
4. Swift ↔ WebKit storage bridge design, if/when we decide to expose vault-visible `.limn` files.
5. Obsidian plugin: whether multiple Obsidian workspaces on one machine need storage isolation.

## File and module layout (suggested)

```
src/
  automerge/
    schema.ts                    # LimnDoc types, Automerge.Text helpers
    repo.ts                      # repo singleton, storage+network setup
    migration.ts                 # old-storage → Automerge
  crypto/
    key.ts                       # generateDocumentKey, importDocumentKey
    base64url.ts                 # encode/decode
  sync/
    encrypted-ws-adapter.ts      # EncryptedWebSocketAdapter
    url.ts                       # parse/construct share URLs
  ui/
    ShareButton.tsx
    SyncStatus.tsx
    ... (existing UI unchanged)
server/
  index.ts                       # the ~100-line relay
  Caddyfile                      # TLS termination config
  systemd/limn-sync.service      # service unit
```

## References

- Automerge documentation: https://automerge.org/docs/
- Automerge-repo: https://github.com/automerge/automerge-repo
- Excalidraw's collaborative model (URL fragment key): https://github.com/excalidraw/excalidraw — `excalidraw-room` is the server, client code is in the main repo
- `@localfirst/auth-provider-automerge-repo` (for future identity-based access): https://www.npmjs.com/package/@localfirst/auth-provider-automerge-repo
- WebCrypto AES-GCM: https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/encrypt#aes-gcm

---

*This document is the source of truth for the Limn CRDT migration. Update it in place as decisions are made during implementation.*