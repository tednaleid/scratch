# Relay hosting options

Research notes for where to host `packages/relay` once we push Scratch to GitHub. The decision isn't made yet — this doc exists to have the trade-offs written down so we can pick deliberately.

## What the relay actually does

- `node:http` + `ws` WebSocket server, ~15 lines of forwarding logic.
- Stateless, content-blind: `rooms: Map<roomId, Set<WebSocket>>` is the only state; message contents are opaque AES-GCM ciphertext.
- No persistence, no history, no auth. Anyone with the room id can send; the URL fragment's key decides who can *decrypt*.
- Horizontally scalable if sticky-by-roomId: all peers in a given room must reach the same node. Restarting a node just drops peers to `offline`; they reconnect with jittered backoff and the room rebuilds from whoever arrives first.

That shape opens the door to a lot of hosts. The constraints that actually matter:

1. Native WebSocket support (no "long-polling fallback" nonsense).
2. Either a single node or a load balancer capable of hash-by-path routing (for sticky-by-roomId).
3. Either keeping a process up continuously, or a serverless model that can hold a live WebSocket connection.
4. Cheap (ideally free) at demo traffic levels.

## GitHub Pages — not viable for the relay

GitHub Pages is **purely static**. It serves files from a branch; there is no server-side code, no long-lived process, no WebSocket endpoint. That rules it out for hosting the relay.

It is, however, a perfectly good option for hosting the **web client** — the `packages/web` Vite bundle is pure static output. The client can then point at a relay hosted elsewhere (`SCRATCH_RELAY_URL`). If the final architecture is "Pages for the client + some other host for the relay," that's a clean split and keeps the free-tier story simple.

One wrinkle: `bun run --filter @scratch/web build` produces a dist under `packages/web/dist`. GitHub Pages wants a `gh-pages` branch or `/docs` folder. A Pages-deploy workflow that copies `packages/web/dist` after each merge to main is roughly five lines.

## Option 1 — Fly.io (current pragmatic default)

Shortest path from zero to "two strangers can share a URL and draw together."

| Criterion | Notes |
|---|---|
| WebSocket support | Native. |
| Sticky-by-roomId | Irrelevant at demo scale — run one machine in one region. |
| Cost | Free tier covers a 256MB shared-CPU VM. A real deployment is still pennies. |
| Setup | `fly launch` generates a `fly.toml`. Dockerfile is ~8 lines (Bun base image, copy, `bun install`, `bun run src/server.ts`). |
| Operational tax | Minimal. Fly restarts on crash; deploys are one command. |
| Downsides | Vendor lock-in to Fly's model; some anecdotal reliability issues reported in 2025. Mitigated by the fact that restarts are safe. |

**Fit with current code:** zero rewrite; `packages/relay` runs as-is under Bun or Node.

## Option 2 — Cloudflare Workers + Durable Objects (architecturally best)

Globally distributed, generous free tier, and **"one Durable Object per room"** maps exactly onto our sticky-by-roomId design.

| Criterion | Notes |
|---|---|
| WebSocket support | Yes, via Durable Object `fetch` with `webSocket: true`. Different API surface from `ws` though. |
| Sticky-by-roomId | Built-in. Each room is its own DO identified by `idFromName(roomId)`; Cloudflare routes all requests for that DO to the same instance. |
| Cost | Free tier includes 1M DO requests + 400k GB-s per day — well in excess of demo needs. |
| Setup | `wrangler init`, write the DO, `wrangler deploy`. Config is short but the DO class needs to be written. |
| Operational tax | Low once deployed. Cloudflare handles rollouts, regions, restarts. |
| Downsides | **Requires a real rewrite** of `packages/relay/src/server.ts` — DO's WebSocket API uses `acceptWebSocket(ws)` on the DO itself, not the `ws` library's event model. Not difficult but not trivial. Keeps us tied to Cloudflare-specific APIs. |

**Fit with current code:** meaningful rewrite — the forwarding logic stays simple (a Set of accepted sockets per DO) but the server.ts file is net-new. Tests that spin up a real relay (`packages/relay/src/integration.test.ts`, `partition.test.ts`) would either need Miniflare or keep the existing `node:http` + `ws` server as the test harness while the deployed relay runs on DO.

If we go this route, worth doing it well — the "one DO per room" story is genuinely nice and matches the research doc's aspiration of content-blind edge routing.

## Option 3 — Railway / Render (simple deploys, tightening free tiers)

Same shape as Fly — git-push-to-deploy, long-running Bun/Node process, native WebSockets.

| Criterion | Notes |
|---|---|
| Railway | $5/month starter; free tier has been repeatedly restricted (as of late 2025 it's essentially a trial). |
| Render | Free tier for web services spins down after idle; relay comes back up on the next connection but with a cold-start delay that's unfriendly for "paste URL, expect it to work." |

**Fit with current code:** same as Fly — zero rewrite. Both are fine; neither is better than Fly at this scale.

## Option 4 — Hetzner / DigitalOcean / Linode VPS + systemd

Cheapest steady state at $4–5/month; full control.

| Criterion | Notes |
|---|---|
| WebSocket support | Whatever reverse-proxy you stand up. Caddy or nginx in front of Bun on `127.0.0.1:8787`. |
| Sticky-by-roomId | A single node avoids the question. |
| Cost | $4–5/month. No free tier, but predictable. |
| Setup | A `systemd` unit file, a Caddyfile, a `cloud-init` script or Ansible playbook. |
| Operational tax | You operate it: OS patches, TLS renewal (Caddy automates), reboot-on-crash (systemd automates). Not much, but not zero. |
| Downsides | The "contributor clones the repo and runs the relay locally" story is the same as the other options; the "hosted demo" story requires standing up infrastructure. |

**Fit with current code:** zero rewrite; runs as-is. Nice if you want to own the stack and avoid PaaS churn.

## Option 5 — BYO relay (ship source only)

The minimal-effort GitHub-push option. We ship the code, the README shows how to run `just relay` locally and how to deploy to Fly with a one-liner, and we don't operate anything. Users who want a shared demo stand up their own.

| Criterion | Notes |
|---|---|
| Setup | Zero. Just README docs and a `SCRATCH_RELAY_URL` example in `.env.example`. |
| Cost | Zero. |
| Contributor experience | `just relay-dev` + `just serve` already works locally. |
| "Two strangers on the internet" demo | Requires them to coordinate on a hosted relay. |

**Fit with current code:** trivial — literally just README updates. Trade-off is there's no URL a reader can paste into their browser and expect to work.

## Recommendation shape

My read — informed by "it's a research spike pushed to GitHub, not a product":

- **If we want a clickable demo:** Fly.io for the relay + GitHub Pages for the client is the minimum-effort, minimum-cost story. Total ongoing cost: free tier on both.
- **If we want to exercise the architecture end-to-end at scale:** Cloudflare Workers + Durable Objects is where to spend the effort. The DO-per-room pattern is exactly what the research doc gestures at; implementing it puts teeth in the spike. Budget a day or two for the rewrite.
- **If we're push-now-and-iterate:** Option 5 (BYO relay) gets the repo public today and leaves hosting as a follow-up decision.

The three options are additive — we can do #5 now and #1 (or #2) later without any code rewrite. Opting straight into #2 costs the most upfront but is the most interesting technical choice.

## Open questions before we pick

- Is "anyone can paste the URL and have it just work" a demo requirement, or is "clone the repo, run `just relay`, share a URL on localhost" acceptable?
- How much are we willing to invest in the relay rewrite if we pick Workers+DO — a day, a weekend, or "not worth it right now"?
- Do we want the hosted demo URL tied to a specific account (risk: bills, abuse) or kept deliberately unhosted (friction: users must self-serve)?
