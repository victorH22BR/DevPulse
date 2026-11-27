# DevPulse

**Know when your APIs stop responding.**

DevPulse is lightweight, open-source API monitoring with uptime tracking, latency metrics and incident history. It runs locally, stores its data in SQLite and does not depend on paid services or external APIs.

## See DevPulse in action

<p align="center">
  <img src="artifacts/devpulse-walkthrough.gif" alt="DevPulse walkthrough: dashboard, monitors, adding a monitor, incidents and history" width="960">
</p>

The walkthrough uses clearly labeled sample data. See [Public demo](#public-demo) for the hosted preview setup, or [run DevPulse locally](#run-locally) to monitor your own endpoints.

## Features

- Responsive dashboard with current service states, aggregate uptime, latency and recent incidents.
- Create, edit, pause, check and delete HTTP monitors using GET or POST.
- Asynchronous checks with configurable interval and timeout.
- Persistent check history, incident start and recovery timestamps, and filtered CSV export.
- Configurable monitor cap and automatic check-history retention (100 monitors and 90 days by default).
- OpenAPI documentation at `/docs` and a health endpoint at `/api/health`.
- URL and DNS validation with a pinned public IP for each request, redirect following disabled, and response bodies discarded after a bounded read.
- SQLite persistence and Docker Compose startup.

## Health policy

DevPulse records every HTTP status as a response. A 2xx or 3xx response is `ONLINE`; a 4xx or 5xx response is `DEGRADED`; network, DNS validation, and timeout failures are `OFFLINE`. An incident opens on an `OFFLINE` check and resolves on the next response. HTTP errors do not create outage incidents because the endpoint responded. Uptime counts any received HTTP response as available, including 4xx and 5xx. The dashboard labels this aggregate as uptime across all recorded checks.

## Architecture

```text
backend/app/
  api/routes/       FastAPI transport and validation
  core/             Environment settings
  database/         SQLAlchemy engine and session dependency
  models/           Monitor, check and incident tables
  schemas/          Request and response contracts
  services/         Monitoring, URL safety and statistics
backend/migrations/ Alembic schema history
frontend/src/       React, TypeScript, routes and dashboard UI
```

The HTTP routes delegate persistence and check orchestration to services. The scheduler runs as an asyncio task within the API process, so a single application instance is intended for the MVP.

## Requirements

- Python 3.12+
- Node.js 22 and npm
- Docker Engine with Docker Compose (optional)

## Run locally

```bash
cp .env.example .env
python -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements-dev.txt
alembic -c backend/alembic.ini upgrade head
uvicorn app.main:app --app-dir backend --reload
```

In another terminal:

```bash
cd frontend
npm ci
npm run dev
```

Open <http://localhost:5173>. The Vite development server proxies `/api` to `http://127.0.0.1:8000`. API docs are at <http://localhost:8000/docs>.

## Run with Docker

```bash
docker compose up --build
```

Open <http://localhost:3000>. The API is available at <http://localhost:8000/docs>. Compose binds both ports to loopback and persists SQLite data in the `devpulse-data` volume. To stop the services, use `Ctrl+C`; to remove persisted data too, run `docker compose down -v`.

## Public demo

The GitHub Pages workflow publishes a static preview with clearly labeled sample data. It does not connect to or expose a live monitoring API. Before the first deployment, a repository administrator must open **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**, then rerun the failed workflow. Until that one-time setting is in place, `actions/configure-pages` returns `Get Pages site failed` because no Pages site exists yet. The demo build uses the repository name as its Pages path.

The API is deliberately not part of the public demo: this MVP has no authentication. Use the demo site to explore the interface; run the full API locally or in a trusted, access-controlled environment.

## API

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/health` | Liveness check |
| GET, POST | `/api/monitors` | List or create monitors |
| GET, PATCH, DELETE | `/api/monitors/{id}` | Read, update or remove a monitor |
| POST | `/api/monitors/{id}/check` | Run a check immediately |
| GET | `/api/monitors/{id}/checks` | List one monitor's checks |
| GET | `/api/dashboard` | Dashboard metrics and chart points |
| GET | `/api/incidents` | List incidents (`active_only=true` supported) |
| GET | `/api/history` | Filter checks by monitor, date range and limit |
| GET | `/api/exports/csv` | Export filtered check history |

Example monitor:

```bash
curl -X POST http://localhost:8000/api/monitors \
  -H 'Content-Type: application/json' \
  -d '{"name":"Example API","url":"https://example.com/health","method":"GET","interval_seconds":60,"timeout_seconds":10}'
```

Date filters accept ISO 8601 timestamps. Check history is newest first; CSV export defaults to the latest 10,000 matching rows and caps requests at 50,000 rows.

## Security and deployment limits

The monitor accepts only HTTP and HTTPS URLs, rejects credentials in URLs and blocks loopback, private, link-local, multicast, reserved and other non-global addresses. It resolves DNS for every check and connects to that validated IP directly, preserving the hostname for HTTP Host and TLS SNI. Redirects are not followed, request timeouts are bounded, and response content is not stored. These controls reduce SSRF and DNS-rebinding exposure. The API caps monitors at `MAX_MONITORS` (100 by default), and removes check history older than `CHECK_RETENTION_DAYS` (90 days by default) once a day.

This MVP has no user authentication or custom request headers/body. It is intended for local use or a trusted, access-controlled environment. Do not expose the API publicly without adding authentication, authorization, rate limits and an operational security review. A single process owns the in-process scheduler; multiple replicas would need a distributed scheduling/locking design to avoid duplicate checks.

## Tests and quality

```bash
pytest -q
ruff check backend
cd frontend && npm run lint && npm run build
```

Backend tests use mocked network calls and do not contact external services. The initial Alembic revision is in `backend/migrations/versions`.

## Roadmap

- Authentication and team workspaces.
- Configurable request headers and POST payloads with secret storage.
- Retention policies, alert integrations and multi-region probes.
- Distributed scheduler support and richer uptime windows.

## Contributing

Bug reports and pull requests are welcome. Run the backend and frontend checks above before submitting changes. Keep changes focused and include tests for behavioral changes.

## License

MIT. See [LICENSE](LICENSE).
