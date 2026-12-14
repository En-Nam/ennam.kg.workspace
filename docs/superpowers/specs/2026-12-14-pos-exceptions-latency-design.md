# POS exceptions page latency — design (2026-12-14)

## Problem (measured on prod, owner.poslog, same data as local)
| Tab | local | prod |
|---|---|---|
| Voids (1 day) | 0.24 s | 1.3 s |
| Refunds (1 day) | 0.20 s | 2.0 s |
| Post-voids (1 day) | 0.32 s | 2.9 s |
| By employee | 0.39 s | 4.1 s |

DAAB itself answers each request in 40–50 ms. Causes:
1. `callTool` in `src/lib/connectors/mcp/client.ts` opens a new MCP session per call (initialize + initialized + call + close): ~4 HTTP round trips per data read; on prod each round trip crosses the public ALB to `bridge.daab.ennam.vn` (~100–150 ms).
2. `runExceptionReport` (`src/lib/intel/exceptions/report.ts`) reads in sequence: data-status → each kind → per-kind side reads → employee rollup (8 metric reads in waves). ~6–7 sequential waves for "By employee".
3. `/home/exceptions` has no `loading.tsx`: a click keeps the old page until the server is done (feels frozen).

## Goals
- Click on the page or a tab shows feedback at once (A).
- Prod "By employee" ≤ ~1.5 s, other tabs ≤ ~1 s (B + C).
- No change to who can read what (delegation, store scope, audit rows) and no change to the report's output.

## Non-goals
- Network path LAAM→DAAB inside the VPC (D: DevOps).
- Session reuse for chat / workflow MCP calls (only the intel metrics provider in this change).
- Caching report results.

## A — loading UI
Add `src/app/(app)/home/exceptions/loading.tsx`: a skeleton matching the page masthead + tab strip + table rows, using the page's existing styles, with an accessible status (role="status", i18n vi/en/zh). Next.js shows it immediately on navigation to the route and on search-param tab changes that re-render the segment. If tab links do not trigger the segment's loading state (same-route search-param navigation), make the tab strip show a pending state with `useTransition`/`useLinkStatus` (Next 16 API — read `node_modules/next/dist/docs` first).

## B — request-scoped MCP session for the intel DAAB provider
- New executor API next to `execute` in `src/lib/connectors`: `openToolSession(userId, slug, { via, loc? })` → `{ call(toolName, args), close() }`. It resolves the server config and the delegation ticket ONCE (same `withDelegation` / SSRF checks / timeouts / `onMeta` billing hook as `executeMcp`) and keeps one connected MCP `Client` for its calls.
- `DaabMetricsProvider` (one instance per request from `providerForProject`) uses one lazily opened session for all its `callTool`s. Session closed: after an idle timer (≈3 s without a call), on any transport/connect error (next call reconnects once), and before the ticket age reaches 240 s (TICKET_TTL 300 s).
- Never shared across provider instances (→ across requests / users / projects). Identity in the session = the provider's userId + via + loc + projectId, exactly what each call carries today.
- DAAB accepts a ticket for many calls until `exp` (jti is logged, not replay-checked) — verified in `ennam.kg.go/internal/delegation`.
- Billing/metering hook (`onOrgMcpResult`) must still fire per call.
- Tests: N calls on one provider → 1 connect; concurrent calls share the session; idle close; reconnect after a failed call; ticket minted once per session; different providers never share; meter hook per call.

## C — parallel reads in `runExceptionReport`
- `getDataStatus` in parallel with the first evidence reads (disabled-metric check applied after both resolve; an unavailable metric still yields `available:false`).
- Kinds read in parallel (`Promise.all` over `needed`), each kind's side reads (coverage/outcomes/cases/header) as today.
- Employee rollup: run its metric reads concurrently (bounded, e.g. 4) instead of waves, if `d.rollup` is sequential/waved.
- Audit rows, counts, ordering of `kinds` in the result and ROW_CAP semantics unchanged; existing report tests stay green; add a test proving the kinds are read concurrently.

## Verification
- Unit + integration suites, `tsc`, `npm run build`.
- Local: measure tab timings before/after and count bridge calls (`docker logs daab-bridge`): expect `initialize` once per page instead of per call.
- Prod after deploy (owner go): re-measure the table above.
