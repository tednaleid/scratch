# CLAUDE.md

Evergreen guidance for any Claude instance working in this repo. Current state — what's built, what's broken, what's next — lives in [`docs/spec/CURRENT_STATE.md`](./docs/spec/CURRENT_STATE.md). Read that first when picking up the work.

## What this is

**Scratch** is a research spike for local-first collaborative apps on CRDTs. The domain is a collaborative drawing canvas (vector strokes, selection, undo/redo, URL-based real-time sharing with end-to-end encryption).

The goal isn't to ship a drawing app — it's to prove the moving parts of the local-first architecture against a fresh domain where nothing is sunk cost. A drawing canvas is the vehicle because it exercises the conflict-rich behaviour a CRDT is designed for: two peers repainting the same stroke, dragging it in opposite directions, or racing a recolour against a deletion.

Primary references:

- [`docs/spec/CURRENT_STATE.md`](./docs/spec/CURRENT_STATE.md) — where the project is right now and what's next.
- [`README.md`](./README.md) — quick-start.
- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — evergreen design doc. Update it in place as decisions evolve; the decision log at the bottom is newest-first.
- [`docs/spec/plan.md`](./docs/spec/plan.md) — the original phased master plan.
- [`docs/spec/research.md`](./docs/spec/research.md) — the original CRDT-migration research that motivates the whole project.

Project-scoped feedback memories live at `~/.claude/projects/-Users-tednaleid-Library-CloudStorage-Dropbox-code-scratch-scratch/memory/MEMORY.md`.

## Ground rules

- **Everything common goes through `just`.** No ad-hoc bash for anything that could be a recipe. That includes maintenance tasks (`just clean`, `just reinstall`, `just unquarantine`) and likely-to-recur diagnostics (`just test-only <pattern>`, `just test-sync <pattern>` for SYNC_DEBUG=1). If a command is worth running twice, it's worth a recipe.
- **`just check` must be green before every commit.** That's tests + lint + typecheck.
- **Red/green TDD.** Behavioural tests start failing. This is especially important for the CRDT merge semantics and anything under `packages/core`.
- **Class and type names must not contain "Limn".** This is a separate project from Limn even if findings may eventually inform it. Domain types are `Scratch*` (schema: `ScratchDoc`). Referring to Limn as external context is fine.
- **Core has zero browser dependencies.** `packages/core` intentionally excludes DOM lib from its tsconfig. Every IO boundary is reached through a port (`CryptoProvider`, `NetworkTransport`, `DocumentStorage`, `Presence`, `Clock`, `IdGenerator`) with an in-memory test double used by core tests. Where a port impl needs to talk to a browser API directly, use a duck-typed shape (`SubtleLike` in `web-crypto-provider.ts`, `WebSocketLike` in `encrypted-transport.ts`) rather than referencing `CryptoKey` / `WebSocket` by name. Don't "fix" type errors by adding `"lib": ["DOM"]` to core — that's the wrong direction.
- **Agents are a first-class user of this repo.** The `packages/cli` driver exists so agents (and shell scripts) can drive the real `Editor` stack without a browser. New features should land with CLI support alongside any UI wiring — the grammar of commands mirrors Editor methods, output is NDJSON.
- **Never delete user work silently.** When sync code decides between merging and replacing doc state, err on the side of preserving local edits (that's why `replaceFromBytes` is gated on a "fresh" doc — defined as "no strokes drawn yet" — and why incremental deltas are preferred whenever both sides share history).
- **Commit only when asked.** Default to not committing until the user says "commit". When creating a commit, always use a HEREDOC for the message; never use `--no-verify`; never use command substitution in the message.

## Watch-outs and known quirks

Reading this before changing something saves a debugging cycle.

- **This repo lives under `~/Library/CloudStorage/Dropbox/…`.** macOS applies `com.apple.quarantine` to files Bun downloads through that path, and Gatekeeper SIGKILLs unsigned arm64 binaries (classic `exit 137` from esbuild). Run `just unquarantine` after any `bun install` that pulled new binaries. On Sequoia (Darwin 25.x) that's sometimes not enough — `com.apple.provenance` can re-appear and Gatekeeper keeps rejecting the binary when Vite spawns it as a child. Symptom is `just build` dying with "The service was stopped: write EPIPE" during `vite.config.ts` transform, even though the binary runs fine when invoked directly from the shell. Run `just fix-binaries` (ad-hoc `codesign --force --sign -` each esbuild + `.node`, and `xattr -d com.apple.provenance` specifically) and retry. Moving the repo out of Dropbox is the real fix; these recipes are Band-Aids.
- **Core's tsconfig is DOM-free on purpose.** If you touch `packages/core/src/sync/*`, keep using the duck-typed shapes (`SubtleLike`, `WebSocketLike`) rather than referencing `CryptoKey` or `WebSocket` by name. Browser-adapter packages (`web`, `cli`) are where those names resolve.
- **Automerge v2.x `view(doc, heads)` does not throw on unknown heads** — it returns a doc-like value. `Editor.knowsHeads` therefore checks the hash set explicitly rather than relying on `view` for validation. Don't regress to a `try { view }` pattern.
- **All peers start from `CANONICAL_EMPTY_BYTES`.** `Editor.create` doesn't call `Automerge.init` — it `Automerge.load`s a hardcoded byte string from `packages/core/src/document/canonical.ts`. This guarantees every peer's root-level `strokes` (and other) maps share an ObjID, which is what makes disjoint additions from independently-created peers merge losslessly. If you change the schema's empty shape (`emptyDoc` in `schema.ts`) or upgrade Automerge, the canonical bytes change too — `canonical.test.ts` asserts the byte length and will fail loudly to remind you. Pre-canonical-init docs in IndexedDB still have independent roots and can't be merged with new ones; that's a known migration gap (clear the storage to recover). `replaceFromBytes` remains a fast bootstrap for late joiners but is no longer load-bearing for correctness.
- **`bun add --filter @scratch/<pkg>` doesn't work.** To add a dep to a workspace package, edit that package's `package.json` and run `just install`. `bun run --filter` is similarly flaky — stdin doesn't always pipe to the child, which is why the `cli` recipe invokes the script directly (`bun run packages/cli/src/main.ts {{ARGS}}`) instead of going through `--filter`.
- **`Automerge.change` emits at `time: 0` if you don't pass one.** Every mutation in `Editor` goes through `this.changeOpts(message)` which supplies `{ message, time: this.clock.now() }`. Don't add a new `Automerge.change` call without the helper.
- **Vitest runs its workers under Node, not Bun.** Anything that relies on `Bun.serve`, `Bun.*` globals, or Bun-only APIs won't be testable under `just test`. The relay used to be `Bun.serve`-based and was rewritten on `node:http` + `ws` for this reason.
- **Don't bypass the justfile to debug.** If a command is interesting enough to run by hand, add it to the justfile. Ad-hoc `bunx vitest` / `SYNC_DEBUG=1 …` / `xattr -cr …` invocations are a smell.
