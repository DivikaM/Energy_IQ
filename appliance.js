// ═══════════════════════════════════════════════════════════════
//  EnergyIQ — Appliance Tracker JS
// ═══════════════════════════════════════════════════════════════

// Colour palette for charts (cycles for >10 appliances)
const APPLIANCE_COLORS = [
    '#3b82f6','#f59e0b','#10b981','#ef4444','#8b5cf6',
    '#06b6d4','#f97316','#84cc16','#ec4899','#6366f1',
    '#14b8a6','#fbbf24','#a3e635','#fb7185','#a78bfa',
];

let applianceChart = null;   // doughnut / pie
let applianceTrendChart = null; // stacked bar trend

// ── Utility ───────────────────────────────────────────────────
function showAppMsg(msg, isErr = false) {
    const el = document.getElementById('applianceMsg');
    if (!el) return;
    el.textContent  = msg;
    el.className    = 'save-msg' + (isErr ? ' err' : '');
    if (!isErr) setTimeout(() => { el.textContent = ''; }, 3500);
}

function fmtUnits(u) { return u % 1 === 0 ? u.toString() : u.toFixed(2); }

// ── Load appliance list (master) ──────────────────────────────
async function loadAppliances() {
    const res  = await fetch('/get_appliances');
    const data = await res.json();
    return data;
}

// ── Render the daily-entry form ───────────────────────────────
async function renderApplianceEntryForm(dateVal) {
    const container = document.getElementById('applianceEntryRows');
    if (!container) return;

    container.innerHTML = '<div style="color:var(--muted);font-size:13px;padding:8px 0;">Loading…</div>';

    const [appliances, existing] = await Promise.all([
        fetch('/get_appliances').then(r => r.json()),
        fetch(`/get_appliance_usage?date=${dateVal}`).then(r => r.json()),
    ]);

    const existingMap = {};
    existing.forEach(e => { existingMap[e.appliance_id] = e; });

    if (!appliances.length) {
        container.innerHTML = '<em style="font-size:13px;color:var(--muted);">No appliances yet. Add one below.</em>';
        return;
    }

    container.innerHTML = appliances.map(a => {
        const ex    = existingMap[a.id] || {};
        const units = ex.units || '';
        const notes = ex.notes || '';
        return `
        <div class="app-entry-row" data-id="${a.id}">
            <span class="app-entry-icon">${a.icon}</span>
            <div class="app-entry-name">${a.name}</div>
            <input  class="app-units-input"
                    type="number" min="0" step="0.01"
                    placeholder="0.00 units"
                    value="${units}"
                    data-id="${a.id}"/>
            <input  class="app-notes-input"
                    type="text" placeholder="notes…"
                    value="${notes}"
                    data-id="${a.id}"/>
            ${!a.is_default ? `<button class="app-del-btn" onclick="deleteAppliance(${a.id})" title="Delete">✕</button>` : '<span style="width:24px"></span>'}
        </div>`;
    }).join('');
}

// ── Save all appliance entries for the selected date ──────────
async function saveApplianceEntries() {
    const dateVal = document.getElementById('applianceDatePicker')?.value;
    if (!dateVal) { showAppMsg('Select a date first.', true); return; }

    const rows    = document.querySelectorAll('.app-entry-row');
    const entries = [];

    rows.forEach(row => {
        const id    = parseInt(row.dataset.id);
        const uEl   = row.querySelector(`.app-units-input[data-id="${id}"]`);
        const nEl   = row.querySelector(`.app-notes-input[data-id="${id}"]`);
        const units = uEl ? parseFloat(uEl.value) || 0 : 0;
        const notes = nEl ? nEl.value : '';
        entries.push({ appliance_id: id, units, notes });
    });

    const res  = await fetch('/save_appliance_usage', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ date: dateVal, entries }),
    });
    const data = await res.json();
    if (data.status === 'saved') {
        showAppMsg(`✅ Saved ${data.count} appliance readings for ${dateVal}`);
        await refreshApplianceSummary();
    } else {
        showAppMsg(data.error || 'Save failed.', true);
    }
}

// ── Add custom appliance ──────────────────────────────────────
async function addCustomAppliance() {
    const nameEl = document.getElementById('newAppName');
    const iconEl = document.getElementById('newAppIcon');
    const name   = nameEl?.value.trim();
    const icon   = iconEl?.value.trim() || '🔌';

    if (!name) { showAppMsg('Enter appliance name.', true); return; }

    const res  = await fetch('/add_appliance', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ name, icon }),
    });
    const data = await res.json();
    if (data.id) {
        if (nameEl) nameEl.value = '';
        if (iconEl) iconEl.value = '';
        showAppMsg(`✅ "${data.name}" added!`);
        const dateVal = document.getElementById('applianceDatePicker')?.value;
        if (dateVal) await renderApplianceEntryForm(dateVal);
    } else {
        showAppMsg(data.error || 'Failed to add.', true);
    }
}

// ── Delete appliance ──────────────────────────────────────────
async function deleteAppliance(id) {
    if (!confirm('Delete this appliance and all its usage data?')) return;
    const res  = await fetch(`/delete_appliance/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.status === 'deleted') {
        showAppMsg('Appliance deleted.');
        const dateVal = document.getElementById('applianceDatePicker')?.value;
        if (dateVal) await renderApplianceEntryForm(dateVal);
        await refreshApplianceSummary();
    } else {
        showAppMsg(data.error || 'Delete failed.', true);
    }
}

// ── Refresh monthly summary table + charts ────────────────────
async function refreshApplianceSummary() {
    const [summary, trend] = await Promise.all([
        fetch('/get_appliance_monthly').then(r => r.json()),
        fetch('/get_appliance_trend').then(r => r.json()),
    ]);
    renderSummaryTable(summary);
    renderDoughnutChart(summary);
    renderTrendChart(trend);
    renderTopAppliance(summary);
}

// ── Summary table ─────────────────────────────────────────────
function renderSummaryTable(summary) {
    const tbody = document.getElementById('appSummaryTbody');
    if (!tbody) return;
    if (!summary.length) {
        tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--muted);padding:16px;">No appliance data this month.</td></tr>';
        return;
    }
    const maxUnits = summary[0].units || 1;
    tbody.innerHTML = summary.map((a, i) => {
        const barW = Math.round((a.units / maxUnits) * 100);
        const col  = APPLIANCE_COLORS[i % APPLIANCE_COLORS.length];
        return `
        <tr>
            <td>
                <span style="font-size:18px;margin-right:6px;">${a.icon}</span>
                <span style="font-weight:500;">${a.name}</span>
            </td>
            <td>
                <div style="display:flex;align-items:center;gap:8px;">
                    <div style="flex:1;background:var(--border);border-radius:4px;height:8px;min-width:60px;">
                        <div style="width:${barW}%;background:${col};height:8px;border-radius:4px;transition:width .4s;"></div>
                    </div>
                    <span style="font-size:13px;white-space:nowrap;">${fmtUnits(a.units)} u</span>
                </div>
            </td>
            <td style="text-align:right;">₹${a.cost.toFixed(2)}</td>
            <td style="text-align:right;">
                <span class="pct-badge" style="background:${col}22;color:${col};">${a.pct}%</span>
            </td>
        </tr>`;
    }).join('');
}

// ── Doughnut chart ────────────────────────────────────────────
function renderDoughnutChart(summary) {
    const canvas = document.getElementById('appDoughnutChart');
    if (!canvas) return;
    const active = summary.filter(a => a.units > 0);
    if (applianceChart) { applianceChart.destroy(); applianceChart = null; }
    if (!active.length) {
        canvas.parentElement.innerHTML =
            '<div style="text-align:center;padding:32px 0;color:var(--muted);font-size:13px;">No data yet this month.</div>';
        return;
    }
    applianceChart = new Chart(canvas, {
        type: 'doughnut',
        data: {
            labels:   active.map(a => `${a.icon} ${a.name}`),
            datasets: [{
                data:            active.map(a => a.units),
                backgroundColor: active.map((_, i) => APPLIANCE_COLORS[i % APPLIANCE_COLORS.length]),
                borderWidth:     2,
                borderColor:     '#fff',
                hoverOffset:     6,
            }],
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '62%',
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: { font: { size: 11 }, color: '#64748b', padding: 10, boxWidth: 12 },
                },
                tooltip: {
                    callbacks: {
                        label: ctx => ` ${fmtUnits(ctx.parsed)} units (${active[ctx.dataIndex].pct}%)`,
                    },
                },
            },
        },
    });
}

// ── 7-day stacked bar trend ───────────────────────────────────
function renderTrendChart(trend) {
    const canvas = document.getElementById('appTrendChart');
    if (!canvas) return;
    if (applianceTrendChart) { applianceTrendChart.destroy(); applianceTrendChart = null; }

    if (!trend.datasets || !trend.datasets.length) {
        canvas.parentElement.innerHTML =
            '<div style="text-align:center;padding:32px 0;color:var(--muted);font-size:13px;">Log appliance data to see trends.</div>';
        return;
    }

    const datasets = trend.datasets.map((ds, i) => ({
        label:           `${ds.icon} ${ds.name}`,
        data:            ds.data,
        backgroundColor: APPLIANCE_COLORS[i % APPLIANCE_COLORS.length],
        borderRadius:    3,
        stack:           'day',
    }));

    applianceTrendChart = new Chart(canvas, {
        type: 'bar',
        data: { labels: trend.labels, datasets },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: { font: { size: 11 }, color: '#64748b', padding: 8, boxWidth: 12 },
                },
            },
            scales: {
                x: { stacked: true, grid: { display: false }, ticks: { color: '#94a3b8', font: { size: 11 } } },
                y: { stacked: true, beginAtZero: true, grid: { color: 'rgba(0,0,0,0.04)' }, ticks: { color: '#94a3b8', font: { size: 11 } } },
            },
        },
    });
}

// ── Top consumer badge ────────────────────────────────────────
function renderTopAppliance(summary) {
    const el = document.getElementById('topApplianceBadge');
    if (!el) return;
    const top = summary.find(a => a.units > 0);
    if (!top) {
        el.innerHTML = '<span style="color:var(--muted);font-size:13px;">No data yet.</span>';
        return;
    }
    el.innerHTML = `
        <span style="font-size:2rem;">${top.icon}</span>
        <div>
            <div style="font-weight:700;font-size:15px;">${top.name}</div>
            <div style="font-size:12px;color:var(--muted);">${fmtUnits(top.units)} units · ₹${top.cost.toFixed(2)} · ${top.pct}% of total</div>
        </div>`;
}

// ── Init ──────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
    const picker = document.getElementById('applianceDatePicker');
    if (picker) {
        picker.addEventListener('change', () => renderApplianceEntryForm(picker.value));
        await renderApplianceEntryForm(picker.value);
    }
    await refreshApplianceSummary();
});