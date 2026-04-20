# Scratch — current state (2026-04-19)

This document is the entry point for a new Claude (or human) picking up the spike. Evergreen ground rules and watch-outs live in `CLAUDE.md` and aren't repeated here. The full design rationale lives in `ARCHITECTURE.md`. The original phased master plan is `docs/spec/plan.md`.

## TL;DR

Phase 5 items #1 and #2 are in, plus post-landing polish: erase-to-empty now propagates (the sticky-freshness fix), remote erases clear local selection, and the pen path switched to shadow-rendered point batching so drawing stays snappy at large history sizes. There's also a **New** toolbar button for spinning up a fresh empty room without dragging the solo doc along. 129 tests pass + 1 marked TODO across 20 files; `just check`, `just build`, and `just smoke-cli` are all green.

The remaining `it.todo` is *"returning peer rebuilds its history from local IndexedDB"* (Phase 5 #6 — session peerId persistence + IndexedDB-only restart). The local-storage half already works in `openDoc`; the test needs a small bit of plumbing to assert end-to-end. See `ARCHITECTURE.md`'s "Sync protocol — current shape" section for the full scenarios table.

## Where each phase landed

| Phase | Status | Headline |
|---|---|---|
| 0 — scaffolding | done | Bun workspace, justfile, vitest, ESLint, TS project refs. |
| 1 — drawing on Automerge | done | Editor + every drawing/selection/mutation command, per-user undo, gesture coalescing, 9 merge-semantics tests. |
| 1.5 — change inspector | done | Bottom drawer reads `editor.getChanges()`, renders actor / message / hash / op count. Remote peers' names + colours render via `editor.userInfoForActor(actor)`. |
| 2 — IndexedDB persistence | done | `IndexedDBStorage` adapter, debounced save, beforeunload flush. |
| 2.5 — headless CLI | done | `just cli`, NDJSON I/O, every Editor command on stdin. `--memory`, `--verbose`, `--peer`, `--join <url>`. |
| 3 — encrypted sync | done | Content-blind relay (node:http + ws), `EncryptedWebSocketTransport` (AES-GCM 256, 12B IV, kind byte inside the envelope), `SyncEngine` (sync-request / sync-payload / sync-snapshot, since superseded by Phase 5.1), URL capability `#roomId=…&key=…`, room-scoped storage (`'solo'` vs `room:${roomId}`), in-place editor swap on Share, CLI `join <share-url>`. |
| 4 — collaboration UX | done | `WebSocketPresence` adapter, 20Hz throttled cursor broadcast, `<CursorLayer>` with idle prune, hover-tooltip with author name, eraser-drag coalesces to single undo. |
| 5.1 — post-partition reconciliation | done | Per-peer `Automerge.SyncState` bloom sync. Sender-tagged hello / sync / snapshot frames inside the AES-GCM envelope. Hello resets peerState on receive (solves the stale-bloom bug after reconnect). |
| 5.2 — transport reconnect/backoff | done | `EncryptedWebSocketTransport` auto-reconnects after non-intentional close with jittered exponential backoff (500ms → 30s ±25%). New `'offline'` state distinct from `'closed'`. `sendHello` clears local peerStates so a relay-restart with both peers reconnecting at different times still converges (the first reconnector's hello reaches an empty room). |
| 5.2a — erase/selection/perf polish | done | Sticky freshness (`hasAnnouncedContent`) so erasing the last stroke still propagates. `Editor.emit('remote')` clears `selection` if the new doc drops it. `Editor.appendPoints([])` batches a pen gesture into one Automerge change per flush; `DrawingCanvas` flushes every 100ms and shadow-renders the pending buffer as the current stroke's tail so there's zero local lag. Paint coalesced per rAF; change-log subscribes with a 150ms throttle. **New** toolbar button starts a fresh empty room without seeding from solo. |
| 5 — remaining | open | See "Backlog" below. |

## What's solid (and how to verify)

- `just check` — 129 passing + 1 todo across `core`, `web`, `relay`, `cli`. ESLint and `tsc -b` both clean.
- `just build` — production Vite bundle (~1.18s after `just fix-binaries` if Sequoia esbuild trips). WASM + top-level-await plugins handle Automerge.
- `just smoke-cli` — boots a real relay on an ephemeral port, spawns two CLI subprocesses, has them join the same room via the share URL, asserts a stroke from one shows up as `{t:"change"}` events on the other. End-to-end proof of the encrypted wire path without a browser.
- `just listen <share-url>` — read-only observer; useful for debugging "why aren't my browsers syncing?" without DevTools. Spins up a verbose `--memory` peer that joins the room and prints every Automerge change as NDJSON.
- `packages/relay/src/integration.test.ts` — captures every outbound frame and asserts it contains no plaintext stroke colour. Runs in `just check`.
- `packages/relay/src/partition.test.ts` — covers the full partition + reconnect matrix (two-peer divergent, three-peer isolated, offline-drew-then-reconnect, brief-blip auto-reconnect, relay-restart) alongside the always-online happy path and late-joiner snapshot adoption. One `it.todo` remains (IndexedDB-only returning-peer rejoin).

For the full behavioural contract (happy path, partitions, known gaps, invariants), see `ARCHITECTURE.md` → "Sync protocol — current shape" — it has a scenarios table that maps each scenario to the test that pins it down.

## Backlog (Phase 5, remaining)

In rough order of "blocks the demo experience" → "polish":

1. **`<SyncStatus>` reconnect polish** — reflect `'offline'` and the in-progress reconnect (e.g., pulsing dot, "reconnecting…" label) instead of a static "offline" tag. Transport already exposes the `'offline'` state; just needs UI.
2. **Rotate URL** — generate a new capability, copy doc bytes into `room:${newRoomId}`, broadcast the new URL, signal old peers via a presence frame to reconnect or know they've been evicted.
3. **First-open loading skeleton** — better than the current bare "Loading…" while a snapshot adoption is in flight.
4. **Session persistence of peerId + IndexedDB-only rejoin test** — refreshing a shared URL keeps the same peer identity; the *"returning peer rebuilds its history from local IndexedDB"* `it.todo` needs the test plumbing to pin it down end-to-end. The local-storage half already works in `openDoc`'s room branch; transport reconnect is in; only the test wiring is missing.
5. **Playwright two-context regression test** — drive the headline two-browser demo in CI. Now unblocked.
6. **Presence-based eviction of `peerStates`** — the `Map<PeerId, SyncState>` grows unbounded because the content-blind relay doesn't signal disconnects. Prune when presence stops arriving from a peer.
7. **Doc compaction** — long-lived rooms accumulate change history; need a story for when to trigger Automerge's snapshot-and-discard.

Phase 4 also has loose ends explicitly deferred in the Phase 4 plan:
- CLI presence: `--verbose` shows `{t:"change"}` events but not cursors; wiring `WebSocketPresence` (or a CLI equivalent) into `main.ts` and emitting `{t:"presence", peerId, x, y, name}` is a small follow-up.
- `<SyncStatus>` polish (animated dot, latency badge).
- Selection presence — `selectionStrokeId` is already in the `PresenceMessage` shape, just not emitted or rendered.

## Useful files to know about

- `packages/core/src/sync/sync-engine.ts` — protocol state machine. hello / sync / snapshot handlers, `Map<PeerId, SyncState>`, peerState reset on hello. Read before changing any sync behaviour.
- `packages/core/src/sync/automerge-sync.ts` — thin wrapper around Automerge's `initSyncState` / `generateSyncMessage` / `receiveSyncMessage`. One place to mock out.
- `packages/core/src/sync/sync-frame.ts` — wire codec. `[subkind][idLen][senderPeerId][body]` under the AES-GCM envelope.
- `packages/core/src/sync/encrypted-transport.ts` — envelope. The kind byte (sync vs presence) is *inside* the AES-GCM ciphertext, not in the clear.
- `packages/web/src/bootstrap.ts` — the `openDoc({ kind: 'solo' | 'room' }, peerId)` helper that funnels solo boot, share-click, and hash-join through one path.
- `packages/web/src/canvas/CursorLayer.tsx` and `packages/web/src/adapters/web-socket-presence.ts` — reference for how presence rides alongside sync without touching the CRDT path.
- `packages/relay/src/partition.test.ts` — scenario specs, including the three remaining `it.todo` for Phase 5 items #2 and #6. Also holds the `reconnect(peer, roomId, keyBytes)` helper — if you need a peer to come back with its pre-disconnect editor state, mirror that helper.
- `packages/relay/src/integration.test.ts` — the canonical wiring example. Mirror its `makePeer` shape when you need to assemble a peer in a test.
- `ARCHITECTURE.md` — full design rationale, decision log, sync scenarios table, security model. Read once when starting; check the decision log when something feels surprising.

## Recent commits (newest first)

```
c45acc7 add New toolbar button: fresh empty room, no solo seed
4181d94 perf: batch pen points, rAF-coalesce paint, throttle change log
92fc98b fix: erase-to-empty now propagates; remote erase clears local selection
483ccb8 diagnostics: Save button, just inspect, Copy diagnostics
3806fcd SyncStatus: clickable connection toggle for partition simulation
9203843 docs: reflect Phase 5 #2 landing; scenarios table rows 8-9 now handled
90ca0c8 phase 5 #2: transport reconnect/backoff with peerStates clear on hello
bbb258d share URL: rename `#id=` to `#roomId=`; tighten an integration waitFor
fbc04d1 docs: reflect Phase 5 #1 landing; add sync scenarios table
648f277 phase 5 #1: post-partition reconciliation via SyncState
```
