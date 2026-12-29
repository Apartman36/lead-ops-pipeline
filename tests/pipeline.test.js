import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateLead, scoreLead } from '../src/scoring.js';
import { createApp } from '../src/server.js';

test('validateLead & scoreLead: enterprise corporate VP gets Hot / Enterprise / 95-100', () => {
  const lead = validateLead({
    full_name: 'Elena Smirnova',
    email: 'ELENA@ACME-OPS.IO',
    company: 'Acme Ops',
    role: 'VP of Operations',
    company_size: '500+',
    monthly_leads: 2500,
    utm_source: 'linkedin'
  });

  assert.equal(lead.email, 'elena@acme-ops.io');
  assert.equal(lead.email_domain, 'acme-ops.io');

  const scored = scoreLead(lead);
  assert.equal(scored.icp_score, 100);
  assert.equal(scored.segment, 'Enterprise');
  assert.equal(scored.priority, 'Hot');
  assert.equal(scored.routing_owner, 'AE Enterprise Team');
});

test('validateLead & scoreLead: free email SMB specialist gets Nurture / SMB', () => {
  const lead = validateLead({
    full_name: 'Nina Brooks',
    email: 'nina@gmail.com',
    company: 'Brooks Studio',
    role: 'Specialist',
    company_size: '1-20',
    monthly_leads: 20
  });

  const scored = scoreLead(lead);
  assert.equal(scored.icp_score, 23);
  assert.equal(scored.segment, 'SMB');
  assert.equal(scored.priority, 'Nurture');
  assert.equal(scored.routing_owner, 'SDR Inbound Queue');
});

test('validateLead rejects honeypot spam and invalid email', () => {
  assert.throws(
    () => validateLead({ full_name: 'Bot', email: 'bot@spam.io', company: 'Spam', website: 'http://spam.test' }),
    /защитное поле/
  );
  assert.throws(
    () => validateLead({ full_name: 'Test', email: 'not-an-email', company: 'Acme' }),
    /корректный email/
  );
});

test('end-to-end API: intake -> deduplication upsert -> leads -> events -> stats -> health', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lead-ops-test-'));
  const dataFile = join(dir, 'store.json');
  const app = createApp({
    storage: { databaseUrl: '', file: dataFile, seed: false },
    env: { HUBSPOT_MODE: 'mock', FORWARD_TO_N8N: 'false' }
  });

  await app.locals.ready;
  const server = app.listen(0);
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Health check
    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');
    assert.equal(health.storage, 'local');
    assert.equal(health.hubspotMode, 'mock');

    // 2. Submit new lead
    const payload = {
      full_name: 'Ivan Orlov',
      email: 'Ivan.Orlov@TidalData.io',
      company: 'Tidal Data',
      role: 'Director of RevOps',
      company_size: '51-200',
      monthly_leads: 1200,
      utm_source: 'linkedin',
      utm_medium: 'paid_social',
      utm_campaign: 'revops-q4'
    };
    const intake1 = await fetch(`${base}/api/webhook/lead-intake`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    assert.equal(intake1.status, 200);
    const body1 = await intake1.json();
    assert.equal(body1.lead.email, 'ivan.orlov@tidaldata.io');
    assert.equal(body1.lead.segment, 'Mid-Market');
    assert.equal(body1.lead.priority, 'Hot');
    assert.match(body1.lead.hubspot_contact_id, /^hs_c_/);
    assert.match(body1.lead.hubspot_deal_id, /^hs_d_/);
    assert.equal(body1.lead.sync_status, 'synced');

    // 3. Submit same email again -> must upsert without creating duplicate
    const intake2 = await fetch(`${base}/api/webhook/lead-intake`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, company_size: '500+', monthly_leads: 3000 })
    });
    assert.equal(intake2.status, 200);
    const body2 = await intake2.json();
    assert.equal(body2.lead.id, body1.lead.id);
    assert.equal(body2.lead.segment, 'Enterprise');

    // 4. List leads -> exactly 1 record
    const listRes = await fetch(`${base}/api/leads?segment=Enterprise`);
    const list = await listRes.json();
    assert.equal(list.total, 1);

    // 5. Events audit trail
    const eventsRes = await fetch(`${base}/api/leads/${body1.lead.id}/events`);
    assert.equal(eventsRes.status, 200);
    const { events } = await eventsRes.json();
    assert.ok(events.length >= 8);

    // 6. Stats endpoint
    const statsRes = await fetch(`${base}/api/stats`);
    const stats = await statsRes.json();
    assert.equal(stats.total_leads, 1);
    assert.equal(stats.hot, 1);
    assert.equal(stats.sync_rate, 100);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await app.locals.close();
    await rm(dir, { recursive: true, force: true });
  }
});
