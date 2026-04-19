# Scratch — current state (2026-04-19)

This document is the entry point for a new Claude (or human) picking up the spike. Evergreen ground rules and watch-outs live in `CLAUDE.md` and aren't repeated here. The full design rationale lives in `ARCHITECTURE.md`. The original phased master plan is `docs/spec/plan.md`.

## TL;DR

Phase 4 is in. Two browsers on the same share URL converge, see each other's live cursors with names, get author tooltips when hovering remote strokes, and a multi-stroke eraser drag undoes in one click. 109 tests pass + 6 marked TODO across 19 files; `just check`, `just build`, and `just smoke-cli` are all green.

The next chunk of work is Phase 5 (full-fidelity sync + UX polish). The most load-bearing item is **post-partition reconciliation** — diverged peers don't currently converge when they reconnect; `packages/relay/src/partition.test.ts` documents that and related gaps as executable `it.todo` cases.

## Where each phase landed

| Phase | Status | Headline |
|---|---|---|
| 0 — scaffolding | done | Bun workspace, justfile, vitest, ESLint, TS project refs. |
| 1 — drawing on Automerge | done | Editor + every drawing/selection/mutation command, per-user undo, gesture coalescing, 9 merge-semantics tests. |
| 1.5 — change inspector | done | Bottom drawer reads `editor.getChanges()`, renders actor / message / hash / op count. Remote peers' names + colours render via `editor.userInfoForActor(actor)`. |
| 2 — IndexedDB persistence | done | `IndexedDBStorage` adapter, debounced save, beforeunload flush. |
| 2.5 — headless CLI | done | `just cli`, NDJSON I/O, every Editor command on stdin. `--memory`, `--verbose`, `--peer`, `--join <url>`. |
| 3 — encrypted sync | done | Content-blind relay (node:http + ws), `EncryptedWebSocketTransport` (AES-GCM 256, 12B IV, kind byte inside the envelope), `SyncEngine` (sync-request / sync-payload / sync-snapshot), URL capability `#id=…&key=…`, room-scoped storage (`'solo'` vs `room:${roomId}`), in-place editor swap on Share, CLI `join <share-url>`. |
| 4 — collaboration UX | done | `WebSocketPresence` adapter, 20Hz throttled cursor broadcast, `<CursorLayer>` with idle prune, hover-tooltip with author name, eraser-drag coalesces to single undo. |
| 5 — full-fidelity | open | See "Backlog" below. |

## What's solid (and how to verify)

- `just check` — 109 passing + 6 todo across `core`, `web`, `relay`, `cli`. ESLint and `tsc -b` both clean.
- `just build` — production Vite bundle (~1.18s after `just fix-binaries` if Sequoia esbuild trips). WASM + top-level-await plugins handle Automerge.
- `just smoke-cli` — boots a real relay on an ephemeral port, spawns two CLI subprocesses, has them join the same room via the share URL, asserts a stroke from one shows up as `{t:"change"}` events on the other. End-to-end proof of the encrypted wire path without a browser.
- `just listen <share-url>` — read-only observer; useful for debugging "why aren't my browsers syncing?" without DevTools. Spins up a verbose `--memory` peer that joins the room and prints every Automerge change as NDJSON.
- `packages/relay/src/integration.test.ts` — captures every outbound frame and asserts it contains no plaintext stroke colour. Runs in `just check`.

## Backlog (Phase 5)

In rough order of "blocks the demo experience" → "polish":

1. **Post-partition reconciliation** — *load-bearing*. Two peers that diverge while disconnected don't converge when they reconnect: each is non-fresh, each ignores the other's `sync-snapshot`, and `applyIncomingChanges` throws on missing deps with no recovery. The proper fix is to adopt Automerge's per-peer `Automerge.SyncState` (bloom-filter sync) instead of the current snapshot-or-incremental dichotomy; the existing snapshot path then becomes a fallback for fresh joiners only (this is a Phase-5 design call by the author of this doc, not yet captured in ARCHITECTURE.md's decision log). Implementing this flips three `it.todo` cases in `packages/relay/src/partition.test.ts` to passing: *"two peers reconcile divergent edits made during a partition"*, *"three peers reconcile after a partition isolates one of them"*, and *"a peer that drew offline propagates its work after reconnect"*.
2. **Transport reconnect/backoff** — `EncryptedWebSocketTransport` doesn't reconnect when the WebSocket closes. A network blip requires a page refresh today. Phase 5 calls for 500 ms → 30 s jittered backoff, with the existing `<SyncStatus>` chip reflecting the in-progress reconnect. Flips two `it.todo` cases: *"transport auto-reconnects after a brief network blip"* and *"relay restart drops peers to offline; they reconnect cleanly"* (the relay-restart case is just transport reconnect exercising the relay-side disconnect path — same fix).
3. **Missing-dep recovery on incremental sync-payload** — same root cause as item 1; same fix (drops out of the `Automerge.SyncState` adoption).
4. **Rotate URL** — generate a new capability, copy doc bytes into `room:${newRoomId}`, broadcast the new URL, signal old peers via a presence frame to reconnect or know they've been evicted.
5. **First-open loading skeleton** — better than the current bare "Loading…" while a snapshot adoption is in flight.
6. **Session persistence of peerId + last-seen cap per room** — refreshing a shared URL keeps the same peer identity; returning to a known room without the full URL works. The local-storage half (loading the room doc back from IndexedDB) already works in `openDoc`'s room branch; the missing piece is convergence-on-rejoin, which becomes correct as a side effect of items 1+2. Once both land, the *"returning peer rebuilds its history from local IndexedDB"* `it.todo` flips green.
7. **Playwright two-context regression test** — drive the headline two-browser demo in CI. Builds on the reconnect work.
8. **Doc compaction** — long-lived rooms accumulate change history; need a story for when to trigger Automerge's snapshot-and-discard.

Phase 4 also has loose ends explicitly deferred in the Phase 4 plan:
- CLI presence: `--verbose` shows `{t:"change"}` events but not cursors; wiring `WebSocketPresence` (or a CLI equivalent) into `main.ts` and emitting `{t:"presence", peerId, x, y, name}` is a small follow-up.
- `<SyncStatus>` polish (animated dot, latency badge).
- Selection presence — `selectionStrokeId` is already in the `PresenceMessage` shape, just not emitted or rendered.

## Useful files to know about

- `packages/core/src/sync/sync-engine.ts` — the protocol state machine. Read this before changing any sync behaviour.
- `packages/core/src/sync/encrypted-transport.ts` — wire format. Crucially, the kind byte (sync vs presence) is *inside* the AES-GCM envelope, not in the clear.
- `packages/web/src/bootstrap.ts` — the `openDoc({ kind: 'solo' | 'room' }, peerId)` helper that funnels solo boot, share-click, and hash-join through one path.
- `packages/web/src/canvas/CursorLayer.tsx` and `packages/web/src/adapters/web-socket-presence.ts` — reference for how presence rides alongside sync without touching the CRDT path.
- `packages/relay/src/partition.test.ts` — executable Phase 5 backlog. Each `it.todo` is the spec for one piece of work.
- `packages/relay/src/integration.test.ts` — the canonical wiring example. Mirror its `makePeer` shape when you need to assemble a peer in a test.
- `ARCHITECTURE.md` — full design rationale, decision log, sync-gap explanation, security model. Read once when starting; check the decision log when something feels surprising.

## Recent commits (newest first)

```
efa982a phase 4: multi-erase coalescing, presence cursors, author tooltip
ae90122 document current sync behaviour and partition gaps
c66dbd9 show remote peers' names + colours in the change log
0faf11d fix sync: identity-only joiner couldn't adopt snapshot; add just listen
4782917 phase 3 verification: just smoke-cli end-to-end test
e69ecf4 tooling: just fix-binaries for Sequoia esbuild rejection + diagnostics
772b791 phase 3: CLI join <share-url> command
7351420 phase 3: room-aware web bootstrap with Share button and SyncStatus chip
05c2033 phase 3: SyncEngine state-change listener
669f3db document room-scoped storage keys
```
