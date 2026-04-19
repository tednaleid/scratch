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

# Run Playwright e2e tests (boots relay + web server)
e2e:
    bun run --filter @scratch/web e2e
