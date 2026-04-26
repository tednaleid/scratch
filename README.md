# Scratch

A research spike for local-first collaborative apps on CRDTs. Two browsers (or two CLI peers) at the same share URL draw on a shared vector canvas; edits merge through Automerge, the wire is end-to-end encrypted, and the relay is content-blind.

The goal isn't to ship a drawing app — it's to prove the moving parts of a local-first architecture (CRDT data model, content-blind relay, encrypted transport, URL-fragment capabilities, hexagonal ports/adapters) against a fresh domain where nothing is sunk cost.

For where the project is right now — what's solid, what's open — read **[`docs/spec/CURRENT_STATE.md`](./docs/spec/CURRENT_STATE.md)**. For the design and the why behind it, see **[`ARCHITECTURE.md`](./ARCHITECTURE.md)**. The original phased master plan is in [`docs/spec/plan.md`](./docs/spec/plan.md); the original research doc that motivated the whole thing is [`docs/spec/research.md`](./docs/spec/research.md).

## Quick start

Everything common goes through `just` — see the [justfile](./justfile) for the full list.

```sh
just install          # bun install workspace deps
just check            # tests + lint + typecheck (the commit gate)
just run-demo 2       # boot relay + 2 browser windows on separate ports (macOS)
just serve            # Vite dev server at http://localhost:5173
just relay-dev        # WebSocket relay with hot reload on :8787
just smoke-cli        # end-to-end: two CLI peers converge via a real relay
just cli-demo         # two-client CLI demo against a running relay
just cli --memory     # local-only CLI driver; pipe commands via stdin
just listen <URL>     # read-only observer that prints every change as NDJSON
just inspect FILE     # decode a saved .scratch file as NDJSON
just stop             # tear down anything we may have left running
```

If a freshly-installed binary (e.g. esbuild) gets SIGKILLed by macOS Gatekeeper — which happens because the repo lives in Dropbox — run `just unquarantine`, or `just fix-binaries` on Sequoia. Linux CI doesn't need either.

## Try the demo

`just run-demo 2` boots everything you need to see two peers converge:

1. Starts the relay on `:8787` if it isn't already running.
2. Spawns two Vite dev servers — one on `:5173`, one on `:5174`.
3. Generates a fresh AES-GCM key for this launch and opens both browser windows pre-joined to the same demo room (`#roomId=…&key=…` in the URL fragment). Start drawing immediately; strokes converge in both windows.

Each port is a separate **origin**, so each tab gets its own `peerId` (stored in `localStorage`) and its own IndexedDB. That's what makes them behave as two distinct peers instead of one — two tabs on the *same* port would share storage and act as a single peer to the relay.

The room ID is hardcoded in the script so successive launches re-land in the same room and reload prior drawings from each origin's IndexedDB (`room:${roomId}`) — drawings persist launch-to-launch. The encryption key, by contrast, is regenerated every launch and never written to disk; that's what keeps the secret out of source control. The catch: any browser tab still open from a previous launch is holding the previous launch's key, so today's tabs can't decrypt yesterday's frames. Close stale tabs and reopen if you want them to rejoin. Pass `--fresh` (`just run-demo 2 --fresh`) to also generate a new room ID — a clean slate with no IndexedDB history loaded, equivalent to clicking the **New** toolbar button.

```mermaid
flowchart LR
    subgraph browser["Same browser, two origins"]
        A["Window A<br/>localhost:5173<br/>peerId A · IndexedDB A"]
        B["Window B<br/>localhost:5174<br/>peerId B · IndexedDB B"]
    end
    A -- "AES-GCM ciphertext" --> R[("Relay :8787<br/>content-blind")]
    B -- "AES-GCM ciphertext" --> R
    R -. fanout .-> A
    R -. fanout .-> B
```

Pass a different number for more peers: `just run-demo 4` opens four windows on `:5173`–`:5176`. Ctrl-C in the terminal where you launched it tears every process down (the relay too, unless it was already running before — in that case the script reuses it and leaves it alone on exit).

## What's in the box

| Phase | Status | Notes |
|---|---|---|
| 0 — scaffolding | done | Bun workspace with `core`, `web`, `relay`, `cli` packages; ports + in-memory doubles; Automerge wasm loads under Bun |
| 1 — drawing on Automerge | done | Every mutation goes through `Editor`, which wraps Automerge; per-user undo stack; merge-semantics tests |
| 1.5 — change inspector | done | Bottom-drawer UI that labels every Automerge change and shows heads / ops / actors |
| 2 — local persistence | done | `IndexedDBStorage` in the browser; debounced save + beforeunload flush; refresh-survives |
| 2.5 — headless CLI driver | done | `just cli` reads commands on stdin, emits NDJSON on stdout; drives the same `Editor` the browser UI does |
| 3 — encrypted sync + relay | done | URL-fragment capability (`#roomId=…&key=…`), AES-GCM WebSocket transport, content-blind `node:http` + `ws` relay; `just smoke-cli` proves end-to-end convergence |
| 4 — collaboration UX | done | Throttled presence cursors with name tooltips, multi-erase coalesced to one undo, `SyncStatus` chip with partition-sim toggle |
| 5 — full-fidelity polish | in progress | Bloom-filter sync (`SyncState`) and transport auto-reconnect with jittered backoff have landed. URL rotation, Playwright regression, and presence-based peerState eviction are still open — see `CURRENT_STATE.md` for the backlog. |

## Repository shape

```
packages/
  core/      zero browser deps — Editor, Automerge wrapper, ports, tests
  web/       React + Vite UI with browser adapters
  relay/     node:http + ws server — content-blind pure fanout
  cli/       headless command-driven driver; same Editor, different adapters
docs/spec/   the plan, current state, original research
```

## Driving the app as an agent

The `packages/cli` driver lets agents (and scripts) script multi-step scenarios without a browser. One command per stdin line, NDJSON on stdout.

```sh
printf 'stroke-start #ff0000 3\nstroke-point 10 10\nstroke-point 40 40\nstroke-end\nsnapshot\nquit\n' \
  | just cli --memory

just cli --help
```

The CLI accepts a few flags worth knowing:

```sh
just cli --memory                 # in-memory storage (no IndexedDB)
just cli --verbose                # one {t:"change"} event per Automerge change
just cli --peer alice             # named peer (deterministic in logs)
just cli --join '<share-url>'     # join a room via the share URL
```

`--verbose` is the headless equivalent of the inspector drawer. `just listen <share-url>` spins up a verbose read-only observer for debugging "why aren't my two browsers syncing?".

## Development discipline

- `just check` must be green before any commit.
- Red/green TDD — every behavioural test starts failing.
- Core has zero browser dependencies; all IO goes through a port with an in-memory double used by core tests.
- Classes/types don't use the name "Limn"; domain types are prefixed `Scratch*`.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the why behind all of the above.
