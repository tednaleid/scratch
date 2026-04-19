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
│ adapters (browser, CLI, or future: relay sync)                │
│   IndexedDBStorage / FileStorage / InMemoryStorage            │
│   BrowserClock / systemClock                                  │
│   BrowserIdGenerator / NodeIdGenerator / SeededIdGenerator    │
│   EncryptedWebSocketTransport  (Phase 3)                      │
│   WebCryptoProvider            (Phase 3)                      │
└──────────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────────┐
│ relay/ (Bun WebSocket server, Phase 3)                        │
│   content-blind room forwarder, forwards opaque ciphertext    │
└──────────────────────────────────────────────────────────────┘
```

The rule that goes with this picture:

> Nothing in `core/` imports `crypto.subtle`, `IndexedDB`, `WebSocket`, `window`, React, or any browser-specific module. All of that is reached through ports. Tests in `core/` use in-memory adapters exclusively.

## Package responsibilities

- **`packages/core`** — framework-free domain code. `Editor`, `ScratchDoc`, ports, in-memory doubles, all behavioural tests. Exports a single `@scratch/core` entry point.
- **`packages/web`** — React + Vite UI. Owns the `DrawingCanvas`, `StrokeRenderer`, `Toolbar`, `SidePanel`, `NameDialog`, `ChangeLog`. Provides the browser adapters (`IndexedDBStorage`, `BrowserIdGenerator`, `browserClock`). Boots through `createEditor()` in `bootstrap.ts`.
- **`packages/relay`** — a placeholder today. Phase 3 turns this into the content-blind Bun WebSocket server that routes opaque encrypted frames between peers in a room.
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

When the user clicks **Share** from a solo doc, we copy the bytes under `'solo'` into `room:${newRoomId}` before installing the engine. When the user **Join**s a room we've never seen, we start with a fresh `Editor` under `room:${roomId}`; the sync-snapshot exchange seeds it. This preserves the "two fresh docs can't merge" invariant — we never try to merge two independently-initialised docs, because only *one* of them is ever the fresh side of an adoption.

## The change inspector

`packages/web/src/ui/ChangeLog.tsx` is a drawer that reads `editor.getChanges()` (incrementally decoded and cached on the `Editor` for performance) and renders each change with its actor, message, hash, op count, and relative time. By default consecutive `append-point` changes from the same actor collapse into a single "+N points" bundle row; a Raw toggle shows the flat firehose.

The inspector matters because it's the cheapest way to understand what the CRDT is doing. Every message label comes from a shared `CHANGE_MESSAGES` constant so the log reads "start-stroke / append-point / set-color / translate / erase-stroke / undo". When encrypted sync lands in Phase 3, remote changes will appear here with a different actor chip — the same view, extended.

## The CLI driver

The hexagonal payoff is that the CLI is *the same Editor* the React app uses. Only the adapter wiring differs (FileStorage instead of IndexedDBStorage, NodeIdGenerator instead of BrowserIdGenerator, Node streams instead of DOM). Commands map 1:1 to Editor methods. Output is NDJSON: one ack per command plus optional `{t:"change"}` events in `--verbose` mode.

Phase 3 adds a single command — `join <url>` — to wire the same session into the encrypted WebSocket transport. Everything else (draw / select / recolour / undo / snapshot / heads / changes) already works.

## Security model (target shape for Phase 3)

These are commitments for when encrypted sync lands, documented here so the target stays fixed while the plumbing is built.

- URL capability: `https://…/#id=<12-char-base64url>&key=<43-char-base64url-256-bit>`. The fragment is never sent to the server; anyone with the URL has full read/write access.
- Wire format per WebSocket frame: `[12-byte IV][1-byte frame kind][AES-GCM ciphertext incl. 16-byte tag]`. Two frame kinds: sync (Automerge deltas) and presence (ephemeral cursor/name heartbeats).
- The relay sees room ids, connection counts, and ciphertext byte streams. It cannot see contents. A relay-level test asserts no forwarded bytes contain known plaintext substrings.
- No forward secrecy of past document content (CRDTs require full history to materialise state; ratcheting is incompatible).
- URL rotation is the revocation primitive — generate a new key, re-encrypt, broadcast the new URL out-of-band to the remaining members.
- `<meta name="referrer" content="no-referrer">` already set in `index.html` so that chat-app link previews don't leak the fragment through referrers.

## Decision log

Newest first. Add to the top when something changes.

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
