# Lead Ops Pipeline

End-to-end lead operations pipeline for B2B teams: a web form feeds an n8n orchestration workflow, which upserts a Contact and a Deal in HubSpot CRM v3, records every pipeline event in PostgreSQL 16, and exposes the result on a lead operations dashboard.

## Кратко на русском

**Lead Ops Pipeline** — сквозной конвейер обработки лидов: форма на сайте → n8n → HubSpot CRM v3 → PostgreSQL 16 → дашборд лид-операций.

Заявка проходит проверку и нормализацию, получает ICP-скор от 0 до 100, сегмент (Enterprise / Mid-Market / SMB), приоритет (Hot / Warm / Nurture) и ответственного менеджера. Затем контакт и сделка создаются или обновляются в HubSpot, лид и события конвейера записываются в PostgreSQL, а метрики и лента лидов выводятся на дашборде.

Запуск:

- Полный стек: `cp .env.example .env && docker compose up -d`
- Без Docker: `npm install && npm start` — локальное JSON-хранилище и мок HubSpot, ничего дополнительно настраивать не нужно

## Architecture

```mermaid
flowchart LR
    subgraph Client["Browser"]
        Form["Lead capture form<br/>public/index.html"]
        Dash["Lead Ops Dashboard<br/>/dashboard"]
    end

    subgraph App["Node.js app · port 3000"]
        API["Intake API<br/>POST /api/webhook/lead-intake"]
        Logic["Validation · email dedupe<br/>ICP scoring · segmentation · routing"]
    end

    subgraph Data["Data layer"]
        PG[("PostgreSQL 16<br/>leads + pipeline_events")]
        Local[("Local JSON store<br/>.data/local-store.json")]
        Views["SQL analytics views"]
    end

    N8N["n8n workflow<br/>lead-intake-hubspot-pg"]
    HS["HubSpot CRM v3<br/>Contact + Deal upsert"]

    Form --> API
    API --> Logic
    Logic -->|"FORWARD_TO_N8N=true"| N8N
    N8N --> HS
    N8N --> PG
    Logic -->|"FORWARD_TO_N8N=false"| HS
    Logic --> PG
    Logic -.->|"DATABASE_URL empty"| Local
    PG --> API
    Local --> API
    API --> Dash
    PG --- Views
```

1. The visitor submits the form served from `public/`.
2. `POST /api/webhook/lead-intake` validates the payload and normalises the email.
3. The lead is scored (0–100), segmented (Enterprise / Mid-Market / SMB), prioritised (Hot / Warm / Nurture) and assigned a routing owner.
4. If `FORWARD_TO_N8N=true`, the scored lead is posted to the n8n webhook. The workflow upserts the HubSpot Contact and Deal and writes pipeline events. Otherwise the app calls HubSpot directly — in `mock` or `live` mode.
5. The lead and its audit events are saved to PostgreSQL when `DATABASE_URL` is set, or to a local JSON file otherwise.
6. The dashboard reads `/api/leads` and `/api/stats` from the app. SQL analytics views in `db/` are available for ad-hoc reporting in `psql` or a BI tool.

In zero-Docker mode the app handles the whole flow itself: leads are stored in the local JSON file and HubSpot calls are answered by the built-in mock.

## Key capabilities

| Capability | Behaviour |
| --- | --- |
| ICP scoring | Rules-based score from 0 to 100: company size (10–45 points), role seniority (8–25), monthly lead volume (5–20) and a business email domain (+10). |
| Segmentation | Enterprise for 201+ employees, Mid-Market for 51–200, SMB for up to 50. Each segment gets a routing owner: AE Enterprise Team, AE Mid-Market Team or SDR Inbound Queue. |
| Prioritisation | Hot from 75 points, Warm from 50, Nurture below 50. |
| HubSpot CRM v3 | Upserts a Contact and an associated Deal through the CRM v3 API. A contact conflict (HTTP 409) is resolved by searching for the existing email and patching that record. Supports `mock` and `live` modes. |
| Idempotency | Leads are deduplicated by normalised email. A repeat submission from the same email updates the existing lead and its Deal instead of creating duplicates; concurrent requests for one email are serialised. |
| Audit trail | Pipeline events are stored per lead: `form_submitted`, `validated_scored`, `n8n_forwarded`, `hubspot_synced` (or `hubspot_sync_failed`) and `db_persisted`. |
| Analytics | `GET /api/stats` returns totals, Hot / Warm / Nurture counts, sync rate, average ICP score, a 14-day trend, segment and UTM breakdowns, and average pipeline latency. SQL views provide the same data for direct queries. |

## Run the project

### Option A — Full stack with Docker Compose

Requirements: Docker Desktop or Docker Engine with the Compose plugin.

```bash
cp .env.example .env
docker compose up -d
```

The default configuration stores leads in PostgreSQL and runs HubSpot in mock mode, so no CRM account is required. The n8n container starts as well, but the workflow has to be imported before the app can forward leads to it — see [docs/N8N_SETUP.md](docs/N8N_SETUP.md). To connect a real HubSpot test account, see [docs/HUBSPOT_SETUP.md](docs/HUBSPOT_SETUP.md).

| Service | Address |
| --- | --- |
| App, lead form and API | http://localhost:3000 |
| Lead Ops Dashboard | http://localhost:3000/dashboard |
| n8n editor | http://localhost:5678 |
| PostgreSQL 16 | `localhost:5432` (database `leadops`, user `leadops`) |

Useful commands:

```bash
docker compose ps          # service status
docker compose logs -f app # application logs
docker compose down        # stop the stack (add -v to drop volumes)
```

### Option B — Zero-Docker local mode

Requirements: Node.js 24 or newer.

```bash
npm install
npm start
```

Open http://localhost:3000. No database or n8n instance is needed: the app uses a built-in local JSON store and answers HubSpot calls in mock mode. The store is seeded with 18 demo leads, so the dashboard has data immediately. This is the fastest way to try the pipeline or review the code.

Run the automated end-to-end tests:

```bash
npm test
```

## Configuration

Settings are read from environment variables. `.env.example` contains the defaults used by the Docker Compose stack.

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP port of the app. Default: `3000`. |
| `DATABASE_URL` | PostgreSQL connection string. Empty means the local JSON store. Compose injects `postgres://leadops:...@postgres:5432/leadops`. |
| `LOCAL_DATA_FILE` | JSON store path when `DATABASE_URL` is empty. Default: `.data/local-store.json`. |
| `HUBSPOT_MODE` | `mock` returns simulated CRM responses; `live` calls the HubSpot CRM v3 API. `live` requires a token. |
| `HUBSPOT_ACCESS_TOKEN` | Private App token (`pat-...`). |
| `HUBSPOT_DEAL_PIPELINE` | HubSpot deal pipeline id. Default: `default`. |
| `HUBSPOT_DEAL_STAGE` | HubSpot deal stage id. Default: `appointmentscheduled`. |
| `FORWARD_TO_N8N` | Set to `true` to hand leads to the n8n workflow instead of calling HubSpot from the app. Default: `false`. |
| `N8N_WEBHOOK_URL` | n8n webhook address, e.g. `http://n8n:5678/webhook/lead-intake`. Used only when `FORWARD_TO_N8N=true`. |
| `POSTGRES_PASSWORD` | Password for the Compose PostgreSQL service. Default: `leadops_local`. |

## API

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Service status: storage mode, HubSpot mode, whether an n8n webhook is configured. |
| `GET` | `/api/leads` | Returns `{leads, total}` sorted newest first. Optional filters: `segment`, `priority`, `utm_source`, `search`. |
| `GET` | `/api/leads/:id/events` | Audit events for one lead, oldest first. |
| `GET` | `/api/stats` | Aggregated metrics for the dashboard: total leads, priority counts, sync rate, average ICP score, 14-day trend, segment and UTM breakdowns, average latency. |
| `POST` | `/api/webhook/lead-intake` | Accepts a lead from the form or an external source. Returns `200` with `{lead, events, latency_ms, storage}`; `400` on a validation error, `502` if CRM sync fails after the lead has been saved. |

Fields of the intake payload: `full_name`, `email` and `company` are required; `role`, `company_size` (`1-20`, `21-50`, `51-200`, `201-500`, `500+`), `monthly_leads`, `utm_source`, `utm_medium`, `utm_campaign` and `notes` are optional. The `website` field is a honeypot: if it is filled, the request is rejected.

Example:

```bash
curl -s -X POST http://localhost:3000/api/webhook/lead-intake \
  -H "Content-Type: application/json" \
  -d '{
    "full_name": "Jane Doe",
    "email": "jane.doe@example.com",
    "company": "Acme Industrial",
    "role": "VP of Sales",
    "company_size": "201-500",
    "monthly_leads": 600,
    "utm_source": "linkedin",
    "notes": "We need to automate lead routing"
  }'

curl -s http://localhost:3000/api/health
curl -s "http://localhost:3000/api/leads?priority=Hot"
curl -s http://localhost:3000/api/stats
```

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — components, data model and pipeline contract
- [HubSpot setup](docs/HUBSPOT_SETUP.md) — developer account, Private App scopes and live mode (in Russian)
- [n8n setup](docs/N8N_SETUP.md) — workflow import, credentials, activation and end-to-end test (in Russian)

## Project structure

```text
lead-ops-pipeline/
├── public/          lead form and dashboard
├── src/             Node.js server, intake pipeline, scoring, storage
├── db/              PostgreSQL schema, seed data and analytics views
├── n8n/workflows/   exported workflow: lead-intake-hubspot-pg.json
├── tests/           automated tests
└── docs/            architecture and setup guides
```
