(function () {
  'use strict';

  const STORAGE_KEY = 'ff_admin_token';
  const state = {
    token: sessionStorage.getItem(STORAGE_KEY) || '',
    kpis: {},
    settings: {},
    pendingTournamentQrDataUrl: '',
    pendingUpiQrDataUrl: '',
    resetUpiQr: false,
    tournaments: [],
    registrations: [],
    payouts: [],
    payFilters: {
      status: 'All',
      tournamentId: 'All',
      search: ''
    }
  };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatInr(num) {
    return '₹' + Number(num || 0).toLocaleString('en-IN');
  }

  function formatDateTime(iso) {
    if (!iso) return 'TBA';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return 'TBA';
    return d.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });
  }

  function toLocalDatetimeInput(iso) {
    const d = iso ? new Date(iso) : new Date(Date.now() + 3600 * 1000);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function showToast(msg, type = 'info') {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.className = `toast show ${type}`;
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.remove('show'), 3600);
  }

  async function api(url, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    if (opts.body && typeof opts.body === 'object') {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(url, { ...opts, headers });
    if (res.status === 401 && url !== '/api/admin/login') {
      logoutLocal();
      throw new Error('Session expired. Please log in again.');
    }
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('text/csv')) {
      return res.text();
    }
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  function logoutLocal() {
    state.token = '';
    sessionStorage.removeItem(STORAGE_KEY);
    document.getElementById('loginSection').style.display = 'block';
    document.getElementById('dashboardSection').style.display = 'none';
    document.getElementById('logoutBtn').style.display = 'none';
  }

  async function loadDashboard() {
    const data = await api('/api/admin/dashboard');
    state.kpis = data.kpis;
    state.settings = data.settings;
    state.tournaments = data.tournaments;
    state.registrations = data.registrations;
    state.payouts = data.payouts;

    document.getElementById('loginSection').style.display = 'none';
    document.getElementById('dashboardSection').style.display = 'block';
    document.getElementById('logoutBtn').style.display = 'inline-flex';

    renderKpis();
    renderPaymentFilters();
    renderPayments();
    renderAdminTournaments();
    renderPayouts();
    renderSettingsForm();
  }

  function renderKpis() {
    const k = state.kpis;
    document.getElementById('pendingBadge').textContent = k.pendingVerifications || 0;
    document.getElementById('payoutBadge').textContent = k.pendingPayouts || 0;

    document.getElementById('kpiGrid').innerHTML = `
      <div class="kpi-card">
        <small>Verified UPI Revenue</small>
        <div class="kpi-num" style="color:var(--green);">${formatInr(k.verifiedRevenue)}</div>
      </div>
      <div class="kpi-card">
        <small>Pending Verification</small>
        <div class="kpi-num" style="color:var(--amber);">${k.pendingVerifications || 0} <span style="font-size:0.9rem; color:var(--text-secondary);">(${formatInr(k.pendingRevenue)})</span></div>
      </div>
      <div class="kpi-card">
        <small>Active Tournaments</small>
        <div class="kpi-num" style="color:var(--cyan);">${k.activeTournaments || 0}</div>
      </div>
      <div class="kpi-card">
        <small>Total Registrations</small>
        <div class="kpi-num">${k.totalRegistrations || 0}</div>
      </div>
      <div class="kpi-card">
        <small>Prizes Paid Out</small>
        <div class="kpi-num" style="color:var(--gold);">${formatInr(k.totalPaidOut)}</div>
      </div>
    `;
  }

  function renderPaymentFilters() {
    const sel = document.getElementById('payTournamentFilter');
    const prev = state.payFilters.tournamentId;
    sel.innerHTML = `<option value="All">All Tournaments</option>` +
      state.tournaments.map((t) => `<option value="${esc(t.id)}">${esc(t.id)} — ${esc(t.title)}</option>`).join('');
    sel.value = prev;
  }

  function renderPayments() {
    const tbody = document.getElementById('paymentsTableBody');
    const { status, tournamentId, search } = state.payFilters;
    const q = search.trim().toLowerCase();

    const list = state.registrations.filter((r) => {
      if (status !== 'All' && r.paymentStatus !== status) return false;
      if (tournamentId !== 'All' && r.tournamentId !== tournamentId) return false;
      if (q) {
        const hay = `${r.id} ${r.utrNumber} ${r.teamName} ${r.captainIgn} ${r.captainUid} ${r.whatsapp}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:var(--text-muted); padding:26px;">No matching payment submissions.</td></tr>';
      return;
    }

    const tMap = new Map(state.tournaments.map((t) => [t.id, t]));

    tbody.innerHTML = list.map((r) => {
      const t = tMap.get(r.tournamentId);
      const badgeCls = r.paymentStatus === 'Verified' || r.paymentStatus === 'Free'
        ? 'badge-open'
        : r.paymentStatus === 'Pending'
          ? 'badge-fast'
          : 'badge-live';
      const rosterStr = (r.players || []).map((p) => `${p.ign} (${p.uid})`).join(', ');

      return `
        <tr>
          <td>
            <div class="mono" style="font-weight:700; color:var(--cyan);">${esc(r.id)}</div>
            <div style="font-size:0.78rem; color:var(--gold);">Slot #${r.slotNumber}</div>
          </td>
          <td>
            <div style="font-weight:600;">${esc(t ? t.title : r.tournamentId)}</div>
            <small class="mono" style="color:var(--text-muted);">${esc(r.tournamentId)}</small>
          </td>
          <td>
            <div style="font-weight:700;">${esc(r.teamName)}</div>
            <div style="font-size:0.78rem; color:var(--text-secondary);">
              Capt: ${esc(r.captainIgn)} (<span class="mono">${esc(r.captainUid)}</span>) • WA: <span class="mono">${esc(r.whatsapp)}</span>
            </div>
            ${r.players && r.players.length > 1 ? `<div style="font-size:0.72rem; color:var(--text-muted); max-width:280px;">${esc(rosterStr)}</div>` : ''}
            ${r.payoutUpi ? `<div style="font-size:0.74rem; color:var(--cyan);">Prize UPI: <span class="mono">${esc(r.payoutUpi)}</span></div>` : ''}
          </td>
          <td>
            <div class="mono" style="font-weight:700; color:var(--gold);">${r.amount > 0 ? formatInr(r.amount) : 'FREE'} <span style="color:var(--text-secondary); font-weight:500;">(${esc(r.upiApp)})</span></div>
            ${r.utrNumber ? `<div class="mono" style="font-size:0.82rem;">UTR: ${esc(r.utrNumber)}</div>` : '<div style="font-size:0.78rem;color:var(--text-muted);">No UTR provided</div>'}
            ${r.screenshotUrl ? `<button class="btn btn-secondary btn-sm" style="margin-top:4px; padding:3px 8px; font-size:0.72rem;" data-preview="${esc(r.screenshotUrl)}">🖼️ View Proof</button>` : ''}
          </td>
          <td>
            <span class="badge ${badgeCls}">${esc(r.paymentStatus)}</span>
            ${r.rejectionReason ? `<div style="font-size:0.74rem; color:#fca5a5; margin-top:4px;">${esc(r.rejectionReason)}</div>` : ''}
          </td>
          <td>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              ${r.paymentStatus !== 'Verified' && r.paymentStatus !== 'Free'
                ? `<button class="btn btn-success btn-sm" data-verify="${esc(r.id)}">✓ Verify</button>`
                : ''}
              ${r.paymentStatus !== 'Rejected' && r.paymentStatus !== 'Free'
                ? `<button class="btn btn-danger btn-sm" data-reject="${esc(r.id)}">✕ Reject</button>`
                : ''}
              <button class="btn btn-secondary btn-sm" data-delreg="${esc(r.id)}">🗑</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('[data-verify]').forEach((btn) => {
      btn.onclick = () => verifyReg(btn.dataset.verify, 'Verified');
    });
    tbody.querySelectorAll('[data-reject]').forEach((btn) => {
      btn.onclick = () => openRejectModal(btn.dataset.reject);
    });
    tbody.querySelectorAll('[data-delreg]').forEach((btn) => {
      btn.onclick = () => deleteReg(btn.dataset.delreg);
    });
    tbody.querySelectorAll('[data-preview]').forEach((btn) => {
      btn.onclick = () => {
        openModal('Payment Screenshot Proof', `
          <div style="text-align:center;">
            <img src="${esc(btn.dataset.preview)}" alt="UPI Proof" style="max-width:100%; max-height:70vh; border-radius:10px; border:1px solid var(--border);" />
          </div>
        `);
      };
    });
  }

  async function verifyReg(regId, status, reason = '') {
    try {
      await api(`/api/admin/registrations/${encodeURIComponent(regId)}/verify`, {
        method: 'PUT',
        body: { status, reason }
      });
      showToast(`Registration ${regId} marked ${status}`, 'success');
      await loadDashboard();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function openRejectModal(regId) {
    openModal(`Reject Payment (${regId})`, `
      <form id="rejectForm" style="display:flex; flex-direction:column; gap:12px;">
        <div class="field">
          <label>Rejection Reason (shown to player so they can resubmit)</label>
          <input type="text" class="input" name="reason" id="rejectReasonInput" value="Payment proof could not be verified" required />
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          <button type="button" class="pill-btn quick-reason">UTR not found in bank statement</button>
          <button type="button" class="pill-btn quick-reason">Partial / incorrect fee paid</button>
          <button type="button" class="pill-btn quick-reason">Payment screenshot is unclear or mismatched</button>
        </div>
        <button type="submit" class="btn btn-danger">Confirm Reject</button>
      </form>
    `);
    document.querySelectorAll('.quick-reason').forEach((b) => {
      b.onclick = () => {
        document.getElementById('rejectReasonInput').value = b.textContent;
      };
    });
    document.getElementById('rejectForm').onsubmit = async (e) => {
      e.preventDefault();
      const reason = document.getElementById('rejectReasonInput').value.trim();
      closeModal();
      await verifyReg(regId, 'Rejected', reason);
    };
  }

  async function deleteReg(regId) {
    if (!confirm(`Delete registration ${regId}?`)) return;
    try {
      await api(`/api/admin/registrations/${encodeURIComponent(regId)}`, { method: 'DELETE' });
      showToast(`Deleted ${regId}`, 'success');
      await loadDashboard();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // Tab 2: Tournaments & Rooms
  function renderAdminTournaments() {
    const grid = document.getElementById('adminTournamentsGrid');
    if (!state.tournaments.length) {
      grid.innerHTML = '<div class="info-card">No tournaments yet. Click "+ Create Tournament" to launch one.</div>';
      return;
    }

    grid.innerHTML = state.tournaments.map((t) => `
      <article class="t-card">
        <div class="t-card-top">
          <div class="t-badges">
            <span class="badge badge-mode">${esc(t.mode)}</span>
            <span class="badge ${t.status === 'Open' ? 'badge-open' : t.status === 'Filling Fast' ? 'badge-fast' : t.status === 'Live' ? 'badge-live' : 'badge-done'}">${esc(t.status)}</span>
          </div>
          <span class="mono" style="font-size:0.75rem; color:var(--text-muted);">${esc(t.id)}</span>
        </div>

        <div>
          <h3 class="t-title">${esc(t.title)}</h3>
          <div class="t-meta" style="margin-top:4px;">
            <span>🗺️ ${esc(t.map)}</span>
            <span>🕒 ${esc(formatDateTime(t.startTime))}</span>
          </div>
        </div>

        <div class="t-prize-row">
          <div class="t-prize-cell"><small>Entry</small><strong style="color:var(--cyan);">${t.entryFee > 0 ? formatInr(t.entryFee) : 'FREE'}</strong></div>
          <div class="t-prize-cell"><small>Pool</small><strong style="color:var(--gold);">${formatInr(t.prizePool)}</strong></div>
          <div class="t-prize-cell"><small>Slots</small><strong>${t.verifiedSlots}✓ / ${t.pendingSlots}⏳ / ${t.maxSlots}</strong></div>
        </div>

        <div class="room-box ${t.roomReleased && t.roomId ? '' : 'locked'}">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <span style="font-size:0.8rem; font-weight:700; color:${t.roomReleased ? '#34d399' : 'var(--text-secondary)'};">
              ${t.roomReleased ? '🔓 Room Released to Verified Players' : '🔒 Room Hidden / Not Set'}
            </span>
            <button class="btn btn-cyan btn-sm" data-room="${esc(t.id)}">Set / Release Room</button>
          </div>
          ${t.roomId ? `<div class="mono" style="font-size:0.8rem; margin-top:6px;">ID: <strong>${esc(t.roomId)}</strong> | Pass: <strong>${esc(t.roomPassword)}</strong></div>` : ''}
        </div>

        <div style="display:flex; gap:8px; flex-wrap:wrap; padding-top:8px; border-top:1px solid var(--border);">
          <button class="btn btn-secondary btn-sm" data-edit="${esc(t.id)}">✏️ Edit</button>
          <button class="btn btn-gold btn-sm" data-results="${esc(t.id)}">🏆 Results</button>
          <button class="btn btn-secondary btn-sm" data-csv="${esc(t.id)}">📥 CSV</button>
          <button class="btn btn-danger btn-sm" data-delt="${esc(t.id)}">🗑</button>
        </div>
      </article>
    `).join('');

    grid.querySelectorAll('[data-room]').forEach((b) => (b.onclick = () => openRoomModal(b.dataset.room)));
    grid.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => openTournamentModal(b.dataset.edit)));
    grid.querySelectorAll('[data-results]').forEach((b) => (b.onclick = () => openResultsModal(b.dataset.results)));
    grid.querySelectorAll('[data-csv]').forEach((b) => (b.onclick = () => downloadCsv(b.dataset.csv)));
    grid.querySelectorAll('[data-delt]').forEach((b) => (b.onclick = () => deleteTournament(b.dataset.delt)));
  }

  function openRoomModal(tid) {
    const t = state.tournaments.find((item) => item.id === tid);
    if (!t) return;
    openModal(`Custom Room Credentials — ${t.id}`, `
      <form id="roomForm" style="display:flex; flex-direction:column; gap:14px;">
        <div class="form-grid">
          <div class="field">
            <label>Custom Room ID</label>
            <input type="text" class="input mono" name="roomId" value="${esc(t.roomId)}" placeholder="e.g. 84920144" required />
          </div>
          <div class="field">
            <label>Room Password</label>
            <input type="text" class="input mono" name="roomPassword" value="${esc(t.roomPassword)}" placeholder="e.g. BOOYAH99" required />
          </div>
        </div>
        <div class="field">
          <label>Tournament Status</label>
          <select class="select" name="status">
            ${['Open', 'Filling Fast', 'Live', 'Completed', 'Cancelled'].map((s) => `<option value="${s}" ${t.status === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
        </div>
        <label style="display:flex; align-items:center; gap:10px; cursor:pointer;">
          <input type="checkbox" name="roomReleased" ${t.roomReleased ? 'checked' : ''} style="width:18px; height:18px;" />
          <span><strong>Release Room ID &amp; Password</strong> to verified players in "My Pass"</span>
        </label>
        <button type="submit" class="btn btn-primary">Save Room Settings ✓</button>
      </form>
    `);

    document.getElementById('roomForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api(`/api/admin/tournaments/${encodeURIComponent(tid)}`, {
          method: 'PUT',
          body: {
            roomId: fd.get('roomId'),
            roomPassword: fd.get('roomPassword'),
            status: fd.get('status'),
            roomReleased: fd.get('roomReleased') === 'on'
          }
        });
        closeModal();
        showToast('Room credentials updated!', 'success');
        await loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  }

  function openTournamentModal(tid = null) {
    const t = tid ? state.tournaments.find((item) => item.id === tid) : null;
    const pb = t?.prizeBreakdown || { first: 1500, second: 700, third: 300, mvp: 200 };
    state.pendingTournamentQrDataUrl = '';
    const globalQrImage = state.settings.upiQrImageUrl || '/upi-payment-qr.jpg';
    const qrMode = t?.upiQrImageUrl ? 'custom' : 'default';

    openModal(t ? `Edit Tournament (${t.id})` : 'Create New Tournament', `
      <form id="tourneyForm" style="display:flex; flex-direction:column; gap:14px;">
        <div class="form-grid">
          <div class="field" style="grid-column:1/-1;">
            <label>Tournament Title *</label>
            <input type="text" class="input" name="title" value="${esc(t?.title || '')}" placeholder="e.g. Bermuda Night Rush Cup" required />
          </div>
          <div class="field">
            <label>Mode *</label>
            <select class="select" name="mode">
              ${['Squad', 'Clash Squad 4v4', 'Duo', 'Solo'].map((m) => `<option value="${m}" ${t?.mode === m ? 'selected' : ''}>${m}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label>Map *</label>
            <select class="select" name="map">
              ${['Bermuda', 'Purgatory', 'Kalahari', 'Alpine', 'NeXTerra'].map((m) => `<option value="${m}" ${t?.map === m ? 'selected' : ''}>${m}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label>Start Date &amp; Time *</label>
            <input type="datetime-local" class="input" name="startTime" value="${toLocalDatetimeInput(t?.startTime)}" required />
          </div>
          <div class="field">
            <label>Status</label>
            <select class="select" name="status">
              ${['Open', 'Filling Fast', 'Live', 'Completed', 'Cancelled'].map((s) => `<option value="${s}" ${(t?.status || 'Open') === s ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label>Entry Fee (₹ INR, 0 for Free)</label>
            <input type="number" min="0" class="input mono" name="entryFee" value="${t ? t.entryFee : 50}" required />
          </div>
          <div class="field" style="grid-column:1/-1;">
            <label>Payment QR for this Tournament</label>
            <select class="select" name="upiQrMode" id="tourneyQrMode">
              <option value="default" ${qrMode === 'default' ? 'selected' : ''}>Use site default QR</option>
              <option value="custom" ${qrMode === 'custom' ? 'selected' : ''}>Use a different QR for this tournament</option>
            </select>
            <div id="tourneyCustomQrFields" style="display:${qrMode === 'custom' ? 'flex' : 'none'}; flex-direction:column; gap:8px; margin-top:8px;">
              <label for="tourneyUpiId">UPI ID for this QR *</label>
              <input type="text" class="input mono" name="tourneyUpiId" id="tourneyUpiId" value="${esc(t?.upiId || state.settings.upiId || '')}" placeholder="name@bank" pattern="[a-zA-Z0-9._\\-]+@[a-zA-Z0-9.\\-]+" />
              <input type="file" class="input" id="tourneyQrUpload" accept="image/png,image/jpeg,image/webp" />
              <small style="color:var(--text-muted);">Enter the UPI ID printed on the QR, then upload PNG, JPG, or WEBP up to 2.5 MB.</small>
            </div>
            <div class="qr-frame" style="margin-top:10px; max-width:220px;">
              <img id="tourneyQrPreview" src="${esc(t?.upiQrImageUrl || globalQrImage)}" alt="Tournament payment QR preview" style="display:block;width:100%;height:auto;" />
            </div>
          </div>
          <div class="field">
            <label>Total Prize Pool (₹ INR)</label>
            <input type="number" min="0" class="input mono" name="prizePool" value="${t ? t.prizePool : 2700}" required />
          </div>
          <div class="field">
            <label>Per Kill Bonus (₹ INR)</label>
            <input type="number" min="0" class="input mono" name="perKillPrize" value="${t ? t.perKillPrize : 15}" />
          </div>
          <div class="field">
            <label>Max Slots</label>
            <input type="number" min="2" max="100" class="input mono" name="maxSlots" value="${t ? t.maxSlots : 12}" required />
          </div>
          <div class="field">
            <label>1st Place Prize (₹)</label>
            <input type="number" min="0" class="input mono" name="first" value="${pb.first}" />
          </div>
          <div class="field">
            <label>2nd Place Prize (₹)</label>
            <input type="number" min="0" class="input mono" name="second" value="${pb.second}" />
          </div>
          <div class="field">
            <label>3rd Place Prize (₹)</label>
            <input type="number" min="0" class="input mono" name="third" value="${pb.third}" />
          </div>
          <div class="field">
            <label>MVP Prize (₹)</label>
            <input type="number" min="0" class="input mono" name="mvp" value="${pb.mvp}" />
          </div>
          <div class="field" style="grid-column:1/-1;">
            <label>Banner Tag</label>
            <input type="text" class="input" name="bannerTag" value="${esc(t?.bannerTag || 'WEEKEND MAJOR')}" />
          </div>
          <div class="field" style="grid-column:1/-1;">
            <label>Rules (one rule per line)</label>
            <textarea class="textarea" name="rules" rows="3">${esc((t?.rules || ['Mobile players only. Emulators banned.', 'Join room 15 mins before match time.']).join('\n'))}</textarea>
          </div>
        </div>
        <button type="submit" class="btn btn-primary">${t ? 'Update Tournament' : 'Launch Tournament 🚀'}</button>
      </form>
    `);

    const qrModeSelect = document.getElementById('tourneyQrMode');
    const qrPreview = document.getElementById('tourneyQrPreview');
    const tournamentUpiId = document.getElementById('tourneyUpiId');
    const updateTournamentQrPreview = () => {
      const useCustom = qrModeSelect.value === 'custom';
      document.getElementById('tourneyCustomQrFields').style.display = useCustom ? 'flex' : 'none';
      tournamentUpiId.required = useCustom;
      qrPreview.src = useCustom
        ? (state.pendingTournamentQrDataUrl || t?.upiQrImageUrl || globalQrImage)
        : globalQrImage;
    };
    qrModeSelect.addEventListener('change', updateTournamentQrPreview);
    updateTournamentQrPreview();
    document.getElementById('tourneyQrUpload').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
        showToast('Choose a PNG, JPG, or WEBP image.', 'error');
        e.target.value = '';
        return;
      }
      if (file.size > 2.5 * 1024 * 1024) {
        showToast('QR image must be under 2.5 MB.', 'error');
        e.target.value = '';
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        state.pendingTournamentQrDataUrl = reader.result;
        qrModeSelect.value = 'custom';
        updateTournamentQrPreview();
      };
      reader.onerror = () => showToast('Could not read the QR image.', 'error');
      reader.readAsDataURL(file);
    });

    document.getElementById('tourneyForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = {
        title: fd.get('title'),
        mode: fd.get('mode'),
        map: fd.get('map'),
        startTime: new Date(fd.get('startTime')).toISOString(),
        status: fd.get('status'),
        entryFee: Number(fd.get('entryFee')),
        prizePool: Number(fd.get('prizePool')),
        perKillPrize: Number(fd.get('perKillPrize')),
        maxSlots: Number(fd.get('maxSlots')),
        bannerTag: fd.get('bannerTag'),
        prizeBreakdown: {
          first: Number(fd.get('first')),
          second: Number(fd.get('second')),
          third: Number(fd.get('third')),
          mvp: Number(fd.get('mvp'))
        },
        rules: String(fd.get('rules') || '').split('\n').map((s) => s.trim()).filter(Boolean)
      };
      if (fd.get('upiQrMode') === 'default') {
        payload.useDefaultUpiQr = true;
      } else if (state.pendingTournamentQrDataUrl) {
        payload.upiQrDataUrl = state.pendingTournamentQrDataUrl;
        payload.upiId = String(fd.get('tourneyUpiId') || '').trim();
      } else if (!t?.upiQrImageUrl) {
        showToast('Upload a QR image for this tournament or select the site default.', 'error');
        return;
      } else {
        payload.upiId = String(fd.get('tourneyUpiId') || '').trim();
      }

      try {
        if (t) {
          await api(`/api/admin/tournaments/${encodeURIComponent(t.id)}`, { method: 'PUT', body: payload });
          showToast('Tournament updated!', 'success');
        } else {
          await api('/api/admin/tournaments', { method: 'POST', body: payload });
          showToast('Tournament created!', 'success');
        }
        closeModal();
        await loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  }

  function openResultsModal(tid) {
    const t = state.tournaments.find((item) => item.id === tid);
    if (!t) return;
    const verifiedTeams = state.registrations
      .filter((r) => r.tournamentId === tid && r.paymentStatus !== 'Rejected')
      .map((r) => r.teamName);
    const existing = t.results || [];
    const pb = t.prizeBreakdown || {};

    const rowHtml = (rank, defPrize) => {
      const ex = existing.find((r) => r.rank === rank) || {};
      return `
        <div class="form-grid" style="grid-template-columns: 0.6fr 2fr 0.8fr 1fr; align-items:end;">
          <div class="field"><label>Rank</label><input class="input mono" value="#${rank}" disabled /></div>
          <div class="field">
            <label>Team / Player Name</label>
            <input type="text" class="input" name="team_${rank}" list="teams_${tid}" value="${esc(ex.teamName || '')}" placeholder="Team name" />
          </div>
          <div class="field">
            <label>Kills</label>
            <input type="number" min="0" class="input mono" name="kills_${rank}" value="${ex.kills ?? 0}" />
          </div>
          <div class="field">
            <label>Prize (₹)</label>
            <input type="number" min="0" class="input mono" name="prize_${rank}" value="${ex.prizeWon ?? defPrize}" />
          </div>
        </div>
      `;
    };

    openModal(`Publish Results — ${t.title}`, `
      <datalist id="teams_${tid}">
        ${verifiedTeams.map((name) => `<option value="${esc(name)}"></option>`).join('')}
      </datalist>
      <p style="color:var(--text-secondary); font-size:0.86rem; margin:0;">
        Publishing results marks the tournament <strong>Completed</strong>, updates the public Leaderboard, and queues winner UPI payouts automatically.
      </p>
      <form id="resultsForm" style="display:flex; flex-direction:column; gap:12px;">
        ${rowHtml(1, pb.first || 0)}
        ${rowHtml(2, pb.second || 0)}
        ${rowHtml(3, pb.third || 0)}
        <button type="submit" class="btn btn-gold">Publish Official Results &amp; Queue Payouts 🏆</button>
      </form>
    `);

    document.getElementById('resultsForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const results = [1, 2, 3]
        .map((rank) => ({
          rank,
          teamName: String(fd.get(`team_${rank}`) || '').trim(),
          kills: Number(fd.get(`kills_${rank}`) || 0),
          booyah: rank === 1,
          prizeWon: Number(fd.get(`prize_${rank}`) || 0)
        }))
        .filter((r) => r.teamName);

      try {
        await api(`/api/admin/tournaments/${encodeURIComponent(tid)}/results`, {
          method: 'POST',
          body: { results }
        });
        closeModal();
        showToast('Results published & winner payouts queued!', 'success');
        await loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  }

  async function downloadCsv(tid) {
    try {
      const csv = await api(`/api/admin/tournaments/${encodeURIComponent(tid)}/export`);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${tid}-squads.csv`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`Exported ${tid} squads CSV`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function deleteTournament(tid) {
    if (!confirm(`Delete tournament ${tid}?`)) return;
    try {
      await api(`/api/admin/tournaments/${encodeURIComponent(tid)}`, { method: 'DELETE' });
      showToast(`Tournament ${tid} deleted`, 'success');
      await loadDashboard();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // Tab 3: Payouts
  function renderPayouts() {
    const tbody = document.getElementById('payoutsTableBody');
    if (!state.payouts.length) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; color:var(--text-muted); padding:24px;">No prize payouts queued yet. Publish tournament results to generate payouts.</td></tr>';
      return;
    }

    tbody.innerHTML = state.payouts.map((p) => `
      <tr>
        <td class="mono" style="color:var(--cyan); font-weight:700;">${esc(p.id)}</td>
        <td>
          <div style="font-weight:600;">${esc(p.tournamentTitle)}</div>
          <small class="badge badge-gold">Rank #${p.rank}</small>
        </td>
        <td style="font-weight:700;">${esc(p.teamName)}</td>
        <td class="mono">${esc(p.winnerUpi)}</td>
        <td class="mono" style="color:var(--gold); font-weight:700;">${formatInr(p.amount)}</td>
        <td>
          <span class="badge ${p.status === 'Paid' ? 'badge-open' : 'badge-fast'}">${esc(p.status)}</span>
          ${p.utrRef ? `<div class="mono" style="font-size:0.75rem; color:var(--text-secondary); margin-top:4px;">UTR: ${esc(p.utrRef)}</div>` : ''}
        </td>
        <td>
          ${p.status === 'Pending'
            ? `<button class="btn btn-primary btn-sm" data-pay="${esc(p.id)}">💸 Pay via UPI</button>`
            : `<span style="color:var(--green); font-size:0.82rem;">✓ Settled</span>`
          }
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('[data-pay]').forEach((btn) => {
      btn.onclick = () => openPayoutModal(btn.dataset.pay);
    });
  }

  function openPayoutModal(payId) {
    const p = state.payouts.find((item) => item.id === payId);
    if (!p) return;
    const validUpi = /^[\w.\-]+@[\w.\-]+$/.test(p.winnerUpi);
    const upiUri = validUpi
      ? `upi://pay?pa=${encodeURIComponent(p.winnerUpi)}&pn=${encodeURIComponent(p.teamName)}&am=${encodeURIComponent(p.amount)}&cu=INR&tn=${encodeURIComponent(`Prize ${p.tournamentId}`)}`
      : '';
    const qrSvg = upiUri && typeof window.renderQrSvg === 'function' ? window.renderQrSvg(upiUri, 180) : '';

    openModal(`Send Prize Payout — ${p.teamName}`, `
      ${qrSvg ? `
        <div class="upi-pay-grid" style="grid-template-columns:200px 1fr;">
          <div class="qr-frame">${qrSvg}</div>
          <div>
            <div style="color:var(--text-secondary); font-size:0.84rem;">Scan to Pay Winner</div>
            <div class="mono" style="font-size:1.5rem; font-weight:700; color:var(--gold); margin:4px 0;">${formatInr(p.amount)}</div>
            <div class="mono" style="font-size:0.85rem;">To: ${esc(p.winnerUpi)}</div>
            <a href="${esc(upiUri)}" class="btn btn-gold btn-sm" style="margin-top:10px;">Open UPI App</a>
          </div>
        </div>
      ` : ''}
      <form id="payoutForm" style="display:flex; flex-direction:column; gap:12px;">
        <div class="field">
          <label>Winner UPI ID</label>
          <input type="text" class="input mono" name="winnerUpi" value="${esc(p.winnerUpi)}" required />
        </div>
        <div class="field">
          <label>Outgoing Payout UTR / Ref Number *</label>
          <input type="text" class="input mono" name="utrRef" placeholder="Enter 12-digit UTR after paying" required />
        </div>
        <button type="submit" class="btn btn-success">Mark Payout as Paid ✓</button>
      </form>
    `);

    document.getElementById('payoutForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api(`/api/admin/payouts/${encodeURIComponent(payId)}`, {
          method: 'PUT',
          body: {
            winnerUpi: fd.get('winnerUpi'),
            utrRef: fd.get('utrRef'),
            status: 'Paid'
          }
        });
        closeModal();
        showToast('Winner payout marked Paid!', 'success');
        await loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  }

  // Tab 4: Settings
  function renderSettingsForm() {
    const form = document.getElementById('settingsForm');
    const s = state.settings;
    form.siteName.value = s.siteName || '';
    form.upiId.value = s.upiId || 'arpitsharma2103-1@oksbi';
    form.upiMerchantName.value = s.upiMerchantName || 'Arpit Sharma';
    form.supportWhatsapp.value = s.supportWhatsapp || '';
    form.supportWhatsapp2.value = s.supportWhatsapp2 || '';
    form.supportWhatsapp3.value = s.supportWhatsapp3 || '';
    form.discordUrl.value = s.discordUrl || '';
    form.whatsappGroupUrl.value = s.whatsappGroupUrl === undefined
      ? 'https://chat.whatsapp.com/LYuuRUJbuatBNWXz4ojpJh'
      : s.whatsappGroupUrl;
    form.announcement.value = s.announcement || '';
    form.newAdminPassword.value = '';
    document.getElementById('settingsQrUpload').value = '';
    state.pendingUpiQrDataUrl = '';
    state.resetUpiQr = false;
    updateSettingsQrPreview();
  }

  function updateSettingsQrPreview(src = '') {
    const imageSrc = src || (state.resetUpiQr ? '/upi-payment-qr.jpg' : '') || state.pendingUpiQrDataUrl || state.settings.upiQrImageUrl || '/upi-payment-qr.jpg';
    document.getElementById('settingsQrPreview').innerHTML = `<img src="${esc(imageSrc)}" alt="UPI payment QR preview" style="display:block;width:100%;max-width:220px;height:auto;" />`;
    document.getElementById('settingsQrLabel').textContent = document.getElementById('settingsUpiInput').value.trim();
  }

  function openModal(title, html) {
    document.getElementById('adminModalTitle').textContent = title;
    document.getElementById('adminModalBody').innerHTML = html;
    document.getElementById('adminModalBackdrop').classList.add('open');
  }

  function closeModal() {
    document.getElementById('adminModalBackdrop').classList.remove('open');
  }

  function wireEvents() {
    document.getElementById('adminLoginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const password = document.getElementById('adminPasswordInput').value;
      try {
        const data = await api('/api/admin/login', { method: 'POST', body: { password } });
        state.token = data.token;
        sessionStorage.setItem(STORAGE_KEY, data.token);
        showToast('Welcome back, Admin!', 'success');
        await loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('logoutBtn').addEventListener('click', async () => {
      try { await api('/api/admin/logout', { method: 'POST' }); } catch {}
      logoutLocal();
      showToast('Logged out', 'info');
    });

    document.querySelectorAll('.admin-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.admin-tab').forEach((t) => t.classList.remove('active'));
        document.querySelectorAll('.tab-pane').forEach((p) => (p.style.display = 'none'));
        tab.classList.add('active');
        document.getElementById(`tab-${tab.dataset.tab}`).style.display = 'block';
      });
    });

    document.querySelectorAll('#payStatusPills .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#payStatusPills .pill-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.payFilters.status = btn.dataset.pstatus;
        renderPayments();
      });
    });

    document.getElementById('payTournamentFilter').addEventListener('change', (e) => {
      state.payFilters.tournamentId = e.target.value;
      renderPayments();
    });

    document.getElementById('paySearchInput').addEventListener('input', (e) => {
      state.payFilters.search = e.target.value;
      renderPayments();
    });

    document.getElementById('newTournamentBtn').addEventListener('click', () => openTournamentModal(null));

    document.getElementById('settingsUpiInput').addEventListener('input', updateSettingsQrPreview);
    document.getElementById('settingsMerchantInput').addEventListener('input', updateSettingsQrPreview);
    document.getElementById('settingsQrUpload').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
        showToast('Choose a PNG, JPG, or WEBP image.', 'error');
        e.target.value = '';
        return;
      }
      if (file.size > 2.5 * 1024 * 1024) {
        showToast('QR image must be under 2.5 MB.', 'error');
        e.target.value = '';
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        state.pendingUpiQrDataUrl = reader.result;
        state.resetUpiQr = false;
        updateSettingsQrPreview(state.pendingUpiQrDataUrl);
      };
      reader.onerror = () => showToast('Could not read the QR image.', 'error');
      reader.readAsDataURL(file);
    });
    document.getElementById('resetQrBtn').addEventListener('click', () => {
      state.pendingUpiQrDataUrl = '';
      state.resetUpiQr = true;
      document.getElementById('settingsQrUpload').value = '';
      document.getElementById('settingsUpiInput').value = 'arpitsharma2103-1@oksbi';
      document.getElementById('settingsMerchantInput').value = 'Arpit Sharma';
      updateSettingsQrPreview('/upi-payment-qr.jpg');
    });

    document.getElementById('settingsForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = {
        siteName: fd.get('siteName'),
        upiId: fd.get('upiId'),
        upiMerchantName: fd.get('upiMerchantName'),
        supportWhatsapp: fd.get('supportWhatsapp'),
        supportWhatsapp2: fd.get('supportWhatsapp2'),
        supportWhatsapp3: fd.get('supportWhatsapp3'),
        discordUrl: fd.get('discordUrl'),
        whatsappGroupUrl: fd.get('whatsappGroupUrl'),
        announcement: fd.get('announcement')
      };
      if (state.pendingUpiQrDataUrl) body.upiQrDataUrl = state.pendingUpiQrDataUrl;
      if (state.resetUpiQr) body.resetUpiQr = true;
      const np = String(fd.get('newAdminPassword') || '');
      if (np) body.newAdminPassword = np;
      try {
        await api('/api/admin/settings', { method: 'PUT', body });
        showToast('Settings saved!', 'success');
        await loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('closeAdminModal').onclick = closeModal;
    document.getElementById('adminModalBackdrop').addEventListener('click', (e) => {
      if (e.target.id === 'adminModalBackdrop') closeModal();
    });
  }

  wireEvents();
  if (state.token) {
    loadDashboard().catch(() => logoutLocal());
  }
})();
