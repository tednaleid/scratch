# localfirsttest — collaborative drawing spike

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

# Run the CLI driver — e.g. `just cli -- --name alice`
cli *ARGS:
    bun run --filter @scratch/cli start -- {{ARGS}}

# Run the two-client CLI demo against a running relay
cli-demo:
    bun run --filter @scratch/cli demo

# Run Playwright e2e tests (boots relay + web server)
e2e:
    bun run --filter @scratch/web e2e
