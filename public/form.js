const form = document.getElementById('lead-form');
const submitBtn = document.getElementById('submit-btn');
const errorBox = document.getElementById('form-error');
const receiptEmpty = document.getElementById('receipt-empty');
const receiptBody = document.getElementById('receipt-body');
const receiptList = document.getElementById('receipt-list');
const runtimeMeta = document.getElementById('runtime-meta');

function applyQueryUtms() {
  const params = new URLSearchParams(window.location.search);
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign']) {
    const val = params.get(key);
    const el = document.getElementById(key);
    if (val && el) {
      el.value = val;
    }
  }
}

async function loadHealth() {
  try {
    const res = await fetch('/api/health');
    const data = await res.json();
    runtimeMeta.textContent = `storage: ${data.storage} · hubspot: ${data.hubspotMode} · n8n: ${data.n8nConfigured ? 'configured' : 'direct'}`;
  } catch {
    runtimeMeta.textContent = 'runtime: offline';
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function renderReceipt(result) {
  const { lead, latency_ms, storage, events } = result;
  const rows = [
    ['ICP Score', `${lead.icp_score} / 100`],
    ['Priority', lead.priority],
    ['Segment', lead.segment],
    ['Routing Owner', lead.routing_owner],
    ['HubSpot Contact', `<span class="mono">${escapeHtml(lead.hubspot_contact_id || '—')}</span>`],
    ['HubSpot Deal', `<span class="mono">${escapeHtml(lead.hubspot_deal_id || '—')}</span>`],
    ['Sync Status', `${lead.sync_status} (${lead.hubspot_mode})`],
    ['Storage', storage],
    ['Pipeline Latency', `${latency_ms} ms (${events.length} events)`]
  ];

  receiptList.innerHTML = rows
    .map(([k, v]) => `<li class="receipt-row"><span class="receipt-key">${k}</span><span class="receipt-val">${v}</span></li>`)
    .join('');

  receiptEmpty.classList.add('hidden');
  receiptBody.classList.remove('hidden');
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  errorBox.classList.add('hidden');
  submitBtn.disabled = true;
  submitBtn.textContent = 'Processing...';

  const payload = Object.fromEntries(new FormData(form).entries());
  payload.monthly_leads = Number(payload.monthly_leads || 0);

  try {
    const res = await fetch('/api/webhook/lead-intake', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Submission failed.');
    }
    renderReceipt(data);
  } catch (err) {
    errorBox.textContent = err.message;
    errorBox.classList.remove('hidden');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Run Pipeline';
  }
});

applyQueryUtms();
loadHealth();
