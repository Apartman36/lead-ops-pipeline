const simulateBtn = document.getElementById('simulate-btn');
const refreshBtn = document.getElementById('refresh-btn');
const dashMeta = document.getElementById('dash-meta');
const tbody = document.getElementById('leads-tbody');
const eventsDrawer = document.getElementById('events-drawer');
const eventsTitle = document.getElementById('events-title');
const eventsList = document.getElementById('events-list');
const closeEventsBtn = document.getElementById('close-events-btn');

const filterSearch = document.getElementById('filter-search');
const filterSegment = document.getElementById('filter-segment');
const filterPriority = document.getElementById('filter-priority');
const filterUtm = document.getElementById('filter-utm');

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function renderTrendSvg(daily) {
  const width = 620;
  const height = 190;
  const padLeft = 28;
  const padBottom = 28;
  const padTop = 16;
  const chartW = width - padLeft - 12;
  const chartH = height - padBottom - padTop;
  const maxVal = Math.max(1, ...daily.map((d) => d.count));
  const step = chartW / daily.length;
  const barW = Math.max(12, step - 10);

  const bars = daily
    .map((d, i) => {
      const h = Math.round((d.count / maxVal) * chartH);
      const x = Math.round(padLeft + i * step + (step - barW) / 2);
      const y = padTop + chartH - h;
      const label = d.date.slice(5);
      return `
        <g>
          <rect x="${x}" y="${y}" width="${barW}" height="${Math.max(2, h)}" rx="3" fill="${d.count ? '#1d4ed8' : '#e4e2dc'}"></rect>
          ${d.count ? `<text x="${x + barW / 2}" y="${y - 4}" text-anchor="middle" font-size="11" fill="#52525b">${d.count}</text>` : ''}
          ${i % 2 === 0 ? `<text x="${x + barW / 2}" y="${height - 8}" text-anchor="middle" font-size="10.5" fill="#71717a">${label}</text>` : ''}
        </g>`;
    })
    .join('');

  document.getElementById('trend-chart').innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" role="img" aria-label="14-day lead volume chart">
      <line x1="${padLeft}" y1="${padTop + chartH}" x2="${width - 8}" y2="${padTop + chartH}" stroke="#e4e2dc" stroke-width="1" />
      ${bars}
    </svg>`;
}

function renderBars(containerId, obj) {
  const entries = Object.entries(obj || {}).sort((a, b) => b[1] - a[1]);
  const maxVal = Math.max(1, ...entries.map(([, v]) => v));
  document.getElementById(containerId).innerHTML = entries
    .map(
      ([label, count]) => `
      <div class="bar-row">
        <span>${escapeHtml(label)}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${Math.round((count / maxVal) * 100)}%"></div></div>
        <span class="bar-count">${count}</span>
      </div>`
    )
    .join('');
}

async function loadStats() {
  const res = await fetch('/api/stats');
  const s = await res.json();
  document.getElementById('kpi-total').textContent = s.total_leads;
  document.getElementById('kpi-split').textContent = `${s.hot} Hot · ${s.warm} Warm · ${s.nurture} Nurture`;
  document.getElementById('kpi-hot').textContent = s.hot;
  document.getElementById('kpi-score').textContent = s.avg_icp_score;
  document.getElementById('kpi-sync').textContent = `${s.sync_rate}%`;
  document.getElementById('kpi-mode').textContent = `hubspot: ${s.hubspot_mode}`;
  document.getElementById('kpi-latency').textContent = `${s.avg_pipeline_latency} ms`;
  dashMeta.textContent = `storage: ${s.storage_mode} · hubspot: ${s.hubspot_mode}`;

  renderTrendSvg(s.daily_trend || []);
  renderBars('utm-bars', s.utm_attribution);
  renderBars('segment-bars', s.segments);
}

function priorityClass(priority) {
  if (priority === 'Hot') return 'tag-hot';
  if (priority === 'Warm') return 'tag-warm';
  return 'tag-nurture';
}

async function loadLeads() {
  const params = new URLSearchParams();
  if (filterSearch.value.trim()) params.set('search', filterSearch.value.trim());
  if (filterSegment.value) params.set('segment', filterSegment.value);
  if (filterPriority.value) params.set('priority', filterPriority.value);
  if (filterUtm.value) params.set('utm_source', filterUtm.value);

  const res = await fetch('/api/leads?' + params.toString());
  const { leads } = await res.json();

  if (!leads.length) {
    tbody.innerHTML = '<tr><td colspan="8" style="color:#71717a;text-align:center;padding:24px;">No leads match current filters.</td></tr>';
    return;
  }

  tbody.innerHTML = leads
    .map(
      (l) => `
      <tr data-lead-id="${escapeHtml(l.id)}" data-lead-label="${escapeHtml(l.full_name)} (${escapeHtml(l.company)})">
        <td>
          <strong>${escapeHtml(l.full_name)}</strong><br>
          <span class="mono" style="color:#71717a">${escapeHtml(l.email)}</span>
        </td>
        <td>
          ${escapeHtml(l.company)}<br>
          <span style="font-size:12px;color:#71717a">${escapeHtml(l.role || '—')} · ${escapeHtml(l.company_size)}</span>
        </td>
        <td class="num"><strong>${l.icp_score}</strong></td>
        <td><span class="status-tag ${priorityClass(l.priority)}">${escapeHtml(l.priority)}</span></td>
        <td>${escapeHtml(l.segment)}</td>
        <td class="mono">${escapeHtml(l.utm_source)}</td>
        <td class="mono">${escapeHtml(l.hubspot_contact_id || '—')}<br><span style="color:#71717a">${escapeHtml(l.hubspot_deal_id || '—')}</span></td>
        <td><span class="status-tag tag-synced">${escapeHtml(l.sync_status)}</span></td>
      </tr>`
    )
    .join('');
}

async function openAuditTrail(id, label) {
  eventsDrawer.classList.remove('hidden');
  eventsTitle.textContent = `Audit Trail — ${label}`;
  eventsList.innerHTML = '<div class="form-hint">Loading events...</div>';
  const res = await fetch(`/api/leads/${encodeURIComponent(id)}/events`);
  const { events } = await res.json();
  eventsList.innerHTML = events
    .map(
      (e) => `
      <div class="event-item">
        <span class="mono">${escapeHtml(e.event_type)}</span>
        <span>${escapeHtml(e.status)}</span>
        <span class="mono" style="color:#52525b;overflow-wrap:anywhere;">${escapeHtml(JSON.stringify(e.payload || {}))}</span>
        <span class="num" style="text-align:right">${e.duration_ms} ms</span>
      </div>`
    )
    .join('');
}

tbody.addEventListener('click', (event) => {
  const row = event.target.closest('tr[data-lead-id]');
  if (!row) return;
  openAuditTrail(row.dataset.leadId, row.dataset.leadLabel);
});

closeEventsBtn.addEventListener('click', () => {
  eventsDrawer.classList.add('hidden');
});

simulateBtn.addEventListener('click', async () => {
  simulateBtn.disabled = true;
  simulateBtn.textContent = 'Simulating...';
  const n = Math.floor(100 + Math.random() * 900);
  const sample = {
    full_name: `Alexey Volkov ${n}`,
    email: `alexey.volkov.${n}@quantops.io`,
    company: `QuantOps ${n}`,
    role: ['VP of Revenue Operations', 'Head of Growth', 'Marketing Ops Manager'][n % 3],
    company_size: ['500+', '201-500', '51-200'][n % 3],
    monthly_leads: [2600, 900, 350][n % 3],
    utm_source: ['linkedin', 'google', 'partner', 'webinar'][n % 4],
    utm_medium: 'paid_social',
    utm_campaign: 'live-demo-sim',
    notes: 'Simulated inbound lead from dashboard'
  };
  try {
    await fetch('/api/webhook/lead-intake', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sample)
    });
    await refreshAll();
  } finally {
    simulateBtn.disabled = false;
    simulateBtn.textContent = 'Simulate Incoming Lead';
  }
});

async function refreshAll() {
  await Promise.all([loadStats(), loadLeads()]);
}

refreshBtn.addEventListener('click', refreshAll);
for (const el of [filterSearch, filterSegment, filterPriority, filterUtm]) {
  el.addEventListener('input', loadLeads);
  el.addEventListener('change', loadLeads);
}

refreshAll();
