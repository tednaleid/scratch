# Architecture

This document is the evergreen reference for the design of **Scratch**. It reflects the current state of the code plus the decisions that shaped it. When a design decision changes, update this file.

For the backlog of work and phase definitions, see [`docs/spec/plan.md`](./docs/spec/plan.md). For the original research that motivates the whole project, see [`docs/spec/research.md`](./docs/spec/research.md).

## Why this exists

This repo is a standalone research spike. The goal isn't to ship a drawing app — it's to prove the moving parts of a local-first collaborative architecture (CRDT data model, content-blind relay, end-to-end encryption, URL-fragment capabilities, hexagonal ports/adapters) against a fresh domain where nothing is sunk cost. A drawing canvas is the vehicle because it exercises the conflict-rich behaviours a CRDT is designed to handle: two peers repainting the same stroke, dragging it in opposite directions, or racing a recolour against a deletion.

Four things specifically shape the scope:

1. Make the **merge semantics visible**. An append-only drawing app wouldn't produce real conflicts. Strokes therefore have mutable fields (colour, width, transform) so concurrent edits on the same shape force the CRDT to actually resolve conflicts.
2. **Hide nothing behind a black box**. An inspector drawer shows every Automerge change with its actor, message, deps, and op count. When sync lands, remote changes will stream into the same drawer with a different actor chip.
3. Keep the app **agent-drivable end-to-end**. The `packages/cli` driver exposes the exact same `Editor` commands as the UI, so scripted scenarios can exercise the real stack without a browser. When encrypted sync lands, the same CLI will join a room against the relay.
4. **Hexagonal discipline**. Every place code touches the outside world (storage, network, clock, random, crypto, IDs) is a port with an in-memory double used by core tests. That's how we keep core tests fast and make the same `Editor` run unchanged under Node CLI and under the browser.

## Three orthogonal layers

The separation mirrors the architecture described in [`docs/spec/research.md`](./docs/spec/research.md). Reading top to bottom: UI drives commands; core applies them to the document; adapters reach the outside world.

```
┌──────────────────────────────────────────────────────────────┐
│ UI (React + HTML5 Canvas, or packages/cli stdin/stdout)      │
│   drives ──▶ Editor commands                                 │
└──────────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────────┐
│ core/  (zero browser deps)                                    │
│   Editor       — sole source of truth for mutations           │
│   schema/doc   — ScratchDoc + Automerge wrapper               │
│   undo         — per-user InverseOp stack                     │
│   hit-test     — point-in-stroke geometry, transform-aware    │
│   ports/       — DocumentStorage, NetworkTransport,           │
│                  CryptoProvider, Presence, Clock, IdGenerator │
└──────────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────────┐
│ adapters (browser, CLI)                                       │
│   IndexedDBStorage / FileStorage / InMemoryStorage            │
│   BrowserClock / systemClock                                  │
│   BrowserIdGenerator / NodeIdGenerator / SeededIdGenerator    │
│   EncryptedWebSocketTransport                                 │
│   WebCryptoProvider                                           │
│   SyncEngine (sync-request / sync-payload / sync-snapshot)    │
└──────────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────────┐
│ relay/ (node:http + ws, content-blind, stateless)             │
│   pure fanout: groups sockets by /<roomId> and forwards       │
│   opaque ciphertext between them. No history, no persistence. │
└──────────────────────────────────────────────────────────────┘
```

The rule that goes with this picture:

> Nothing in `core/` imports `crypto.subtle`, `IndexedDB`, `WebSocket`, `window`, React, or any browser-specific module. All of that is reached through ports. Tests in `core/` use in-memory adapters exclusively.

## Package responsibilities

- **`packages/core`** — framework-free domain code. `Editor`, `ScratchDoc`, ports, in-memory doubles, all behavioural tests. Exports a single `@scratch/core` entry point.
- **`packages/web`** — React + Vite UI. Owns the `DrawingCanvas`, `StrokeRenderer`, `Toolbar`, `SidePanel`, `NameDialog`, `ChangeLog`. Provides the browser adapters (`IndexedDBStorage`, `BrowserIdGenerator`, `browserClock`). Boots through `createEditor()` in `bootstrap.ts`.
- **`packages/relay`** — content-blind WebSocket server (Node `http` + `ws`) that fans opaque encrypted frames between peers in the same room. No persistence, no per-message state. `startRelay({ port, host, maxRoomSize, maxMessageBytes })` returns a handle with `roomCount` / `peerCountFor` introspection used by tests.
- **`packages/cli`** — headless command-driven driver. Instantiates the same `Editor` the browser does, but with Node/Bun adapters (`FileStorage`, `NodeIdGenerator`). Reads one command per stdin line, emits NDJSON on stdout. This is how agents (and scripts) can exercise the real stack without a browser.

## Data model — `ScratchDoc`

Defined in `packages/core/src/document/schema.ts`:

```typescript
type ScratchDoc = {
  meta: { title: string; createdAt: number }
  strokes: Record<StrokeId, Stroke>
  strokeOrder: StrokeId[]          // Automerge list — z-order, deterministic merges
  users:   Record<PeerId, { name: string; color: string }>
}

type Stroke = {
  id: StrokeId
  peerId: PeerId                    // original author, informational
  color: string                     // LWW per-field
  width: number                     // LWW per-field
  transform: { x: number; y: number; scale: number; rotate: number }
  points: Array<{ x: number; y: number; t: number }>  // frozen after endStroke
  createdAt: number
}
```

Design choices worth remembering:

- **Strokes are a keyed map plus an order list** rather than a nested tree. Automerge performs best when the shape is shallow. `strokeOrder` is an Automerge list, so concurrent inserts are deterministic and ordering is stable.
- **Geometry is frozen at `endStroke`; post-hoc editing goes through the transform**. A drag mutates `transform.x/y`, a resize mutates `transform.scale`. The raw `points` array is only written to while a stroke is in progress. This lets multiple peers edit the same shape's appearance and position concurrently without fighting over the vertex list.
- **Render pipeline pivots around the stroke's local bbox centre**, not `(0, 0)`. In the renderer: `translate(transform + centre) → rotate → scale → translate(-centre) → draw raw points`. Hit-test (`packages/core/src/editor/hit-test.ts`) applies the same pipeline so selection and eraser line up with what's on screen.
- **Eraser deletes strokes by id** rather than creating eraser strokes. Concurrent "recolour + erase" resolves deterministically to "erased" because an Automerge map-key delete dominates concurrent field writes — a real conflict category worth showing honestly.
- **Selection is client-local, not in the doc**. One selection per peer. When Phase 4 lands, selection may also ride the presence channel so collaborators see each other's selections.

## Merge semantics

These scenarios have explicit tests in `packages/core/src/editor/merge.test.ts` — they're the spike's headline evidence that the CRDT is doing real work.

| Scenario | Automerge resolution |
|---|---|
| Alice and Bob each draw a new stroke simultaneously | Both survive; z-order deterministic |
| Alice recolours S red; Bob recolours S blue | LWW per field — both peers converge on the same colour |
| Alice drags S; Bob resizes S | Different fields; both mutations survive |
| Alice drags S; Bob drags S | LWW per coordinate; last write wins — honest about a real loss |
| Alice recolours S; Bob deletes S | Delete wins; the recolour is dropped |
| Alice erases P,Q offline while Bob draws R | All three survive on reconnect |

"Is Automerge still the right library for this?" Yes. Yjs and Loro offer the same shape of guarantees for the conflict surface we care about. The only reason to revisit would be performance under very large documents, which is not this spike's concern.

## The Editor and undo

`packages/core/src/editor/editor.ts` is the sole source of truth for mutations. React (and the CLI) only call methods on it. Each method does three things atomically:

1. Reads the field it's about to touch.
2. Applies the mutation via `Automerge.change(doc, opts, fn)` with a `{message, time}` on `opts` so the change log reads as `start-stroke`, `append-point`, `set-color`, `translate`, etc.
3. Pushes a small `InverseOp` record onto an in-memory undo stack (see `packages/core/src/editor/undo.ts`).

Undo pops an inverse and applies it as a **new** Automerge change — not a history rewind. That's the CRDT-correct way to undo: undo produces a new, causally-ordered change that can be merged with everyone else's work. The stack lives in RAM only; refreshing the page restores the doc (from IndexedDB) but not the undo history.

Gesture coalescing: drag/resize/rotate fire `translateStroke` / `resizeStroke` / `rotateStroke` many times per second. Each call is a real Automerge change in the doc, but only one `InverseOp` lands on the undo stack, captured at gesture start by `ensureTransformGesture` and finalised by `endGesture`. "One gesture = one undo entry" even though Automerge sees dozens of deltas underneath.

## Canonical empty doc

Every fresh `Editor` is built by `Automerge.load`-ing a single hardcoded byte string — `CANONICAL_EMPTY_BYTES` from `packages/core/src/document/canonical.ts` — under the local peer's actor id. The bytes are computed once at module load: `Automerge.init({ actor: '0'×32 })` followed by an `init` change that assigns `meta`, `strokes`, `strokeOrder`, and `users` to their empty values, then `Automerge.save`'d. Every peer in the world that runs this code computes the same bytes (the canonical actor and `time: 0` make the result deterministic across processes).

Why this matters: Automerge identifies every map and list by an internal ObjID, generated from `(actor, op-counter)`. If each peer ran `Automerge.init` independently, each peer's `d.strokes` map would have a different ObjID. Later, when those docs try to merge, Automerge sees concurrent assignments to the *root* `strokes` field, applies LWW per key, picks one map, and silently orphans every stroke attached to the loser. *Alice's house and Bob's boat can't both survive a merge if their `strokes` maps are different objects.*

By starting from canonical bytes, all peers' `d.strokes` map shares one ObjID. Subsequent stroke writes are per-key adds to *the same* map, which Automerge merges trivially (different stroke ULIDs → different keys → no conflict). Disjoint additions from any number of peers always converge.

This pattern is the right answer for any local-first app on Automerge whose schema includes a container that's set in the init transaction — Limn included. Without it, you've got a latent data-loss bug that only surfaces when two truly-independent docs meet (e.g. both peers offline, both create their doc, both come online and try to merge).

`Editor.load` and `Editor.replaceFromBytes` keep the same shape they had before: load from given bytes under our actor id. They're now the *only* paths into an editor's doc — `create` is just `load(CANONICAL_EMPTY_BYTES, ...)`. Snapshot adoption (`replaceFromBytes` triggered by `SyncEngine.onSnapshot`) is still useful as a fast-bootstrap for late joiners but is no longer load-bearing for correctness; two peers that both came up via `Editor.create` already share root and can converge via bloom sync alone.

## Why per-user local undo, not global

Global undo — "anyone can undo anything" — needs causal-op tracking to handle cases like Bob undoing a stroke that Alice has since repainted. Per-user undo sidesteps this entirely: each peer's stack only contains its own `InverseOp`s. It's what Figma and tldraw ship, and it matches the user's mental model of "undo the last thing *I* did." A future phase could add a separate "history explorer" that materialises any past state from Automerge's built-in history, but that's different from interactive undo.

## Why roll our own command surface instead of a `Command` pattern

Each `Editor` method *is* the command. There is no `DrawingCommand` union dispatched through a `dispatch()` method. An explicit command pattern buys macro recording / replay / logging, but at the cost of indirection — and we already have a durable log of events in the Automerge change stream (labelled via the `{message}` option), which serves the same observability needs. Inverse ops are plain data structures so they stay inspectable and serialisable without the ceremony.

## Persistence

`@automerge/automerge` provides `Automerge.save(doc) → Uint8Array` and `Automerge.load(bytes) → Doc`. The `DocumentStorage` port wraps these bytes; three real implementations exist:

- `InMemoryStorage` — in core's `testing/` folder, also exported for CLI `--memory` mode.
- `IndexedDBStorage` — one DB, one object store (`docs`), bytes keyed by docId. Tested via `fake-indexeddb`.
- `FileStorage` — node FS-backed for the CLI, writes `{docId}.automerge` under a directory.

Saves are debounced (~250ms) to avoid write amplification during pointer-frame-rate drawing. A `beforeunload` flush protects against tab closes. All of this happens in `bootstrap.ts` for the web and `session.ts` for the CLI — the same `editor.onChange` subscription, different side effects.

Doc ids in storage are scoped so joining a room never touches the solo doc:

- `'solo'` — the user's local-only drawing (what they see when there's no fragment in the URL).
- `room:${roomId}` — per-room doc when a share URL is open.

When the user clicks **Share** from a solo doc, we copy the bytes under `'solo'` into `room:${newRoomId}` before installing the engine. When the user **Join**s a room we've never seen, we start with a fresh `Editor` under `room:${roomId}` (which loads from `CANONICAL_EMPTY_BYTES` — see "Canonical empty doc"); the sync-snapshot exchange seeds it from the existing room state. The snapshot path remains useful as a fast bootstrap for catching up to history, but it's no longer the *only* way two peers can converge — peers that both come up fresh share root via the canonical bytes and reconcile via bloom sync alone.

## The change inspector

`packages/web/src/ui/ChangeLog.tsx` is a drawer that reads `editor.getChanges()` (incrementally decoded and cached on the `Editor` for performance) and renders each change with its actor, message, hash, op count, and relative time. By default consecutive `append-point` changes from the same actor collapse into a single "+N points" bundle row; a Raw toggle shows the flat firehose.

The inspector matters because it's the cheapest way to understand what the CRDT is doing. Every message label comes from a shared `CHANGE_MESSAGES` constant so the log reads "start-stroke / append-point / set-color / translate / erase-stroke / undo". Remote changes appear here with the remote peer's name and colour (via `Editor.userInfoForActor(actor)`), not just an actor-id prefix.

## The CLI driver

The hexagonal payoff is that the CLI is *the same Editor* the React app uses. Only the adapter wiring differs (FileStorage instead of IndexedDBStorage, NodeIdGenerator instead of BrowserIdGenerator, Node streams instead of DOM). Commands map 1:1 to Editor methods. Output is NDJSON: one ack per command plus optional `{t:"change"}` events in `--verbose` mode.

`join <url>` (Phase 3) wires the same session into the encrypted WebSocket transport. The CLI also has a `--join <url>` startup flag, used by `just listen <url>` to spin up a verbose read-only observer for any share URL.

## Security model

- URL capability: `https://…/#roomId=<12-char-base64url>&key=<43-char-base64url-256-bit>`. The fragment is never sent to the server; anyone with the URL has full read/write access. Both halves are generated together by `generateRoomCapability()`. The `roomId` is what the client puts in the WebSocket path when talking to the relay (so the relay can route it to the right room); the `key` stays in client memory only and decrypts every frame on arrival. Keeping the room id and key as separate fields (rather than deriving one from the other) preserves the option to rotate the key while keeping the same room — useful for evicting a compromised peer or migrating crypto algorithms — though we don't exercise either today.
- Wire format per WebSocket frame: `[12-byte IV][AES-GCM ciphertext including 16-byte auth tag]`. The plaintext that gets encrypted is `[1-byte frame kind][payload]`, so the kind byte (sync vs presence) is *inside* the encryption envelope — the relay can't even tell what kind of frame it's forwarding. Two frame kinds today: sync (Automerge deltas / snapshots) and presence (ephemeral cursor/name heartbeats — Phase 4).
- A peer with the wrong key sees every incoming frame fail to decrypt; the engine drops it silently (`encrypted-transport.ts:108-111`). They look "Connected" but receive nothing — useful failure mode for diagnosing key mismatches.
- The relay sees room ids (in the WebSocket path), connection counts, frame timing, and ciphertext byte sizes. It cannot see contents or frame kinds. `packages/relay/src/integration.test.ts` has a regression test ("the relay only forwards ciphertext — no plaintext stroke colour leaks") that runs on every `just check`.
- No forward secrecy of past document content (CRDTs require full history to materialise state; ratcheting is incompatible).
- URL rotation is the revocation primitive — generate a new key, re-encrypt, broadcast the new URL out-of-band to the remaining members. Phase 5 deliverable.
- `<meta name="referrer" content="no-referrer">` already set in `index.html` so that chat-app link previews don't leak the fragment through referrers.

## The relay (and what it doesn't keep)

`packages/relay/src/server.ts` is a `node:http` + `ws` (not `Bun.serve` — see watch-out in CLAUDE.md) server. The whole forwarding logic is fifteen lines:

```
ws.on('message', (data, isBinary) => {
  if (!isBinary) close
  if (size > maxMessageBytes) close
  for (peer of room) if (peer !== ws) peer.send(data)
})
```

State the relay holds:

- `rooms: Map<roomId, Set<WebSocket>>` — only live sockets, grouped by the path component (`/<roomId>`).
- Nothing else. No message buffer, no per-peer state, no history, no persistence.

When a socket disconnects, it's removed from the set; when the set empties, the room entry is deleted. **If every peer in a room disconnects, the relay forgets the room exists.** When the relay process restarts, all routing state is gone — peers have to reconnect to rebuild it. None of this is a problem because all authoritative state lives on the clients (Automerge doc + IndexedDB / FileStorage). The relay is a pure fanout.

Implications:

- Restarting the relay is safe at any time. Connected peers will just drop to `offline` until they reconnect (today: manual page refresh; Phase 5: auto-backoff).
- Adding more relay nodes for horizontal scale is sticky-by-room — peers in the same room must reach the same node. A real deployment would add a load balancer with hash-by-roomId routing, or split per-region.
- Spinning up a transient diagnostic peer (`just listen <url>`) is cheap and leaves nothing behind on the server.

## Sync protocol — current shape

Steady-state sync runs on Automerge's per-peer `SyncState` bloom exchange (`packages/core/src/sync/automerge-sync.ts`). Each `SyncEngine` keeps a `Map<PeerId, SyncState>` and drives `generateSyncMessage` / `receiveSyncMessage` per remote peer. Snapshot adoption (`Editor.replaceFromBytes`) is a fast bootstrap for late joiners catching up to a long history, but bloom sync alone is now sufficient for correctness — every peer's root-level objects share an ObjID via `CANONICAL_EMPTY_BYTES` (see "Canonical empty doc"), so disjoint additions converge regardless of who arrived first.

Wire frames (inside the AES-GCM envelope, under `FRAME_KIND_SYNC`):

- **hello** — broadcast on transport-connect. Carries `senderPeerId` + `fresh` bit. A receiving non-fresh peer responds with a snapshot if the sender is fresh; otherwise kicks off a bloom exchange. Receiving a hello always resets the sender's `SyncState` — it's the universal "I just (re)connected" signal, and without the reset a reconnecting peer's offline edits don't propagate (the other side's stale bloom thinks it's already caught up).
- **sync** — per-peer bloom message from Automerge. Consumer updates doc via `Editor.adoptSyncedDoc`, then kicks off another round with the sender.
- **snapshot** — full `Automerge.save(doc)`. One-shot bootstrap for a fresh peer; ignored by non-fresh peers (never clobber local work). Triggered in three places: by hello-fresh handoff, by the first local-change after a `fresh → non-fresh` transition, and as part of onSnapshot-adoption follow-up.

All frames are sender-tagged with the peerId *inside* the encrypted envelope so the content-blind relay never sees who's who.

### Scenarios and what the engine does

| # | Scenario | Behavior | Verified in |
|---|----------|----------|-------------|
| 1 | Two online peers, one draws | Drawer's first local change broadcasts a snapshot; the other peer adopts via `replaceFromBytes`. Subsequent strokes go via bloom `kickOff`. | `relay/integration.test.ts` "two peers converge on a stroke drawn by one"; `relay/partition.test.ts` "two peers converge on edits made while both online" |
| 2 | Fresh peer joins a non-fresh room | Fresh peer's hello(fresh=true) triggers the non-fresh peer to broadcast a snapshot; fresh peer adopts, then bloom catches up to any intervening changes. | `relay/integration.test.ts` "a late peer catches up"; `relay/partition.test.ts` "a peer that was never connected joins late" |
| 3 | Two peers partition, both draw offline, reconnect | Both peers send hello(fresh=false) on reconnect; each resets its peerState for the other; bloom exchange reconciles divergent changes. Shared lineage was established before the partition. | `relay/partition.test.ts` "two peers reconcile divergent edits made during a partition" |
| 4 | Three peers, one isolated during partition | Isolated peer keeps drawing; on reconnect, hello resets its peerState at each other peer; bloom exchanges pairwise converge all three docs. | `relay/partition.test.ts` "three peers reconcile after a partition isolates one of them" |
| 5 | Online peer disconnects, draws offline, reconnects | hello(fresh=false) after reconnect resets the peerState; bloom exchange with the still-online peer propagates the offline stroke. | `relay/partition.test.ts` "a peer that drew offline propagates its work after reconnect" |
| 6 | Identity-only changes (setUserColor / setUserName) on an otherwise-fresh doc | Still treated as fresh (freshness gates on stroke content, not change count). Peer can adopt an incoming snapshot; identity is clobbered on adoption and typically re-applied on next interaction. | `core/sync/sync-engine.test.ts` "adopts a snapshot when our only changes are peer-identity" |
| 7 | Plaintext on the wire | Never. IV + kind byte + ciphertext only; sender peerId is inside the encrypted payload. | `relay/integration.test.ts` "only forwards ciphertext — no plaintext stroke colour leaks" |
| 8 | Transport network blip → auto-reconnect | Transport sees `'close'`, flips to `'offline'`, schedules a reconnect with jittered exponential backoff (500ms → 30s ±25%). On reopen, `sendHello` clears local peerStates and re-announces. | `relay/partition.test.ts` "transport auto-reconnects after a brief network blip" |
| 9 | Relay restart drops peers to offline | Both peers' transports independently retry; whichever reconnects first sends a hello to an empty room (the second peer hasn't joined yet). Local-side peerStates clear in `sendHello` keeps things consistent without relying on the first hello being received. | `relay/partition.test.ts` "relay restart drops peers to offline; they reconnect cleanly" |
| 10 | Returning peer rebuilds from IndexedDB with no live peers | **Test plumbing pending.** Local-storage load already works in `openDoc`'s room branch; transport reconnect is in. The end-to-end IndexedDB rejoin assertion is the last `it.todo`. Phase 5 #4. | `relay/partition.test.ts` `it.todo` "returning peer rebuilds its history from local IndexedDB" |

### Invariants that still bite

- **Pre-canonical-init docs in IndexedDB don't share root with new ones.** `Editor.create` now uses `CANONICAL_EMPTY_BYTES` (see "Canonical empty doc" above), so any pair of peers freshly created today shares root and merges correctly. But docs that were created *before* the canonical-init change landed (sitting in some IndexedDB at `room:${oldRoomId}`) have their own per-peer init and still can't merge with each other or with new canonical-rooted docs. Recovery: clear the stale IndexedDB content (DevTools → Storage, or `just run-demo --fresh` for the demo) so the next boot creates a canonical-rooted doc fresh.
- **`peerStates` grows unbounded over a session.** The content-blind relay has no presence signal to prune on. Acceptable for the spike; revisit alongside Phase 5 item #2 (presence-based eviction).

## Decision log

Newest first. Add to the top when something changes.

- **2026-04-26 — Canonical empty room doc.** Replaced the per-peer `Automerge.init` in `Editor.create` with a hardcoded `CANONICAL_EMPTY_BYTES` blob computed once at module load (`packages/core/src/document/canonical.ts`). Every peer's root-level objects (`d.strokes`, `d.strokeOrder`, `d.users`, `d.meta`) now share an ObjID across the room, which eliminates the longstanding "two independently-initialised docs can't merge losslessly" failure mode. Two peers that both come up fresh and concurrently draw disjoint strokes now converge cleanly via bloom sync alone — no winner/loser decision, no orphaned content. `replaceFromBytes` stays as a fast bootstrap for late joiners but is no longer required for correctness. Pre-existing IndexedDB content from before this change still has independent roots and can't be reconciled retroactively; recovery is to clear that storage. This pattern should port to Limn — any local-first app whose schema includes a container that's set in the init transaction has the same vulnerability.

- **2026-04-19 — "New" toolbar button: fresh empty room, no solo seed.** Opening `/` (no fragment) loaded the `'solo'` IndexedDB doc, and Share always seeded that doc into the new room. "Get me a clean room" therefore meant clearing IndexedDB in DevTools. `handleNew` in `App.tsx` generates a new `RoomCapability`, pushes the URL via `history.replaceState`, copies it to the clipboard, and opens the doc without `seedFromSoloBytes` — so the new room starts at its own init change with zero strokes. Confirms before discarding if the current doc has any strokes (Save is the escape hatch). The old doc stays in IndexedDB untouched; peers still on the old URL are unaffected.
- **2026-04-19 — Shadow-rendered pen + time-based point flush.** `appendPoint` used to do one `Automerge.change` per pointermove sample. At ~2700 changes the per-change cost + full-scene repaint + change-log re-render stacked up to 1–2s hitches while drawing. The pen path now buffers pointer samples in `DrawingCanvas.pendingPoints`, flushes via `setTimeout(100ms)` (or synchronously on `endStroke` / pointer cancel), and composites the pending tail on the canvas so the local user sees their line in real time with zero perceived lag. Remote peers see the stroke materialise in ~100ms chunks. Sibling optimisations: `renderDoc` is rAF-coalesced across `editor.onChange` fan-out; `ChangeLog` subscribes with a 150ms trailing-edge throttle so the dev panel can't pin the main thread on a multi-thousand-row re-render. New core API: `Editor.appendPoints(points[])` does one Automerge change per batch. Trade-off: strokes under construction render local-only until a flush boundary — acceptable because a stroke in flight has identity transform, so the shadow path doesn't need to replay `renderDoc`'s transform stack.
- **2026-04-19 — "fresh" becomes sticky via `hasAnnouncedContent`.** A prior fix (see below) made freshness stroke-count based. That still broke a new case: erasing the last stroke flipped us back to fresh, so `broadcastLocalChange` / `kickOff` short-circuited and the erase itself never propagated (remote peer kept rendering the "erased" stroke until a new draw nudged another kickoff). `isFresh()` is now sticky: once `hasAnnouncedContent` is true (set on first-local-announce or on snapshot adoption), erasing back to zero does NOT re-flip us. A fresh peer loading a non-empty doc from IndexedDB is also handled — the currently-has-strokes check still runs when `hasAnnouncedContent` is false. Regression test: `relay/integration.test.ts` "an erase that empties the doc still propagates to the other peer". Paired UX fix: `Editor.emit('remote')` now nulls `selection` when the resulting doc drops the selected stroke, so the SidePanel doesn't get stuck on "Selected stroke no longer exists." after a remote peer erases your selection.
- **2026-04-19 — Transport auto-reconnect with backoff; `sendHello` clears local peerStates.** Phase 5 item #2. `EncryptedWebSocketTransport` reconnects on every non-intentional close: jittered exponential backoff 500ms → 30s ±25%, configurable via the new `reconnect: ReconnectOptions | false` option. State machine grows a real `'offline'` (retry pending) state distinct from `'closed'` (manually disconnected). The non-obvious half is in `SyncEngine`: every `sendHello` (i.e., every transition into `'connected'`) clears the engine's entire `peerStates` map, because after a reconnect our bloom state for every peer is potentially stale. Without this clear, a relay restart with both peers reconnecting at slightly different times gets stuck — the first reconnector's hello reaches an empty room, only the second peer's hello is received, the receiving side resets but the first reconnector's stale state is never reset on its own. The receiver-side hello-resets rule (added with #1) handles the symmetric half. Flips two `it.todo` in `partition.test.ts`: brief-blip auto-reconnect and relay-restart cleanup. Test-only `relay.dropPeersIn(roomId)` helper added so tests can simulate a network drop without bouncing the whole relay.
- **2026-04-19 — SyncState bloom-filter sync replaces the hand-rolled protocol.** Phase 5 item #1. The `sync-request` / `sync-payload` / `sync-snapshot` triad is gone; `SyncEngine` now maintains a `Map<PeerId, SyncState>` and drives Automerge's `generateSyncMessage` / `receiveSyncMessage` per peer. Sender-peerId is tagged inside the AES-GCM envelope (relay stays content-blind; no regression in threat model). Snapshot stays as the fresh-joiner bootstrap because bloom sync doesn't fix the two-independently-init'd-docs invariant. A hello frame resets the sender's peerState on receive — required so a reconnecting peer's offline edits aren't hidden behind a stale bloom. Flips three `it.todo` cases in `packages/relay/src/partition.test.ts`: two-peer partition reconcile, three-peer isolation reconcile, offline-drew-then-reconnect. Transport auto-reconnect (item #2) and session-peerId persistence (item #6) remain out of scope; `relay/partition.test.ts` still carries three `it.todo` for those.
- **2026-04-19 — "fresh" is stroke-count, not change-count.** `SyncEngine.isFresh` was `getChanges().length <= 1`, but `setUserColor` / `setUserName` (called once at openDoc time for any peer with an entry in localStorage) make 1-2 real Automerge changes. A fresh joiner therefore looked non-fresh, and refused to adopt the originator's snapshot — both browsers ended up "Connected" but stuck. New definition: a doc is fresh iff it has no strokes. Identity changes are peer metadata that re-applies on the next interaction; losing them on snapshot adoption is fine. Same gate now also guards `broadcastLocalChange` so identity-only changes never trigger a snapshot broadcast.
- **2026-04-19 — `Editor.userInfoForActor(actor)` for remote-name rendering.** The change-log's `ActorChip` was showing `actor.slice(0,6)` for any non-local peer. Added a core helper that walks `doc.users` keys and matches each via `actorIdFor(peerId)`, returning the matching peer's `UserInfo`. The chip now uses it for both label and chip background colour (peer's own `color` instead of an actor-hash hue). Test exercises the real sync path (`replaceFromBytes` then later identity changes) — note that the merge path drops user-map entries per the documented Automerge limitation, so the test can't construct the same state via `importBytes`.
- **2026-04-19 — `just fix-binaries` for Sequoia + Dropbox esbuild rejection.** `xattr -cr` (the existing `just unquarantine`) wasn't enough: macOS Sequoia auto-applies `com.apple.provenance` to native binaries inside Dropbox-managed paths and re-applies it after every `bun install`. Gatekeeper rejects them for child-process launches even though the binaries run fine via direct shell invocation, so `just build` died with "The service was stopped: write EPIPE" during `vite.config.ts` transform. New recipe clears xattrs, explicitly drops `com.apple.provenance`, and ad-hoc re-signs every `esbuild` + `*.node` under `node_modules` with `codesign --force --sign -`. Documented in CLAUDE.md's watch-out section.
- **2026-04-19 — `just listen <url>` for read-only room observation.** CLI gained a `--join <url>` startup flag; new `just listen URL` recipe boots a verbose `--memory` peer that joins the room and prints every Automerge change as NDJSON. Useful for diagnosing "why aren't my two browsers syncing?" without DevTools — the listener is itself a third peer, so its sync behaviour is the same as the browsers'.
- **2026-04-19 — room-scoped storage keys (Phase 3).** The solo doc persists under `'solo'`; a room's doc persists under `room:${roomId}`. Joining a room-scoped URL never touches the solo doc; Share copies solo → room-scoped before installing the engine. Keeps the "two fresh Automerge docs can't merge losslessly" invariant safe by guaranteeing that on any given sync exchange, exactly one side is fresh and adopts via snapshot.
- **2026-04-19 — centre-pivot transforms.** Renderer and hit-test switched from origin-pivoted rotate/scale to centre-pivot (`translate → rotate → scale → translate(-centre)`). The origin-pivoted version was surprising at non-trivial positions and broke the resize gesture anchor.
- **2026-04-19 — change inspector (Phase 1.5).** Added a labelled-change log to the UI before tackling sync. Motivation: once Phase 3 streams remote changes through the same doc, having a ready-made view to read off "that's bob" / "this was a set-color at 12:03" saves a round-trip every time something feels off.
- **2026-04-19 — headless CLI promoted to Phase 2.5.** Originally Phase 3.5. Moved earlier so agents could exercise the real Editor without a browser while we still have the simplicity of solo mode. Phase 3 just adds a `join` command; the grammar stays the same.
- **2026-04-19 — rendering size tracked via `ResizeObserver`.** Canvas was sized on `window.resize` only, so opening the inspector drawer de-synced the backing buffer from the CSS size. `ResizeObserver` fixes both pen-cursor offset and repaint-on-resize.
- **2026-04-19 — selection change emits `onChange`.** `Editor.selectStroke` mutates client-local state, but the React side panel and canvas need to re-render when selection changes. Emitting a `'local'` event is the simplest path; there's a regression test for it.
- **2026-04-19 — class/type names must not include "Limn".** This is a research spike; its findings may inform Limn but this is not the Limn app. Domain types are `Scratch*`.
- **2026-04-19 — justfile is the single entry point for common commands.** Build, test, clean, reinstall, diagnose — all through `just`. Ad-hoc bash is a smell; if we need to do something twice, it belongs in the justfile.
- **2026-04-19 — Automerge, not Yjs/Loro.** Stay aligned with the research doc; port behind an interface so the decision could be reversed. Same conflict-resolution story across the three libraries for our data model.
- **2026-04-19 — per-user local undo, not global.** Matches Figma and tldraw. Avoids needing causal-op tracking to handle "undo the thing I did that conflicted with something you've since built on top of".
- **2026-04-19 — headless CLI + Playwright MCP are the two agent-drivable testing paths.** See `packages/cli/` for the first; Playwright wiring lands in Phase 5.
