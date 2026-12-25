# Monitoring (Uptime Kuma + GlitchTip)

Runs on a separate small server, so alerts still go out when the main server is down.
Setup steps are in [docs/engineering/operations.md](../../docs/engineering/operations.md#monitoring).

What to add in Uptime Kuma (HTTP monitors, 60 s interval, alert after 2 failures):

| Monitor | URL | Expect |
|---|---|---|
| Liveness | `https://<site>/api/health` | 200 |
| Readiness (DB, pool, job backlog) | `https://<site>/api/health/ready` | 200 (503 = degraded) |
| Web app | `https://<site>/` | 200 |
| TLS certificate | same site | expiry warning 14 days |

GlitchTip receives server errors (5xx) from the API and browser errors from the web app
(via `POST /api/telemetry/client-error`). Both are scrubbed of mobile numbers and long
digit runs before they leave the API (`apps/api/src/modules/monitoring/error-reporter.ts`).
