# Scratch — current state (2026-04-19)

This document is the entry point for a new Claude (or human) picking up the spike. Evergreen ground rules and watch-outs live in `CLAUDE.md` and aren't repeated here. The full design rationale lives in `ARCHITECTURE.md`. The original phased master plan is `docs/spec/plan.md`.

## TL;DR

Phase 5 item #1 is in. Diverged peers now reconcile cleanly via Automerge's per-peer `SyncState` (bloom-filter sync): two-peer partitions, three-peer partitions with one isolated, and offline-drew-then-reconnect all converge. Hand-rolled `sync-request` / `sync-payload` / `sync-snapshot` protocol is gone; `Editor.replaceFromBytes` stays as the narrow fresh-joiner bootstrap because bloom sync doesn't fix the "two independently-init'd docs can't merge losslessly" invariant. 120 tests pass + 3 marked TODO across 20 files; `just check`, `just build`, and `just smoke-cli` are all green.

The next load-bearing item is **transport reconnect/backoff** (Phase 5 #2) — a network blip still requires a page refresh; the three remaining `it.todo` cases in `packages/relay/src/partition.test.ts` are all gated on that. See `ARCHITECTURE.md`'s "Sync protocol — current shape" section for the full scenarios table.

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
| 5 — remaining | open | See "Backlog" below. |

## What's solid (and how to verify)

- `just check` — 120 passing + 3 todo across `core`, `web`, `relay`, `cli`. ESLint and `tsc -b` both clean.
- `just build` — production Vite bundle (~1.18s after `just fix-binaries` if Sequoia esbuild trips). WASM + top-level-await plugins handle Automerge.
- `just smoke-cli` — boots a real relay on an ephemeral port, spawns two CLI subprocesses, has them join the same room via the share URL, asserts a stroke from one shows up as `{t:"change"}` events on the other. End-to-end proof of the encrypted wire path without a browser.
- `just listen <share-url>` — read-only observer; useful for debugging "why aren't my browsers syncing?" without DevTools. Spins up a verbose `--memory` peer that joins the room and prints every Automerge change as NDJSON.
- `packages/relay/src/integration.test.ts` — captures every outbound frame and asserts it contains no plaintext stroke colour. Runs in `just check`.
- `packages/relay/src/partition.test.ts` — now covers the full partition matrix (two-peer divergent, three-peer isolated, offline-drew-then-reconnect) alongside the always-online happy path and late-joiner snapshot adoption. Three `it.todo` cases remain, all gated on transport reconnect landing.

For the full behavioural contract (happy path, partitions, known gaps, invariants), see `ARCHITECTURE.md` → "Sync protocol — current shape" — it has a scenarios table that maps each scenario to the test that pins it down.

## Backlog (Phase 5, remaining)

In rough order of "blocks the demo experience" → "polish":

1. **Transport reconnect/backoff** — *load-bearing*. `EncryptedWebSocketTransport` doesn't reconnect when the WebSocket closes. A network blip requires a page refresh today. Phase 5 calls for 500 ms → 30 s jittered backoff, with the existing `<SyncStatus>` chip reflecting the in-progress reconnect. Flips two `it.todo` cases: *"transport auto-reconnects after a brief network blip"* and *"relay restart drops peers to offline; they reconnect cleanly"* (the relay-restart case is just transport reconnect exercising the relay-side disconnect path — same fix). Now that SyncState is in place, reconnect only needs to rebuild the transport and re-`start` the engine; the hello-resets-peerState rule handles the rest.
2. **Rotate URL** — generate a new capability, copy doc bytes into `room:${newRoomId}`, broadcast the new URL, signal old peers via a presence frame to reconnect or know they've been evicted.
3. **First-open loading skeleton** — better than the current bare "Loading…" while a snapshot adoption is in flight.
4. **Session persistence of peerId + last-seen cap per room** — refreshing a shared URL keeps the same peer identity; returning to a known room without the full URL works. The local-storage half (loading the room doc back from IndexedDB) already works in `openDoc`'s room branch; the missing piece is convergence-on-rejoin, which falls out as a side effect of item 1. Once it lands, the *"returning peer rebuilds its history from local IndexedDB"* `it.todo` flips green.
5. **Playwright two-context regression test** — drive the headline two-browser demo in CI. Builds on item 1.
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
648f277 phase 5 #1: post-partition reconciliation via SyncState
2e9fc14 CURRENT_STATE.md: map each partition.test.ts it.todo to a backlog item
2d55905 CLAUDE.md: point at docs/spec/CURRENT_STATE.md, fix stale facts
8837eb8 add docs/spec/CURRENT_STATE.md as the tracked state-of-the-spike doc
efa982a phase 4: multi-erase coalescing, presence cursors, author tooltip
ae90122 document current sync behaviour and partition gaps
c66dbd9 show remote peers' names + colours in the change log
0faf11d fix sync: identity-only joiner couldn't adopt snapshot; add just listen
4782917 phase 3 verification: just smoke-cli end-to-end test
```
