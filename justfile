# Scratch — collaborative drawing spike

# List available recipes
default:
    @just --list

# Install all dependencies
install:
    bun install

# Run all unit tests
test:
    bun run test

# Run tests in watch mode
test-watch:
    bun run test:watch

# Run a subset of tests, e.g. `just test-only integration` or `just test-only -t 'late peer'`
test-only *ARGS:
    bunx vitest run {{ARGS}}

# Same, with sync-engine tracing to stderr (SYNC_DEBUG=1)
test-sync *ARGS:
    SYNC_DEBUG=1 bunx vitest run {{ARGS}}

# Run tests with coverage
coverage:
    bunx vitest run --coverage

# Run ESLint on all packages
lint:
    bun run lint

# Type-check all packages (project references)
typecheck:
    bunx tsc -b

# Run tests + lint + typecheck
check: test lint typecheck

# Remove build artifacts and caches (keeps node_modules)
clean:
    find packages -type d \( -name dist -o -name .vite -o -name .vite-temp -o -name coverage \) -prune -exec rm -rf {} +
    find packages -name '*.tsbuildinfo' -delete
    rm -rf coverage

# Strip macOS quarantine bits from installed binaries (fixes SIGKILL on esbuild etc.)
unquarantine:
    xattr -cr node_modules

# Stronger fix when `just unquarantine` isn't enough on Sequoia: clear xattrs,
# explicitly drop `com.apple.provenance`, and ad-hoc re-sign native binaries
# so Gatekeeper stops rejecting them. Use when `just build` dies with
# "The service was stopped" during vite.config.ts transform.
fix-binaries:
    xattr -cr node_modules
    find node_modules -type f \( -name esbuild -perm +0111 -o -name '*.node' \) 2>/dev/null | while read f; do xattr -d com.apple.provenance "$f" 2>/dev/null || true; codesign --force --sign - "$f" 2>/dev/null || true; done
    @echo "re-signed esbuild + *.node; try \`just build\` again"

# Sanity-check that esbuild's native binary actually runs (Dropbox quarantine likes to SIGKILL it).
# Use this when `just build` dies with "The service was stopped".
esbuild-check:
    node_modules/.bin/esbuild --version

# Diagnose why a native binary is being SIGKILL'd by Gatekeeper.
# Reports xattr state, code-signing state, and architecture for the given path.
# Usage: just bin-doctor node_modules/@esbuild/darwin-arm64/bin/esbuild
bin-doctor BIN:
    @echo "==> path:    {{BIN}}"
    @echo "==> file:    $(file -b {{BIN}})"
    @echo "==> xattrs:  $(xattr -l {{BIN}} 2>/dev/null || echo '(none)')"
    @echo "==> signing:"
    @codesign -dv {{BIN}} 2>&1 | sed 's/^/    /'
    @echo "==> Gatekeeper:"
    @spctl --assess --verbose=4 {{BIN}} 2>&1 | sed 's/^/    /' || true
    @echo "==> launch:"
    @{{BIN}} --version 2>&1 | sed 's/^/    /'; echo "    exit=$?"

# Nuke node_modules + lockfile and reinstall from scratch
reinstall:
    rm -rf node_modules packages/*/node_modules bun.lock
    bun install
    just unquarantine

# Start the web dev server
serve:
    bun run --filter @scratch/web dev

# Build the web app (production)
build:
    bun run --filter @scratch/web build

# Run the relay server once
relay:
    bun run --filter @scratch/relay start

# Run the relay server with hot reload
relay-dev:
    bun run --filter @scratch/relay dev

# Run the CLI driver — e.g. `just cli --memory` or pipe commands via stdin
cli *ARGS:
    bun run packages/cli/src/main.ts {{ARGS}}

# Run the two-client CLI demo against a running relay
cli-demo:
    bun run --filter @scratch/cli demo

# End-to-end smoke test: boots an ephemeral relay, spawns two CLIs, has them
# join the same room, and asserts a stroke from one shows up at the other.
smoke-cli:
    bun run scripts/smoke-cli.ts

# Boot the relay (if not already running) and N browser windows on separate
# ports so each tab gets its own peerId + IndexedDB. Defaults to 2 instances.
# macOS-only (uses `open` to launch URLs). Ctrl-C tears everything down.
# Usage: just run-demo  |  just run-demo 2  |  just run-demo 4
run-demo N='2':
    bun run scripts/run-demo.ts {{N}}

# Tear down anything we might have left running: relay on :8787, vite dev
# servers on :5173-:5180, and the run-demo wrapper. SIGTERM first, then
# SIGKILL stragglers after a grace period. Safe to run any time.
stop:
    bun run scripts/stop.ts

# Read-only observer for a share URL — joins the room and prints every
# Automerge change to stdout as NDJSON. Useful for debugging "why aren't my
# two browsers syncing?" Ctrl-C to exit. Set SCRATCH_RELAY_URL if you're
# not pointing at the default ws://localhost:8787.
# Usage: just listen 'http://localhost:5173/#roomId=...&key=...'
listen URL:
    bun run packages/cli/src/main.ts --memory --verbose --peer observer --join '{{URL}}'

# Print diagnostic NDJSON for a saved .scratch file (heads, strokes, every
# decoded change). Reads the file locally — no relay or network. Pair with
# the toolbar Save button to capture two diverged peers and `diff` them.
# Usage: just inspect path/to/file.scratch
inspect FILE:
    bun run packages/cli/src/inspect.ts {{FILE}}

# Run Playwright e2e tests (boots relay + web server)
e2e:
    bun run --filter @scratch/web e2e
