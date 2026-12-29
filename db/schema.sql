-- Lead Ops Pipeline — PostgreSQL 16 Schema & Analytical Views
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS leads (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email              TEXT UNIQUE NOT NULL,
    email_domain       TEXT,
    full_name          TEXT NOT NULL,
    company            TEXT NOT NULL,
    role               TEXT,
    company_size       TEXT NOT NULL DEFAULT '1-20'
                       CHECK (company_size IN ('1-20', '21-50', '51-200', '201-500', '500+')),
    monthly_leads      INTEGER NOT NULL DEFAULT 0 CHECK (monthly_leads >= 0),
    utm_source         TEXT NOT NULL DEFAULT 'direct',
    utm_medium         TEXT DEFAULT 'none',
    utm_campaign       TEXT DEFAULT 'organic',
    notes              TEXT DEFAULT '',
    icp_score          INTEGER NOT NULL DEFAULT 0 CHECK (icp_score BETWEEN 0 AND 100),
    segment            TEXT NOT NULL DEFAULT 'SMB'
                       CHECK (segment IN ('Enterprise', 'Mid-Market', 'SMB')),
    priority           TEXT NOT NULL DEFAULT 'Nurture'
                       CHECK (priority IN ('Hot', 'Warm', 'Nurture')),
    routing_owner      TEXT NOT NULL DEFAULT 'SDR Inbound Queue',
    hubspot_contact_id TEXT,
    hubspot_deal_id    TEXT,
    hubspot_mode       TEXT NOT NULL DEFAULT 'mock'
                       CHECK (hubspot_mode IN ('mock', 'live')),
    sync_status        TEXT NOT NULL DEFAULT 'pending'
                       CHECK (sync_status IN ('pending', 'synced', 'failed')),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pipeline_events (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    lead_id     UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    event_type  TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'success'
                CHECK (status IN ('success', 'warning', 'error')),
    payload     JSONB NOT NULL DEFAULT '{}'::jsonb,
    duration_ms INTEGER NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_leads_created_at ON leads (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leads_segment_priority ON leads (segment, priority);
CREATE INDEX IF NOT EXISTS idx_leads_utm_source ON leads (utm_source);
CREATE INDEX IF NOT EXISTS idx_pipeline_events_lead_id ON pipeline_events (lead_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pipeline_events_type ON pipeline_events (event_type, created_at DESC);

-- Analytical Views
CREATE OR REPLACE VIEW v_funnel_daily AS
SELECT
    DATE_TRUNC('day', created_at)::DATE AS day,
    COUNT(*)::INT AS total_leads,
    COUNT(*) FILTER (WHERE priority = 'Hot')::INT AS hot_leads,
    COUNT(*) FILTER (WHERE priority = 'Warm')::INT AS warm_leads,
    COUNT(*) FILTER (WHERE priority = 'Nurture')::INT AS nurture_leads,
    COUNT(*) FILTER (WHERE sync_status = 'synced')::INT AS synced_leads,
    ROUND(AVG(icp_score), 1) AS avg_icp_score
FROM leads
GROUP BY 1
ORDER BY 1 DESC;

CREATE OR REPLACE VIEW v_segment_breakdown AS
SELECT
    segment,
    COUNT(*)::INT AS lead_count,
    COUNT(*) FILTER (WHERE priority = 'Hot')::INT AS hot_count,
    ROUND(AVG(icp_score), 1) AS avg_score,
    ROUND(
        100.0 * COUNT(*) FILTER (WHERE sync_status = 'synced') / NULLIF(COUNT(*), 0),
        1
    ) AS sync_rate_pct
FROM leads
GROUP BY segment
ORDER BY lead_count DESC;

CREATE OR REPLACE VIEW v_utm_attribution AS
SELECT
    COALESCE(NULLIF(utm_source, ''), 'direct') AS utm_source,
    COALESCE(NULLIF(utm_medium, ''), 'none') AS utm_medium,
    COUNT(*)::INT AS lead_count,
    COUNT(*) FILTER (WHERE priority = 'Hot')::INT AS hot_count,
    ROUND(AVG(icp_score), 1) AS avg_score
FROM leads
GROUP BY 1, 2
ORDER BY lead_count DESC, avg_score DESC;

CREATE OR REPLACE VIEW v_sla_health AS
SELECT
    COUNT(*)::INT AS total_events,
    COUNT(*) FILTER (WHERE status = 'error')::INT AS error_events,
    ROUND(
        100.0 * COUNT(*) FILTER (WHERE status = 'success') / NULLIF(COUNT(*), 0),
        2
    ) AS success_rate_pct,
    ROUND(AVG(duration_ms) FILTER (WHERE event_type = 'db_persisted'), 1) AS avg_pipeline_latency_ms,
    PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY duration_ms)
        FILTER (WHERE event_type = 'db_persisted') AS p95_pipeline_latency_ms
FROM pipeline_events;
