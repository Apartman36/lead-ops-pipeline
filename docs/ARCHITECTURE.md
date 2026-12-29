# Architecture — Lead Ops Pipeline

> **Кратко на русском:** Сквозной конвейер обработки B2B-лидов: веб-форма → валидация и ICP-скоринг → оркестрация в n8n (или встроенный раннер) → HubSpot CRM v3 (Contact + Deal) → PostgreSQL 16 (таблицы `leads`, `pipeline_events` и 4 аналитических view) → дашборд лид-операций.

## 1. End-to-End Data Flow

```mermaid
sequenceDiagram
    participant User as Visitor / Form
    participant App as Node.js Intake API (:3000)
    participant N8N as n8n Workflow (:5678)
    participant HS as HubSpot CRM v3 API
    participant PG as PostgreSQL 16 (:5432)
    participant Dash as Ops Dashboard (/dashboard)

    User->>App: POST /api/webhook/lead-intake
    App->>App: Validate + Honeypot check + Normalize email
    App->>App: Compute ICP score, Segment, Priority, Owner
    alt FORWARD_TO_N8N=true
        App->>N8N: POST /webhook/lead-intake
        N8N->>HS: Upsert Contact + Create Deal
        N8N->>PG: Upsert leads + Insert pipeline_events
        N8N-->>App: 200 OK
    else Direct / Local Mode
        App->>HS: Upsert Contact (409 -> Search + PATCH) + Create/Update Deal
        App->>PG: Transactional Upsert leads + pipeline_events
    end
    App-->>User: 200 JSON (score, routing, HubSpot IDs, latency)
    Dash->>App: GET /api/stats + GET /api/leads
    App->>PG: Query leads & pipeline_events
    App-->>Dash: KPIs, 14-day trend, UTM & Segment charts
```

## 2. ICP Scoring & Routing Rubric

Every incoming lead receives a deterministic score from **0 to 100**:

| Factor | Rule | Points |
| --- | --- | ---: |
| Company size | `1-20`: 10 · `21-50`: 20 · `51-200`: 30 · `201-500`: 40 · `500+`: 45 | 10–45 |
| Role seniority | C-level / VP / Head / Director / Founder / Chief: 25 · Manager / Lead: 15 · Other: 8 | 8–25 |
| Monthly leads | `>= 2000`: 20 · `>= 500`: 15 · `>= 100`: 10 · `< 100`: 5 | 5–20 |
| Email domain | Corporate domain (not gmail/yahoo/outlook/mail.ru/yandex.ru/icloud) | +10 |

**Segmentation & Routing:**
- `201-500` or `500+` → **Enterprise** → `AE Enterprise Team`
- `51-200` → **Mid-Market** → `AE Mid-Market Team`
- `1-20` or `21-50` → **SMB** → `SDR Inbound Queue`

**Prioritization:**
- `icp_score >= 75` → **Hot**
- `50–74` → **Warm**
- `< 50` → **Nurture**

## 3. Deduplication & Idempotency

- Emails are trimmed and lowercased before persistence.
- `leads.email` has a `UNIQUE` constraint; repeat submissions update the existing lead via `ON CONFLICT (email) DO UPDATE` while preserving `id` and `created_at`.
- Concurrent requests for the same email are serialized in-process in `src/pipeline.js` to prevent race conditions against HubSpot and the database.
- In HubSpot `live` mode, an HTTP `409 Conflict` on `POST /crm/v3/objects/contacts` triggers a `POST /crm/v3/objects/contacts/search` lookup by email followed by `PATCH /crm/v3/objects/contacts/{id}`.

## 4. PostgreSQL Analytical Layer

`db/schema.sql` defines two operational tables (`leads`, `pipeline_events`) and four read-ready views:
- `v_funnel_daily`: daily lead volume, Hot/Warm/Nurture split, synced count, average ICP score.
- `v_segment_breakdown`: lead count, Hot count, average score, and HubSpot sync rate per segment.
- `v_utm_attribution`: lead count, Hot count, and average score grouped by `utm_source` and `utm_medium`.
- `v_sla_health`: total events, error events, success rate %, average and p95 end-to-end pipeline latency.

## 5. Graceful Local Fallback

When `DATABASE_URL` is omitted (or PostgreSQL is unreachable), `src/store.js` automatically falls back to an atomic local JSON store (`.data/local-store.json`) seeded with 18 realistic B2B leads. Combined with `HUBSPOT_MODE=mock`, the entire pipeline and dashboard can be demoed and tested with zero external dependencies.
