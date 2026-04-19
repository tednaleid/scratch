# Scratch

A research spike for local-first collaborative apps built on CRDTs. The domain is intentionally simple: a browser-based collaborative drawing canvas with vector strokes, selection, undo/redo, and (eventually) URL-based real-time sharing with end-to-end encryption.

> The repo directory is still named `localfirsttest` for now; the project itself is Scratch (after "scratch pad", and because it's where we scratch out the research).

The original motivation and high-level plan live under [`docs/spec/`](./docs/spec/):
- `research.md` — the original architecture study this work is based on.
- `plan.md` — the full implementation plan, kept in sync with what's built.

For the architecture and the thinking behind it, see **[ARCHITECTURE.md](./ARCHITECTURE.md)**. That's the evergreen reference; this README is meant to stay short.

## Quick start

Everything goes through `just` recipes — see the [justfile](./justfile) for the full list.

```sh
just install          # bun install workspace deps
just check            # tests + lint + typecheck, the commit gate
just serve            # Vite dev server for the React app at http://localhost:5173
just cli --memory     # local-only CLI driver; pipe commands via stdin
```

If a freshly-installed binary (e.g. esbuild) gets SIGKILLed by macOS Gatekeeper — which happens because the repo lives in Dropbox — run `just unquarantine` to strip the quarantine bits from `node_modules`, then try again.

## What's in the box today

| Phase | Status | Notes |
|---|---|---|
| 0 — scaffolding | done | Bun workspace with `core`, `web`, `relay`, `cli` packages; ports + in-memory doubles; Automerge wasm loads under Bun |
| 1 — drawing on Automerge | done | Every mutation goes through `Editor`, which wraps Automerge; per-user undo stack; merge-semantics tests |
| 1.5 — change inspector | done | Bottom-drawer UI that labels every Automerge change and shows heads / ops / actors |
| 2 — local persistence | done | `IndexedDBStorage` in the browser; debounced save + beforeunload flush; refresh-survives |
| 2.5 — headless CLI driver | done | `just cli` reads commands on stdin, emits NDJSON on stdout; drives the same `Editor` the browser UI does |
| 3 — encrypted sync + relay | pending | URL-fragment capability, AES-GCM WebSocket transport, content-blind Bun relay |
| 4 — collaboration UX | pending | Remote cursors, presence heartbeats, author attribution |
| 5 — full-fidelity polish | pending | URL rotation, reconnect backoff, Playwright regression, session persistence |

## Repository shape

```
packages/
  core/      zero browser deps — Editor, Automerge wrapper, ports, tests
  web/       React + Vite UI with browser adapters
  relay/     Bun WebSocket server (placeholder for Phase 3)
  cli/       headless command-driven driver; same Editor, different adapters
docs/spec/   the plan and the original research document
```

## Driving the app as an agent

The `packages/cli` driver exists so that agents (and scripts) can drive real multi-step scenarios without a browser. It speaks one command per stdin line and emits NDJSON on stdout. Examples:

```sh
printf 'stroke-start #ff0000 3\nstroke-point 10 10\nstroke-point 40 40\nstroke-end\nsnapshot\nquit\n' \
  | just cli --memory

just cli --help
```

Adding a `--verbose` flag streams one `{t:"change"}` event per Automerge change as it happens — the headless equivalent of the change-inspector drawer.

## Development discipline

- `just check` must be green before any commit.
- Red/green — every behavioral test starts failing.
- Core has zero browser dependencies; all IO goes through a port with an in-memory double used by core tests.
- Classes/types don't use the name "Limn" even though this work may later inform it; domain types are prefixed `Scratch*`.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the why behind all of the above.
