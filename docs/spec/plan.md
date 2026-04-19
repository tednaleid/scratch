# Plan: Local-first collaborative drawing spike

**Working directory:** `/Users/tednaleid/Library/CloudStorage/Dropbox/code/scratch/localfirsttest`
**Plan artifact destination (when executed):** `docs/spec/` in this repo
**Source research:** `docs/spec/research.md` (the Limn CRDT migration plan)

---

## Context

Ted has a research doc (`docs/spec/research.md`) laying out how to make his mind-map app Limn collaborative via Automerge + encrypted WebSocket relay. He doesn't want to change Limn yet — he wants a **separate investigation repo** that proves the moving parts end-to-end on a simpler domain: a collaborative drawing canvas.

The spike exists to:

1. De-risk the research doc's architecture by implementing it against a fresh domain where nothing is sunk cost.
2. Produce reusable patterns (ports/adapters, encrypted network adapter, storage adapter, presence channel, relay) that can be lifted into Limn or future local-first apps.
3. Validate subjective calls — is the URL-fragment capability model ergonomic, is per-user undo the right default, does the relay actually stay content-blind.
4. **Demonstrate the merge semantics of the CRDT visibly.** An append-only drawing app would never actually conflict. The spike intentionally lets users mutate existing shapes (select a stroke; change its color; move, resize, or rotate it) so that concurrent writes to the same fields produce the conflicts a CRDT is designed to resolve.

Technology choices confirmed with Ted:

- **Per-user local undo** (each peer undoes only their own strokes; no causal-op tracking needed)
- **Automerge** (stay aligned with the research doc; port behind an interface so it could be swapped)
- **Full-fidelity** spike (rotate URL, reconnect UX, presence heartbeats, session persistence all in scope)
- **Bun + TypeScript** for both client and relay (matches Limn)

## High-level architecture

Three orthogonal layers, the same split the research doc prescribes:

```
 ┌─────────────────────────────────────────────────────────┐
 │  UI (React + HTML5 Canvas)                              │
 │    drives ──▶ inbound ports                             │
 └─────────────────────────────────────────────────────────┘
 ┌─────────────────────────────────────────────────────────┐
 │  core/  (zero browser deps)                             │
 │  ┌──────────────────────────────────────────────────┐   │
 │  │ Editor  (sole source of truth)                   │   │
 │  │  - applies DrawingCommands                       │   │
 │  │  - owns per-user undo stack                      │   │
 │  │  - emits change events                           │   │
 │  └──────────────────────────────────────────────────┘   │
 │  ┌──────────────────────────────────────────────────┐   │
 │  │ Document  (Automerge wrapper)                    │   │
 │  │  - ScratchDoc schema                               │   │
 │  │  - change transactions                           │   │
 │  └──────────────────────────────────────────────────┘   │
 │         outbound ports (interfaces only)                │
 │  DocumentStorage | NetworkTransport | CryptoProvider    │
 │  Clock | IdGenerator | RandomSource | Presence          │
 └─────────────────────────────────────────────────────────┘
 ┌─────────────────────────────────────────────────────────┐
 │  adapters/  (browser-specific implementations)          │
 │   IndexedDBStorage   EncryptedWebSocketTransport        │
 │   WebCryptoProvider  BrowserClock  UlidIdGen            │
 └─────────────────────────────────────────────────────────┘
 ┌─────────────────────────────────────────────────────────┐
 │  relay/  (Bun WebSocket server, content-blind)          │
 │   - forwards opaque ciphertext between peers in a room  │
 │   - ~60 LOC, no persistence                             │
 └─────────────────────────────────────────────────────────┘
```

The dotted rule: **nothing in `core/` imports `crypto.subtle`, `IndexedDB`, `WebSocket`, `window`, React, or `@automerge/automerge-repo`'s browser-specific adapters.** All of that is reached through ports. Tests in `core/` use in-memory adapters exclusively.

## Repo layout

```
localfirsttest/
  justfile                      # all common commands
  package.json                  # bun workspace root
  bun.lock
  tsconfig.json                 # references-based project config
  eslint.config.js
  vitest.config.ts
  packages/
    core/                       # zero browser deps
      src/
        document/
          schema.ts             # ScratchDoc types
          document.ts           # Automerge wrapper (behind CrdtDocument port)
        editor/
          editor.ts             # command dispatch, undo/redo
          commands.ts           # DrawingCommand union + handlers
          undo.ts               # per-user inverse-op stack
        ports/
          storage.ts            # DocumentStorage interface
          transport.ts          # NetworkTransport interface
          crypto.ts             # CryptoProvider interface
          presence.ts           # Presence interface (ephemeral channel)
          clock.ts              # Clock interface
          ids.ts                # IdGenerator interface
        sync/
          sync-engine.ts        # glue: Editor changes ↔ transport, presence ↔ UI
          url.ts                # share-URL parse/construct (fragment: id + key)
        __tests__/
          ... (red/green tests using in-memory adapters)
    web/                        # React + DOM adapters
      src/
        main.tsx
        App.tsx
        canvas/
          DrawingCanvas.tsx     # pointer events → DrawingCommands
          StrokeRenderer.ts     # paints strokes to <canvas>
          CursorLayer.tsx       # remote cursors with name labels
        ui/
          Toolbar.tsx           # pen/eraser/color/undo/redo
          ShareButton.tsx
          SyncStatus.tsx        # connected / offline / syncing
          NameDialog.tsx        # set alias on first open
        adapters/
          indexed-db-storage.ts
          encrypted-ws-transport.ts
          web-crypto-provider.ts
          webcrypto-presence.ts
          browser-clock.ts
          ulid-ids.ts
        bootstrap.ts            # wires adapters → Editor → React
      index.html
      vite.config.ts
    relay/                      # bun WebSocket server
      src/
        server.ts               # ~60 LOC
        rate-limit.ts
      src/__tests__/
    cli/                        # headless client driver — agent-testable
      src/
        main.ts                 # argv/stdin command loop
        session.ts              # wraps Editor + real EncryptedWsTransport
        commands.ts             # human-readable command grammar
        output.ts               # emits NDJSON events to stdout
      src/__tests__/
  docs/
    spec/
      research.md               # existing — unchanged
      plan.md                   # copy of this plan (committed on first exec)
      phase-0-scaffolding.md
      phase-1-drawing-on-automerge.md
      phase-2-storage.md
      phase-3-encrypted-sync.md
      phase-4-collaboration.md
      phase-5-polish.md
```

## Data model

Schema held in the Automerge doc. Strokes are the CRDT-native unit; nothing is raster.

```typescript
// packages/core/src/document/schema.ts

export type StrokeId = string    // ULID, client-generated
export type PeerId   = string    // ULID, generated once per device, persisted in localStorage

export type ScratchDoc = {
  meta: { title: string; createdAt: number }
  strokes: Record<StrokeId, Stroke>
  strokeOrder: StrokeId[]                           // Automerge list — z-order
  users:   Record<PeerId, { name: string; color: string }>
}

export type Stroke = {
  id: StrokeId
  peerId: PeerId                                    // original author, informational
  // Mutable fields — any peer can change any of these after creation.
  color: string                                     // hex; LWW per-field on concurrent edits
  width: number                                     // LWW per-field
  transform: {
    x: number                                       // translate in canvas units
    y: number
    scale: number                                   // 1.0 at creation
    rotate: number                                  // degrees
  }
  // Frozen at stroke-end: the geometry the transform is applied to.
  points: Array<{ x: number; y: number; t: number }>
  createdAt: number
}
```

Design choices worth calling out:

- **Strokes live in a keyed map plus an order list.** Same pattern the research doc recommends for Limn nodes. Concurrent inserts are deterministic via Automerge's list CRDT.
- **Shape mutation is separated from shape geometry.** `points` is frozen after stroke end; all post-hoc editing goes through `color`, `width`, and `transform`. This lets multiple peers edit the same shape's appearance and position concurrently without fighting over the vertex list.
- **Rendering applies `transform` to `points` at draw time.** This makes drag/resize/rotate cheap in-doc (a handful of field writes per gesture) and lets the CRDT merge them field-by-field.
- **Eraser deletes strokes by ID.** Simpler, converges cleanly; undo restores the snapshot. A concurrent "color change + erase" deterministically resolves to *erased* (Automerge: a map-key delete wins over concurrent field writes). This is a demo-worthy conflict.
- **Selection is client-local.** Not in the doc. Ephemeral, one-per-peer. Optionally broadcast on the presence channel so collaborators see each other's selections.
- **Cursors are NOT in the Automerge doc.** They ride the presence channel. Keeps doc size bounded.
- **Undo/redo state is client-local.** Each peer keeps its own inverse-op stack. Op kinds now cover more than add/erase:
  - `{kind: 'add-stroke', strokeId}` — inverse: delete stroke
  - `{kind: 'erase-stroke', snapshot: Stroke}` — inverse: restore snapshot
  - `{kind: 'mutate-field', strokeId, field, before}` — inverse: set field back to `before`
  - A single user gesture (e.g. drag) coalesces into one `mutate-field` undo entry (the `before` is captured at gesture-start).

## Merge semantics (what the spike is designed to show)

These concurrent-edit scenarios will have explicit tests and CLI-scripted demos:

| Scenario | Automerge resolution | Why it's interesting |
| --- | --- | --- |
| Alice and Bob each draw a new stroke simultaneously | Both survive; z-order deterministic from list CRDT | Baseline: no conflict |
| Alice recolors stroke S red while Bob recolors S blue | LWW per field → both peers converge on the same color (deterministic from actor id + seq) | Field-level LWW |
| Alice drags stroke S while Bob resizes stroke S | No conflict on different fields — both mutations survive | Field-independence |
| Alice drags stroke S while Bob drags stroke S | LWW on `transform.x` and `transform.y` — last writer wins, visibly | Honest about a real loss; demonstrates "drag = one-coordinate LWW" |
| Alice recolors stroke S while Bob deletes S | Delete wins; the recolor is dropped (delete of map key dominates concurrent field writes) | A real conflict category to handle gracefully in UI |
| Alice appends a point to in-progress stroke S while Bob drags the frozen stroke T | Independent, no conflict | Sanity check |
| Alice erases strokes P, Q while offline; Bob draws new stroke R | All three changes survive on reconnect | Offline convergence |

The spike's value is partly that these can each be reproduced deterministically from the CLI driver and asserted in tests.

## Ports and adapters

Every interface below has (a) an in-memory test double and (b) at least one real adapter in `packages/web/src/adapters/`.

| Port | Purpose | Real adapter | Test double |
| --- | --- | --- | --- |
| `CrdtDocument` | CRUD + change subscription on the document | `AutomergeDocument` (in `core/`, bun-safe) | same impl — automerge-wasm runs in tests |
| `DocumentStorage` | persist/load raw Automerge bytes by doc id | `IndexedDBStorage` | `InMemoryStorage` |
| `NetworkTransport` | send/receive opaque binary frames, room-scoped | `EncryptedWebSocketTransport` | `InMemoryTransport` (two ends in one process) |
| `CryptoProvider` | generate/import key, encrypt/decrypt frames | `WebCryptoProvider` | `FakeCryptoProvider` (XOR or identity — fine for tests) |
| `Presence` | ephemeral encrypted channel for cursors | rides the same `NetworkTransport` with a different frame type | shared with above |
| `Clock` | `now()` | `() => Date.now()` | deterministic fake |
| `IdGenerator` | stroke + peer IDs | ULID | seeded deterministic for tests |

`NetworkTransport` is the interface; `EncryptedWebSocketTransport` is the adapter that wraps a plain WebSocket and applies `CryptoProvider.encrypt` on send and `CryptoProvider.decrypt` on receive. The wire format from research.md (`[12-byte IV][ciphertext+tag]`) lives in the adapter, not the port.

## Phasing

Six phases. Each ends with a green test run, a lint pass, a `just check`, and a commit.

### Phase 0 — Scaffolding (~1 day)

- Bun workspace with `packages/core`, `packages/web`, `packages/relay`.
- `justfile` with: `install`, `test`, `test-watch`, `lint`, `typecheck`, `check`, `serve`, `build`, `relay`, `relay-dev`.
- Vitest config mirroring Limn's workspace pattern.
- ESLint flat config.
- TypeScript project references: `core` produces `.d.ts` consumed by `web` and `relay`.
- Empty `ports/` interfaces and in-memory test doubles (no implementations yet).
- One "does it wire" test in each package asserting the workspace builds.

**Done when:** `just check` is green on an empty project.

### Phase 1 — Drawing on Automerge, local only (~2 days)

Red/green work, all in `core/` with in-memory adapters. No DOM yet.

- Implement `AutomergeDocument` (wraps `@automerge/automerge` directly — do NOT pull in `automerge-repo` yet; we want to own the sync boundary).
- Implement `Editor` with commands:
  - Drawing: `StartStroke`, `AppendPoint`, `EndStroke`, `EraseStroke`
  - Selection (client-local, no doc write): `SelectStroke`, `DeselectAll`
  - Shape mutation (doc writes to existing strokes): `SetStrokeColor`, `SetStrokeWidth`, `TranslateStroke`, `ResizeStroke`, `RotateStroke`
  - User: `SetUserName`, `SetUserColor`
  - History: `Undo`, `Redo`
- Per-user undo stack: record inverse ops at command-handling time. Undo pops and re-applies via `document.change`. Redo stack cleared on any non-undo command. Gestures (drag, resize) coalesce into a single undo entry captured at gesture-start.
- Shared hit-test utility: point-in-stroke (expand polyline by `width/2`). Used by select and erase.
- Test: 300+ LOC of red/green behavioral tests. Solo: draw → recolor → drag → resize → undo chain restores original. Two-peer merge: each scenario from the "Merge semantics" table above has at least one test asserting deterministic convergence.

Then in `web/`:

- React app with `<canvas>`. `DrawingCanvas.tsx` converts pointer events into `AppendPoint` at ~60Hz (requestAnimationFrame-gated).
- `StrokeRenderer` draws strokes from the current doc state. On every `Editor` change event, render.
- Toolbar: pen color, width, eraser toggle, **select toggle**, undo, redo.
- Selection interactions: click a stroke → selected; drag a selected stroke → translate; resize handles on the bounding box → scale; a side panel shows the selected stroke's color and width with live controls.
- Name dialog on first load; persisted `peerId` and `name` in `localStorage`.

**Done when:** a browser user can draw, erase, undo, redo, and refresh with no data loss (next phase adds IndexedDB; for now persistence is in-memory and will be lost on refresh — that's fine until Phase 2).

### Phase 2 — Local persistence (~0.5 day)

- Implement `IndexedDBStorage` adapter (one DB, one store keyed by doc id, stores Automerge `save()` binary blob; reloads via `load()`).
- On boot, `Editor` tries to restore the doc from storage before creating a new one.
- Debounce writes (e.g. flush 250ms after last change).

**Done when:** draw → refresh → strokes still there.

### Phase 3 — Encrypted sync (~2-3 days)

The juiciest part. Build the relay, the encrypted transport adapter, and the sync engine.

**Relay (`packages/relay`):**

- Bun WebSocket server, based on the research doc's Node/ws sketch but using `Bun.serve({ websocket: … })`.
- Room identified by URL path. Validation: `/^[A-Za-z0-9_-]{8,32}$/`.
- Room max 32 peers, per-message max 512 KB.
- Logs room id + connection counts, never frame contents.
- `just relay-dev` runs it on `:8787` with hot-reload.

**Client transport (`EncryptedWebSocketTransport`):**

- Implements `NetworkTransport` + `Presence`.
- On connect, opens `ws://…/<roomId>` (dev) or `wss://…/<roomId>` (prod).
- Two frame kinds on the wire, distinguished by first byte after the IV:
  - `0x01` → sync frame (carries Automerge `getChanges` payload)
  - `0x02` → presence frame (cursor, name, color — ephemeral, not persisted)
- Each frame: `[12B IV][1B kind][N bytes AES-GCM ciphertext incl. 16B tag]`.
- AES-GCM via WebCrypto, 256-bit key, 96-bit random IV per frame.

**Sync engine (`core/sync/sync-engine.ts`):**

- Roll our own minimal protocol rather than importing `automerge-repo`'s full machinery. Two messages:
  - `sync-request` → I have heads `H`, send me what you have that I don't.
  - `sync-payload` → here are changes `C` since heads `H`.
- On connect, both peers exchange `sync-request` → receive `sync-payload` → apply. On new local changes, broadcast a `sync-payload` containing just the new changes.
- This is simpler than Automerge's full sync state machine and sufficient for a small-room spike. Document the trade-off in the plan doc.

**Crypto helpers:**

- `generateDocumentKey()`, `importDocumentKey(bytes)`, `encrypt(key, iv, plaintext)`, `decrypt(key, iv, ciphertext)` — exactly the shapes in research.md.
- Base64url helpers for fragment encoding.

**URL parsing & bootstrap:**

- `packages/core/src/sync/url.ts`: parse and construct `#id=<12>&key=<43>`.
- `bootstrap.ts`: if fragment has `id` + `key` → start in "joining room" state and wire up transport. Else → solo doc, no network.

**Share button:**

- On click: generate id + key, construct URL, `navigator.clipboard.writeText(url)`, immediately begin relaying for that room.

**Done when:** two browsers on the same URL, one online one offline, eventually converge when the offline one reconnects. A `tcpdump` on the relay port shows no plaintext from any frame.

### Phase 3.5 — CLI driver (~1 day)

Build `packages/cli` — the headless client described in the testing strategy. This ships alongside Phase 3 because it's the fastest way to validate the real sync stack without a browser.

- `cli/main.ts` parses argv and reads commands from stdin line-by-line.
- `cli/session.ts` wires `Editor` + real `EncryptedWebSocketTransport` + file-backed storage.
- `cli/output.ts` emits NDJSON to stdout and respects a `--quiet` flag.
- `justfile` gets: `cli ARGS…` and `cli-demo` (launches two CLI clients piping scripted commands against a running relay).
- Tests: a shell-ish vitest that spawns two CLI processes, scripts them to converge, and asserts the NDJSON event streams.

**Done when:** `just cli-demo` shows two headless clients converging on a shared room with all events visible on stdout.

### Phase 4 — Collaboration UX (~1.5 days)

- `CursorLayer` renders remote cursors with name labels, throttled presence heartbeats at 20Hz (send) / render on receive.
- User color is deterministic from `peerId` hash, or chosen in settings.
- Per-stroke author attribution visible on hover (tooltip shows name).
- Eraser that deletes strokes it passes through (hit-test via point-to-polyline distance, 8px tolerance). Erase command bundles deletions per pointer motion so one undo restores all.
- `SyncStatus` indicator: connected / syncing / offline. Reads transport state.

**Done when:** a second browser joining via the URL sees existing strokes, live cursors with names, and edits from both peers flow in < 500ms.

### Phase 5 — Polish & full-fidelity (~1.5 days)

- Reconnect with exponential backoff (500ms → 30s, jittered). Visible "reconnecting" state.
- Rotate URL: generate new `id`+`key`, copy current doc state to a new room, emit a "migrated" signal on the old room telling rotated peers to switch, stop serving the old room.
- First-open loading state when joining — "Loading shared document…" until first `sync-payload` arrives.
- Session persistence across refresh for a joined room: store `peerId`, last-seen `id`+`key` keyed by room id, so re-opening the same URL reuses the same local peer identity.
- Playwright e2e test: script two browser contexts, draw in one, assert strokes appear in the other.
- Optional: Automerge doc compaction — periodic `save()` snapshot to bound storage.

**Done when:** the "Definitions of done" list below is fully satisfied.

## Testing strategy

Red/green discipline throughout. Three layers, each agent-drivable:

### Layer 1 — fast unit tests (in `core/`)

- Use in-memory adapters for every port. No DOM, no network, no real crypto.
- This is where 80% of logic coverage lives. Sub-second feedback.
- Adapter tests in `web/` spot-check `IndexedDBStorage` and `WebCryptoProvider` round-trips but don't re-test logic.

### Layer 2 — integration (still headless)

- Integration test in `core/` drives two `Editor` instances through a shared `InMemoryTransport` wrapped in a real `WebCryptoProvider` (Node's native WebCrypto). Proves the encrypt/decrypt/sync pipeline without a browser.
- Relay tests in `relay/` spin up the server on an ephemeral port, connect two fake clients, assert forwarding and rejection behavior (bad room ids, oversized frames, room cap).

### Layer 3 — agent-drivable end-to-end

Two interchangeable E2E pathways, chosen per test:

**A. `packages/cli` — headless client driver.**

A Bun CLI that instantiates the *real* client stack (Editor + `EncryptedWebSocketTransport` + file-backed or in-memory storage) and reads human-readable commands from argv or stdin. One command per line; output is NDJSON on stdout — one JSON event per line describing received strokes, cursors, sync-state transitions. Agents (and shell tests) can drive a full session without a browser.

Sketch of the CLI grammar:

```
# bun cli/main.ts --url 'ws://localhost:8787/#id=abc…&key=…' --name alice
join                                 # connect to the room
stroke-start pen #ff0000 3           # tool, color, width
stroke-point 120 240
stroke-point 124 246
stroke-end                           # emits {t:"stroke-created","id":"…"}
select <stroke-id>
recolor <stroke-id> #00ff00
resize <stroke-id> 1.5
translate <stroke-id> 40 20
rotate <stroke-id> 15
erase <stroke-id>
cursor 200 300
undo
redo
rotate-url                           # emits the new URL on stdout
wait-for-stroke-count 3              # blocks until remote strokes arrive
wait-for-field <stroke-id> color #00ff00   # blocks until convergence on a remote mutation
snapshot                             # dumps current doc state as JSON
quit
```

NDJSON on stdout:

```
{"t":"connected","peerId":"…","roomId":"…"}
{"t":"remote-stroke","id":"…","peerId":"…","color":"…","points":[…]}
{"t":"remote-cursor","peerId":"…","x":200,"y":300,"name":"bob"}
{"t":"sync-state","state":"syncing" | "idle" | "offline"}
```

The CLI is *the same Editor* the React app uses — only the adapter wiring differs. That's the hexagonal payoff.

**B. Playwright against the real web app.**

- A `just e2e` recipe that boots the relay + web dev server and runs Playwright tests.
- Usable by an interactive agent via Playwright MCP (Limn already uses this pattern — `.playwright-mcp/` in that repo) for exploratory / ad-hoc drawing verification.
- Usable by automated Playwright scripts for regression (e.g. the Phase 5 two-context convergence test).

### What each layer catches

| Concern | Unit | Integration | CLI E2E | Playwright E2E |
| --- | :-: | :-: | :-: | :-: |
| Core command logic | ✅ | ✅ | ✅ | ✅ |
| CRDT merge correctness | ✅ | ✅ | ✅ | ✅ |
| Real WebCrypto ciphertext | | ✅ | ✅ | ✅ |
| Real WebSocket transport | | | ✅ | ✅ |
| Relay content-blindness | | | ✅ | ✅ |
| Pointer events → commands | | | | ✅ |
| Rendering of strokes & cursors | | | | ✅ |

The CLI covers every non-UI concern without a browser, which means an agent can drive multi-peer collaborative scenarios deterministically. Playwright remains the only path that validates rendering and pointer input.

## Security invariants (to assert in tests)

1. Relay test captures every forwarded byte; asserts no frame contains an uncompressed occurrence of any known plaintext substring ("stroke", a user's chosen name, etc.).
2. Transport test with a tampered ciphertext byte asserts decryption fails silently (no throw to the UI, no log to the network).
3. URL parser rejects missing or short keys; importer refuses non-32-byte key material.

## Definitions of done

The spike is complete when:

- [ ] `just check` is green (tests + lint + typecheck + relay build).
- [ ] Two browser windows on the same share URL converge on draw/erase/undo in < 500ms on localhost.
- [ ] Offline edits on either side merge losslessly on reconnect.
- [ ] A third peer joining mid-session receives the full drawing within a couple of seconds.
- [ ] The relay only ever forwards ciphertext; a tcpdump of its port contains no plaintext stroke data.
- [ ] Rotate URL works: new URL collaborators can edit; the old URL no longer receives new edits.
- [ ] Refresh restores the exact local state (both solo and joined-room modes).
- [ ] Cursor presence renders with names at 20Hz without jank.
- [ ] Per-user undo is demonstrated in a test that has two peers, each undoing only their own strokes.
- [ ] Every IO boundary goes through a port with an in-memory double used by `core/` tests.
- [ ] A `just cli-demo` recipe drives two headless CLI clients through a scripted multi-peer session against the real relay, with NDJSON output agents can parse.
- [ ] The React UI is exercisable by Playwright MCP for exploratory agent-driven verification.
- [ ] The `docs/spec/` folder contains the plan and per-phase spec documents.

## Open questions / risks

- **Automerge-repo vs. hand-rolled sync engine.** Plan says hand-rolled for a minimal protocol. If it turns out Automerge's built-in `SyncState` / `generateSyncMessage` is easy to wrap (it likely is), switch during Phase 3. This is an encapsulated decision — the `NetworkTransport` port doesn't care.
- **Automerge payload growth on long drawing sessions.** Thousands of points per stroke could balloon change history. If observed, add periodic compaction in Phase 5 (re-save current state as a new initial doc and discard history — fine for a spike).
- **Erase semantics.** Deleting strokes means undoing an erase needs the full snapshot. Plan accounts for this via the per-user undo stack; but if we later want "erase regions that partial-overlap a stroke," the model has to switch to stroke-splitting, which is non-trivial. Out of scope for the spike.
- **Key in history / extension leakage.** Inherent to the capability model. Document it in the README, set `<meta name="referrer" content="no-referrer">`. Not a code risk but worth asserting the HTML carries the meta tag in a test.
- **Automerge + Bun.** Automerge publishes wasm; verify it loads under Bun at Phase 0. If there's trouble, fall back to Node for tests. This is a de-risking task for Phase 0.
- **Is Automerge still the right library given post-hoc shape mutation?** Yes. Automerge's LWW-per-field on map values and RGA list CRDT give exactly the semantics described in the "Merge semantics" table. Yjs and Loro offer the same shape of guarantees; there is no "better" library for this specific conflict surface. The sole reason to revisit the choice would be performance under very large documents, which is not this spike's concern.
- **"Concurrent mutate + delete loses the mutation" is a real UX edge.** If Alice is recoloring a shape while Bob deletes it, her recolor effectively vanishes. For a spike, converging to "deleted" is correct and surfacing that clearly in the UI (undo restores the shape with her color; no silent data loss from her perspective if she notices and undoes the delete) is enough. Ted should flag if a stronger guarantee is wanted — that pulls in territory like tombstone-retained shapes, which is out of scope here.

## Critical files to create or modify

Since the repo is greenfield, almost everything is new. The load-bearing files to nail:

- `justfile` — shape the developer loop, including `cli`, `cli-demo`, and `e2e`.
- `packages/core/src/document/schema.ts` — the data model.
- `packages/core/src/editor/editor.ts` — command dispatch and undo.
- `packages/core/src/ports/*.ts` — interfaces all tests and adapters agree on.
- `packages/core/src/sync/sync-engine.ts` — the CRDT sync protocol glue.
- `packages/web/src/adapters/encrypted-ws-transport.ts` — the AES-GCM wire format.
- `packages/relay/src/server.ts` — the content-blind relay.
- `packages/cli/src/main.ts` — the headless command-driven client (agent-testable).

## Verification plan

Every verification step below has an automatable path — either via the CLI (agent-drivable without a browser) or via Playwright (MCP for exploratory, scripted for regression).

1. `just check` — green across all packages.
2. `just relay-dev` in one terminal, then either flow:
   - **CLI flow (fast, no browser):** `just cli-demo` spawns two CLI clients, scripts a scenario, asserts NDJSON. An agent can extend this by spawning extra clients.
   - **Browser flow (visual fidelity):** `just serve`, then two windows on the same share URL. Playwright MCP can drive this for exploratory verification.
3. Two-peer convergence: draw in A, observe strokes in B. Automated via `just cli-demo` (headless) and `just e2e` (browser).
4. Offline merge: one peer stops sending, both draw locally, peer reconnects, docs converge. The CLI has a `disconnect` / `reconnect` command for this.
5. Third-peer late join receives full state within a couple of seconds. CLI can script N clients.
6. Content-blindness of the relay: run `sudo tcpdump -i lo0 -X -s0 'port 8787'` while `just cli-demo` runs a session with distinctive plaintext; grep tcpdump output for those substrings — expect zero hits. This check lives in the `relay/` test suite as an automated assertion (spawn tcpdump as a subprocess, or easier: inspect forwarded Buffers directly in a test relay).
7. Merge-semantics scenarios: for every row in the "Merge semantics" table, a CLI-driven test scripts the concurrent edits (by pausing one peer's transport, applying a mutation on the other, resuming, and asserting the converged state). This is the spike's headline evidence that CRDT merging actually works under the conflicts users will actually cause.
8. Rotate URL: CLI emits the new URL; a fresh CLI joins the new URL and converges; a CLI still joined to the old URL sees no new edits.
9. Session persistence: kill and relaunch a CLI client with the same storage dir, assert the doc state is restored.
10. Playwright regression (Phase 5): two browser contexts, scripted drawing + selection + recolor, assert cross-window convergence.
11. Playwright MCP spot-check: an agent opens the app, draws a few strokes, selects one and changes its color, shares the URL, opens it in another context, verifies visual convergence of strokes, colors, and cursors.

## Execution handoff

When this plan is approved, the first implementation session should:

1. Copy this plan to `docs/spec/plan.md` in the repo (verbatim).
2. Split the phase sections into individual files under `docs/spec/phase-{n}-{slug}.md`.
3. Commit the docs.
4. Begin Phase 0.

Subsequent sessions pick up phase-by-phase, each with its own red/green-first commit discipline. `just check` green is the gate to commit at every step.
