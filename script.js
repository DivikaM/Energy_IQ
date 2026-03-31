// ── Live clock ────────────────────────────────────────────────────────────────
setInterval(() => {
    const el = document.getElementById('clock');
    if (el) el.textContent = new Date().toLocaleString('en-IN', {
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
}, 1000);

// ── Utility ───────────────────────────────────────────────────────────────────
function showMsg(id, text, isError) {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    el.className = 'save-msg' + (isError ? ' err' : '');
}

// ── Daily entry ───────────────────────────────────────────────────────────────
function loadEntry(dateVal) {
    if (!dateVal) return;
    fetch(`/get_entry?date=${dateVal}`)
        .then(r => r.json())
        .then(d => {
            document.getElementById('amUnits').value    = d.am ?? '';
            document.getElementById('pmUnits').value    = d.pm ?? '';
            document.getElementById('entryNotes').value = d.am_notes || d.pm_notes || '';
            showMsg('saveMsg',
                (d.am || d.pm) ? `Loaded entry for ${dateVal}` : `No entry yet for ${dateVal}`,
                false
            );
        });
}

function saveEntry() {
    const dateVal = document.getElementById('entryDate').value;
    const am      = document.getElementById('amUnits').value;
    const pm      = document.getElementById('pmUnits').value;
    const notes   = document.getElementById('entryNotes').value;
    if (!dateVal)    { showMsg('saveMsg', 'Select a date.', true); return; }
    if (!am && !pm)  { showMsg('saveMsg', 'Enter at least one reading (AM or PM).', true); return; }
    const saves = [];
    if (am !== '') saves.push(postUsage(dateVal, 'AM', parseFloat(am), notes));
    if (pm !== '') saves.push(postUsage(dateVal, 'PM', parseFloat(pm), notes));
    Promise.all(saves)
        .then(() => { showMsg('saveMsg', 'Saved! Refreshing...', false); setTimeout(() => location.reload(), 1200); })
        .catch(() => showMsg('saveMsg', 'Error saving. Try again.', true));
}

function postUsage(dateVal, slot, units, notes) {
    return fetch('/save_usage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: dateVal, slot, units, notes })
    }).then(r => r.json());
}

function changeState(state) {
    fetch('/update_state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state })
    }).then(() => location.reload());
}

// ── Appliance log ─────────────────────────────────────────────────────────────
function calcPreview() {
    const sel      = document.getElementById('applSelect');
    const watts    = parseFloat(sel?.options[sel.selectedIndex]?.dataset.watts || 0);
    const hours    = parseFloat(document.getElementById('applHours').value || 0);
    const override = document.getElementById('applUnitsOverride').value;
    const preview  = document.getElementById('applPreview');
    if (!hours && override === '') { preview.style.display = 'none'; return; }
    const units = override !== '' ? parseFloat(override) : (watts * hours / 1000);
    preview.style.display = '';
    preview.textContent = `Estimated: ${units.toFixed(3)} units` +
        (override === '' ? ` (${watts}W × ${hours}h ÷ 1000)` : ' [manual override]');
}

function loadApplianceLogs(dateVal) {
    if (!dateVal) return;
    fetch(`/appliance_log/get?date=${dateVal}`)
        .then(r => r.json())
        .then(data => {
            const apid = document.getElementById('applSelect')?.value;
            if (apid && data[apid]) {
                document.getElementById('applHours').value         = data[apid].hours || '';
                document.getElementById('applUnitsOverride').value = '';
            } else {
                document.getElementById('applHours').value         = '';
                document.getElementById('applUnitsOverride').value = '';
            }
            calcPreview();
        });
}

function saveApplianceLog() {
    const dateVal  = document.getElementById('applDate').value;
    const applId   = document.getElementById('applSelect').value;
    const hours    = parseFloat(document.getElementById('applHours').value || 0);
    const override = document.getElementById('applUnitsOverride').value;
    if (!applId)                { showMsg('applMsg', 'Select an appliance.', true); return; }
    if (!hours && override === '') { showMsg('applMsg', 'Enter hours used or units directly.', true); return; }
    fetch('/appliance_log/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            appliance_id: applId, date: dateVal,
            hours_used: hours,
            units_override: override !== '' ? parseFloat(override) : null
        })
    })
        .then(r => r.json())
        .then(d => {
            showMsg('applMsg', `Saved! ${d.units_used} units logged.`, false);
            loadApplianceStats();
        })
        .catch(() => showMsg('applMsg', 'Error saving.', true));
}

// ── Appliance stats ───────────────────────────────────────────────────────────
let applBarChart = null;
let applPieChart = null;

const PIE_COLORS = [
    '#2563eb','#16a34a','#d97706','#dc2626','#7c3aed',
    '#0891b2','#db2777','#65a30d','#ea580c','#8b5cf6',
    '#0d9488','#b45309','#4f46e5','#be185d'
];

function loadApplianceStats() {
    const days = document.getElementById('statsDays')?.value || 30;
    fetch(`/appliance_stats?days=${days}`)
        .then(r => r.json())
        .then(stats => {
            renderTopCards(stats);
            renderApplChart(stats);
            renderApplPie(stats);
            renderApplTable(stats);
        });
}

function renderTopCards(stats) {
    const container = document.getElementById('applTopCards');
    const top3      = stats.filter(s => s.total_units > 0).slice(0, 3);
    if (!top3.length) {
        container.innerHTML = '<div class="alert alert-ok" style="margin-bottom:12px;">No appliance data yet. Log your appliances above.</div>';
        return;
    }
    const colors = ['c-red', 'c-amber', 'c-blue'];
    const labels = ['Highest usage', '2nd highest', '3rd highest'];
    container.innerHTML =
        '<div class="cards" style="margin-bottom:14px;">' +
        top3.map((s, i) => `
      <div class="card ${colors[i]}">
        <div class="card-label">${labels[i]}</div>
        <div class="card-value" style="font-size:17px;">
          ${s.icon} ${s.name.split('(')[0].trim().split(' ').slice(0, 2).join(' ')}
        </div>
        <div class="card-sub">${s.total_units} units · ₹${s.cost}</div>
      </div>`
        ).join('') +
        '</div>';
}

function renderApplChart(stats) {
    const active = stats.filter(s => s.total_units > 0);
    if (!active.length) return;
    const labels = active.map(s => s.icon + ' ' + s.name.split('(')[0].trim());
    if (applBarChart) { applBarChart.destroy(); applBarChart = null; }
    applBarChart = new Chart(document.getElementById('chartAppliances'), {
        type: 'bar',
        data: {
            labels,
            datasets: [
                { label: 'Units', data: active.map(s => s.total_units), backgroundColor: '#7c3aed', borderRadius: 4, yAxisID: 'y' },
                { label: 'Cost (₹)', data: active.map(s => s.cost), backgroundColor: '#d97706', borderRadius: 4, yAxisID: 'y2' }
            ]
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                x:  { grid: { color: 'rgba(0,0,0,0.04)' }, ticks: { color: '#94a3b8', font: { size: 10 }, maxRotation: 40 } },
                y:  { position: 'left',  grid: { color: 'rgba(0,0,0,0.04)' }, ticks: { color: '#7c3aed', font: { size: 11 } }, title: { display: true, text: 'Units', color: '#7c3aed', font: { size: 11 } } },
                y2: { position: 'right', grid: { drawOnChartArea: false },     ticks: { color: '#d97706', font: { size: 11 } }, title: { display: true, text: '₹ Cost', color: '#d97706', font: { size: 11 } } }
            }
        }
    });
}

function renderApplPie(stats) {
    const active = stats.filter(s => s.total_units > 0);
    if (!active.length) return;
    if (applPieChart) { applPieChart.destroy(); applPieChart = null; }
    applPieChart = new Chart(document.getElementById('chartApplPie'), {
        type: 'doughnut',
        data: {
            labels: active.map(s => s.icon + ' ' + s.name.split('(')[0].trim()),
            datasets: [{
                data: active.map(s => s.total_units),
                backgroundColor: PIE_COLORS.slice(0, active.length),
                borderWidth: 2, borderColor: '#fff'
            }]
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            cutout: '60%'
        }
    });
}

function renderApplTable(stats) {
    const active = stats.filter(s => s.total_units > 0);
    const el     = document.getElementById('applTable');
    if (!active.length) {
        el.innerHTML = '<div style="font-size:13px;color:var(--muted);">No data yet.</div>';
        return;
    }
    el.innerHTML =
        '<table class="breakdown-table">' +
        '<thead><tr><th>Appliance</th><th>Hrs</th><th>Units</th><th>₹</th><th>%</th></tr></thead>' +
        '<tbody>' +
        active.map(s => `
      <tr>
        <td style="white-space:nowrap;">${s.icon} ${s.name.split('(')[0].trim()}</td>
        <td>${s.total_hours}</td>
        <td>${s.total_units}</td>
        <td>${s.cost}</td>
        <td>
          <div style="display:flex;align-items:center;gap:4px;">
            <div style="width:${Math.max(4, s.pct)}px;height:8px;background:#7c3aed;border-radius:2px;"></div>
            ${s.pct}%
          </div>
        </td>
      </tr>`
        ).join('') +
        '</tbody></table>';
}

// ── Add custom appliance modal ─────────────────────────────────────────────────
function openAddAppliance() {
    document.getElementById('addApplModal').style.display = 'flex';
}
function closeAddAppliance() {
    document.getElementById('addApplModal').style.display = 'none';
}
function submitAddAppliance() {
    const name  = document.getElementById('newApplName').value.trim();
    const watts = parseFloat(document.getElementById('newApplWatts').value || 0);
    const cat   = document.getElementById('newApplCat').value;
    const icon  = document.getElementById('newApplIcon').value || '🔌';
    if (!name)  { showMsg('addApplMsg', 'Name is required.', true); return; }
    if (!watts) { showMsg('addApplMsg', 'Enter wattage.', true); return; }
    fetch('/appliances/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, watts, category: cat, icon })
    })
        .then(r => r.json())
        .then(d => {
            if (d.status === 'added') {
                showMsg('addApplMsg', 'Added! Refreshing...', false);
                setTimeout(() => location.reload(), 1000);
            } else {
                showMsg('addApplMsg', d.error || 'Error.', true);
            }
        });
}

// ── Main charts ───────────────────────────────────────────────────────────────
function movingAvg(data, w = 3) {
    return data.map((_, i) => {
        if (i < w - 1) return null;
        const s = data.slice(i - w + 1, i + 1);
        return Math.round(s.reduce((a, b) => a + b, 0) / w * 10) / 10;
    });
}

const TOPTS = {
    responsive: true, maintainAspectRatio: false,
    plugins: { legend: { display: false } },
    scales: {
        x: { grid: { color: 'rgba(0,0,0,0.04)' }, ticks: { color: '#94a3b8', font: { size: 11 } } },
        y: { grid: { color: 'rgba(0,0,0,0.04)' }, ticks: { color: '#94a3b8', font: { size: 11 } }, beginAtZero: true }
    }
};

function buildCharts() {
    new Chart(document.getElementById('chartWeekly'), {
        type: 'bar',
        data: {
            labels: WEEKLY_LABELS,
            datasets: [
                { label: 'Morning (AM)', data: WEEKLY_REPORT.map(r => r.am), backgroundColor: '#60a5fa', borderRadius: 4, stack: 'day' },
                { label: 'Night (PM)',   data: WEEKLY_REPORT.map(r => r.pm), backgroundColor: '#f59e0b', borderRadius: 4, stack: 'day' }
            ]
        },
        options: TOPTS
    });

    new Chart(document.getElementById('chartMonthly'), {
        type: 'line',
        data: {
            labels: MONTHLY_LABELS,
            datasets: [
                { label: 'Daily units', data: MONTHLY_DATA, borderColor: '#7c3aed', backgroundColor: 'rgba(124,58,237,0.08)', pointRadius: 3, tension: 0.3, fill: true },
                { label: '3-day avg',   data: movingAvg(MONTHLY_DATA), borderColor: '#d97706', borderDash: [4, 3], pointRadius: 0, tension: 0.4 }
            ]
        },
        options: TOPTS
    });

    new Chart(document.getElementById('chartForecast'), {
        type: 'bar',
        data: {
            labels: ML_LABELS,
            datasets: [{
                label: 'Forecast', data: ML_VALUES,
                backgroundColor: ['#d97706', '#f59e0b'], borderRadius: 6
            }]
        },
        options: {
            ...TOPTS,
            scales: {
                ...TOPTS.scales,
                x: { ...TOPTS.scales.x, ticks: { font: { size: 13 }, color: '#94a3b8' } }
            }
        }
    });
}

// ── Upload tabs ────────────────────────────────────────────────────────────────
function switchTab(tab) {
    document.getElementById('tab-upload').style.display = tab === 'upload' ? '' : 'none';
    document.getElementById('tab-camera').style.display = tab === 'camera' ? '' : 'none';
    document.querySelectorAll('.tab-btn').forEach((b, i) => {
        b.classList.toggle('active', (i === 0 && tab === 'upload') || (i === 1 && tab === 'camera'));
    });
    if (tab !== 'camera') stopCamera();
}

function handleDrop(e) {
    e.preventDefault();
    document.getElementById('dropZone').classList.remove('drag-over');
    if (e.dataTransfer.files[0]) previewFileObj(e.dataTransfer.files[0]);
}
function previewFile(input) {
    if (input.files[0]) previewFileObj(input.files[0]);
}
function previewFileObj(file) {
    document.getElementById('filePreview').style.display = '';
    document.getElementById('previewName').textContent = file.name;
    const img = document.getElementById('previewImg');
    if (file.type.startsWith('image/')) {
        const r = new FileReader();
        r.onload = e => { img.src = e.target.result; img.style.display = ''; };
        r.readAsDataURL(file);
    } else {
        img.style.display = 'none';
    }
    window._selectedFile = file;
}
function uploadBill() {
    const file = window._selectedFile || document.getElementById('billFile').files[0];
    if (!file) { showMsg('uploadMsg', 'Select a file first.', true); return; }
    const fd = new FormData();
    fd.append('bill', file);
    fd.append('bill_month', document.getElementById('billMonth').value);
    fd.append('notes', document.getElementById('billNotes').value);
    showMsg('uploadMsg', 'Uploading...', false);
    fetch('/upload_bill', { method: 'POST', body: fd })
        .then(r => r.json())
        .then(d => {
            if (d.status === 'uploaded') { showMsg('uploadMsg', 'Uploaded!', false); loadUploads(); window._selectedFile = null; }
            else showMsg('uploadMsg', d.error || 'Failed.', true);
        })
        .catch(() => showMsg('uploadMsg', 'Upload error.', true));
}

// ── Camera ─────────────────────────────────────────────────────────────────────
let cameraStream = null;

function startCamera() {
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        .then(stream => {
            cameraStream = stream;
            const video = document.getElementById('cameraFeed');
            video.srcObject = stream;
            video.style.display = '';
            document.getElementById('startCamBtn').style.display   = 'none';
            document.getElementById('snapBtn').style.display       = '';
            document.getElementById('stopCamBtn').style.display    = '';
            document.getElementById('snapPreview').style.display   = 'none';
            document.getElementById('uploadSnapBtn').style.display = 'none';
            document.getElementById('retakeBtn').style.display     = 'none';
            showMsg('cameraMsg', 'Camera ready. Point at bill and snap.', false);
        })
        .catch(err => showMsg('cameraMsg', 'Camera denied: ' + err.message, true));
}
function snapPhoto() {
    const video = document.getElementById('cameraFeed');
    const canvas = document.getElementById('snapCanvas');
    canvas.width  = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    const dataURL = canvas.toDataURL('image/jpeg', 0.9);
    const preview = document.getElementById('snapPreview');
    preview.src   = dataURL;
    preview.style.display = '';
    video.style.display   = 'none';
    document.getElementById('snapBtn').style.display       = 'none';
    document.getElementById('retakeBtn').style.display     = '';
    document.getElementById('uploadSnapBtn').style.display = '';
    window._snapDataURL = dataURL;
    showMsg('cameraMsg', 'Photo captured. Review and upload.', false);
}
function retakePhoto() {
    document.getElementById('cameraFeed').style.display    = '';
    document.getElementById('snapPreview').style.display   = 'none';
    document.getElementById('snapBtn').style.display       = '';
    document.getElementById('retakeBtn').style.display     = 'none';
    document.getElementById('uploadSnapBtn').style.display = 'none';
    window._snapDataURL = null;
    showMsg('cameraMsg', 'Camera ready.', false);
}
function stopCamera() {
    if (cameraStream) { cameraStream.getTracks().forEach(t => t.stop()); cameraStream = null; }
    ['cameraFeed','snapPreview'].forEach(id => document.getElementById(id).style.display = 'none');
    ['startCamBtn'].forEach(id => document.getElementById(id).style.display = '');
    ['snapBtn','stopCamBtn','retakeBtn','uploadSnapBtn'].forEach(id => document.getElementById(id).style.display = 'none');
}
function uploadSnap() {
    if (!window._snapDataURL) { showMsg('cameraMsg', 'No photo captured.', true); return; }
    const arr  = window._snapDataURL.split(',');
    const mime = arr[0].match(/:(.*?);/)[1];
    const bstr = atob(arr[1]);
    let n = bstr.length;
    const u8 = new Uint8Array(n);
    while (n--) u8[n] = bstr.charCodeAt(n);
    const fd = new FormData();
    fd.append('bill', new Blob([u8], { type: mime }), `scan_${Date.now()}.jpg`);
    fd.append('bill_month', '');
    fd.append('notes', 'Camera scan');
    showMsg('cameraMsg', 'Uploading...', false);
    fetch('/upload_bill', { method: 'POST', body: fd })
        .then(r => r.json())
        .then(d => {
            if (d.status === 'uploaded') { showMsg('cameraMsg', 'Scan uploaded!', false); stopCamera(); loadUploads(); }
            else showMsg('cameraMsg', d.error || 'Failed.', true);
        });
}

function loadUploads() {
    fetch('/get_uploads')
        .then(r => r.json())
        .then(data => {
            const el = document.getElementById('uploadsList');
            if (!data.length) {
                el.innerHTML = '<em style="font-size:13px;color:var(--muted);">No bills uploaded yet.</em>';
                return;
            }
            el.innerHTML = data.map(u => {
                const isImg = /\.(jpg|jpeg|png)$/i.test(u.filename);
                const thumb = isImg
                    ? `<img class="bill-thumb" src="${u.url}" alt="bill"/>`
                    : `<div class="bill-thumb" style="background:var(--red-light);display:flex;align-items:center;justify-content:center;font-size:18px;">📄</div>`;
                return `<div class="bill-item">
          ${thumb}
          <div class="bill-info">
            <div class="bill-name">${u.filename.replace(/^[^_]+_\d+_/, '')}</div>
            <div class="bill-meta">${u.uploaded_at}${u.bill_month ? ' · ' + u.bill_month : ''}${u.notes ? ' · ' + u.notes : ''}</div>
          </div>
          <a href="${u.url}" target="_blank" class="bill-link">View ↗</a>
        </div>`;
            }).join('');
        });
}

// ── Init ───────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
    buildCharts();
    loadUploads();
    loadApplianceStats();
    const today = document.getElementById('entryDate')?.value;
    if (today) loadEntry(today);
    const applDate = document.getElementById('applDate')?.value;
    if (applDate) loadApplianceLogs(applDate);
});