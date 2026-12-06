(function () {
  'use strict';

  const state = {
    settings: null,
    tournaments: [],
    leaderboard: [],
    modeFilter: 'All',
    regFlow: {
      tournament: null,
      step: 1,
      formData: null,
      screenshotDataUrl: '',
      result: null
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
    }) + ' IST';
  }

  function formatCountdown(iso) {
    const diff = new Date(iso).getTime() - Date.now();
    if (diff <= 0) return 'Live / Started';
    const totalSec = Math.floor(diff / 1000);
    const days = Math.floor(totalSec / 86400);
    const hrs = Math.floor((totalSec % 86400) / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return days > 0
      ? `${days}d ${pad(hrs)}:${pad(mins)}:${pad(secs)}`
      : `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  }

  function showToast(msg, type = 'info') {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.className = `toast show ${type}`;
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => {
      el.classList.remove('show');
    }, 3600);
  }

  async function copyText(text, label = 'Copied') {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label}: ${text}`, 'success');
    } catch {
      showToast(`Copy: ${text}`, 'info');
    }
  }

  function statusBadgeClass(status) {
    if (status === 'Open') return 'badge-open';
    if (status === 'Filling Fast') return 'badge-fast';
    if (status === 'Live') return 'badge-live';
    return 'badge-done';
  }

  function modePlayersCount(mode) {
    if (mode === 'Solo') return 1;
    if (mode === 'Duo') return 2;
    return 4;
  }

  async function loadBootstrap() {
    const res = await fetch('/api/public/bootstrap');
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Failed to load tournaments');
    state.settings = data.settings;
    state.tournaments = data.tournaments;
    state.leaderboard = data.leaderboard;
    renderAll();
  }

  function renderAll() {
    const s = state.settings || {};
    document.getElementById('announcementBar').textContent =
      s.announcement || '🔥 Daily Free Fire Custom Rooms — Pay via UPI & get your Room ID in My Pass!';
    document.getElementById('navSiteName').textContent = s.siteName || 'BOOYAH ARENA';
    document.getElementById('footerSiteName').textContent = s.siteName || 'BOOYAH ARENA';
    document.title = `${s.siteName || 'BOOYAH ARENA'} — Free Fire Tournaments`;

    const waEl = document.getElementById('footerWhatsapp');
    const supportNumbers = [s.supportWhatsapp, s.supportWhatsapp2, s.supportWhatsapp3].filter(Boolean);
    waEl.innerHTML = supportNumbers.map((number, index) => {
      const digits = String(number).replace(/\D/g, '');
      const waDigits = digits.length === 10 ? `91${digits}` : digits;
      const label = `WhatsApp ${index + 1}: ${esc(number)}`;
      return digits.length >= 10 && digits.length <= 15
        ? `<a href="https://wa.me/${waDigits}" target="_blank" rel="noopener" style="color:var(--text-secondary);">${label}</a>`
        : `<span>${label}</span>`;
    }).join('<span aria-hidden="true">•</span>');

    const waGroup = document.getElementById('footerWhatsappGroup');
    const waGroupUrl = s.whatsappGroupUrl === undefined
      ? 'https://chat.whatsapp.com/LYuuRUJbuatBNWXz4ojpJh'
      : s.whatsappGroupUrl;
    if (waGroupUrl) {
      waGroup.href = waGroupUrl;
      waGroup.style.display = 'inline';
    } else {
      waGroup.style.display = 'none';
    }

    const disc = document.getElementById('footerDiscord');
    if (s.discordUrl && s.discordUrl !== '#') {
      disc.href = s.discordUrl;
      disc.style.display = 'inline';
    } else {
      disc.style.display = 'none';
    }

    renderTournaments();
    renderLeaderboard();
  }

  function renderTournaments() {
    const grid = document.getElementById('tournamentsGrid');
    const list = state.tournaments.filter((t) =>
      state.modeFilter === 'All' ? true : t.mode === state.modeFilter
    );

    if (!list.length) {
      grid.innerHTML = `
        <div class="info-card" style="grid-column:1/-1; text-align:center; padding:40px 20px;">
          <h3 style="margin-bottom:6px;">No Tournaments Scheduled Right Now</h3>
          <p style="color:var(--text-secondary); margin:0;">New Free Fire matches will appear here as soon as they open.</p>
        </div>`;
      return;
    }

    grid.innerHTML = list.map((t) => {
      const pct = Math.min(100, Math.round((t.filledSlots / Math.max(1, t.maxSlots)) * 100));
      const isFull = t.filledSlots >= t.maxSlots;
      const canJoin = ['Open', 'Filling Fast'].includes(t.status) && !isFull;
      const feeText = Number(t.entryFee) > 0 ? formatInr(t.entryFee) : 'FREE';

      return `
        <article class="t-card">
          <div class="t-card-top">
            <div class="t-badges">
              <span class="badge ${statusBadgeClass(t.status)}">${esc(t.status)}</span>
              <span class="badge badge-mode">${esc(t.mode)}</span>
            </div>
            <span class="mono" style="font-size:0.75rem; color:var(--text-muted);">${esc(t.map)}</span>
          </div>

          <div>
            <h3 class="t-title">${esc(t.title)}</h3>
            <div class="t-meta" style="margin-top:6px;">
              <span>🕒 ${esc(formatDateTime(t.startTime))}</span>
            </div>
          </div>

          <div class="t-prize-row">
            <div class="t-prize-cell">
              <small>Entry Fee</small>
              <strong style="color:var(--cyan);">${feeText}</strong>
            </div>
            <div class="t-prize-cell">
              <small>Prize Pool</small>
              <strong style="color:var(--gold);">${formatInr(t.prizePool)}</strong>
            </div>
            <div class="t-prize-cell">
              <small>Slots</small>
              <strong>${t.filledSlots} / ${t.maxSlots}</strong>
            </div>
          </div>

          <div class="progress-wrap">
            <div class="progress-labels">
              <span>${t.maxSlots - t.filledSlots > 0 ? `${t.maxSlots - t.filledSlots} slots left` : 'Lobby full'}</span>
              <span class="mono" data-countdown="${esc(t.startTime)}">${t.status === 'Completed' ? 'Completed' : formatCountdown(t.startTime)}</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${pct}%"></div>
            </div>
          </div>

          <div class="t-card-footer">
            <button class="btn btn-secondary btn-sm" data-details="${esc(t.id)}">
              ${t.status === 'Completed' ? '🏆 Winners' : 'Rules & Prizes'}
            </button>
            ${canJoin
              ? `<button class="btn btn-primary btn-sm" data-join="${esc(t.id)}">${t.entryFee > 0 ? 'Join & Pay UPI' : 'Join Free'}</button>`
              : `<button class="btn btn-secondary btn-sm" disabled>${isFull ? 'Full' : esc(t.status)}</button>`
            }
          </div>
        </article>
      `;
    }).join('');

    grid.querySelectorAll('[data-join]').forEach((btn) => {
      btn.addEventListener('click', () => openRegistrationModal(btn.dataset.join));
    });
    grid.querySelectorAll('[data-details]').forEach((btn) => {
      btn.addEventListener('click', () => openDetailsModal(btn.dataset.details));
    });
  }

  function renderLeaderboard() {
    const tbody = document.getElementById('leaderboardBody');
    if (!state.leaderboard.length) {
      tbody.innerHTML = '<tr><td colspan="7" style="color:var(--text-muted); text-align:center;">No completed tournament standings yet.</td></tr>';
      return;
    }
    tbody.innerHTML = state.leaderboard.map((row, idx) => `
      <tr>
        <td class="mono" style="font-weight:700; color:${idx === 0 ? 'var(--gold)' : idx === 1 ? '#e2e8f0' : idx === 2 ? '#fb923c' : 'var(--text-secondary)'};">#${idx + 1}</td>
        <td style="font-weight:700;">${esc(row.teamName)}</td>
        <td>${row.matches}</td>
        <td><span class="badge badge-gold">👑 ${row.booyahs}</span></td>
        <td class="mono">${row.kills}</td>
        <td class="mono" style="color:var(--cyan); font-weight:700;">${row.points}</td>
        <td class="mono" style="color:var(--green); font-weight:700;">${formatInr(row.totalPrize)}</td>
      </tr>
    `).join('');
  }

  function openDetailsModal(tid) {
    const t = state.tournaments.find((item) => item.id === tid);
    if (!t) return;
    document.getElementById('detailsModalTitle').textContent = t.title;
    document.getElementById('detailsModalSub').textContent = `${t.mode} • ${t.map} • ${formatDateTime(t.startTime)}`;
    const pb = t.prizeBreakdown || {};

    let resultsHtml = '';
    if (Array.isArray(t.results) && t.results.length) {
      resultsHtml = `
        <div>
          <h4 style="margin:0 0 8px; color:var(--gold);">🏆 Official Winners</h4>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Rank</th><th>Team / Player</th><th>Kills</th><th>Prize Won</th></tr></thead>
              <tbody>
                ${t.results.map((r) => `
                  <tr>
                    <td class="mono">#${r.rank} ${r.booyah ? '👑' : ''}</td>
                    <td><strong>${esc(r.teamName)}</strong></td>
                    <td class="mono">${r.kills}</td>
                    <td class="mono" style="color:var(--green);">${formatInr(r.prizeWon)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    document.getElementById('detailsModalBody').innerHTML = `
      <div class="t-prize-row" style="grid-template-columns:repeat(4,1fr);">
        <div class="t-prize-cell"><small>1st</small><strong style="color:var(--gold);">${formatInr(pb.first)}</strong></div>
        <div class="t-prize-cell"><small>2nd</small><strong>${formatInr(pb.second)}</strong></div>
        <div class="t-prize-cell"><small>3rd</small><strong>${formatInr(pb.third)}</strong></div>
        <div class="t-prize-cell"><small>Per Kill</small><strong style="color:var(--cyan);">${t.perKillPrize > 0 ? formatInr(t.perKillPrize) : '-'}</strong></div>
      </div>
      ${resultsHtml}
      <div>
        <h4 style="margin:0 0 8px;">📜 Rules</h4>
        <ul style="margin:0; padding-left:18px; color:var(--text-secondary); font-size:0.9rem; display:grid; gap:6px;">
          ${(t.rules || []).map((r) => `<li>${esc(r)}</li>`).join('')}
        </ul>
      </div>
      ${['Open', 'Filling Fast'].includes(t.status) && t.filledSlots < t.maxSlots
        ? `<button class="btn btn-primary" id="detailsJoinBtn">Join Now →</button>`
        : ''}
    `;

    const joinBtn = document.getElementById('detailsJoinBtn');
    if (joinBtn) {
      joinBtn.onclick = () => {
        closeModal('detailsModalBackdrop');
        openRegistrationModal(t.id);
      };
    }
    openModal('detailsModalBackdrop');
  }

  function openRegistrationModal(tid) {
    const t = state.tournaments.find((item) => item.id === tid);
    if (!t) return;
    state.regFlow = {
      tournament: t,
      step: 1,
      formData: null,
      screenshotDataUrl: '',
      result: null
    };
    document.getElementById('regModalTitle').textContent = t.title;
    document.getElementById('regModalSub').textContent = `${t.mode} • ${t.map} • Entry: ${t.entryFee > 0 ? formatInr(t.entryFee) : 'FREE'}`;
    renderRegStep();
    openModal('regModalBackdrop');
  }

  function renderRegStep() {
    const body = document.getElementById('regModalBody');
    const { tournament: t, step, formData } = state.regFlow;
    const isFree = Number(t.entryFee) <= 0;
    const playerCount = modePlayersCount(t.mode);

    const indicator = `
      <div class="steps-indicator">
        <div class="step-pill ${step === 1 ? 'active' : 'done'}">1. Player Details</div>
        <div class="step-pill ${step === 2 ? 'active' : step > 2 ? 'done' : ''}">${isFree ? '2. Confirm' : '2. Pay via UPI'}</div>
        <div class="step-pill ${step === 3 ? 'done' : ''}">3. Done</div>
      </div>
    `;

    if (step === 1) {
      let extraPlayersHtml = '';
      for (let i = 2; i <= playerCount; i++) {
        const prev = formData?.players?.[i - 1] || {};
        extraPlayersHtml += `
          <div class="field">
            <label>Player ${i} In-Game Name *</label>
            <input type="text" class="input" name="p${i}_ign" value="${esc(prev.ign || '')}" placeholder="Player ${i} IGN" required />
          </div>
          <div class="field">
            <label>Player ${i} Free Fire UID *</label>
            <input type="text" class="input mono" name="p${i}_uid" value="${esc(prev.uid || '')}" placeholder="6-15 digit UID" pattern="\\d{6,15}" required />
          </div>
        `;
      }

      body.innerHTML = `
        ${indicator}
        <form id="regStep1Form" style="display:flex; flex-direction:column; gap:14px;">
          <div class="form-grid">
            ${playerCount > 1 ? `
              <div class="field" style="grid-column:1/-1;">
                <label>Team / Squad Name *</label>
                <input type="text" class="input" name="teamName" value="${esc(formData?.teamName || '')}" placeholder="Your squad name" required />
              </div>
            ` : ''}
            <div class="field">
              <label>${playerCount > 1 ? 'Captain' : 'Player'} In-Game Name (IGN) *</label>
              <input type="text" class="input" name="captainIgn" value="${esc(formData?.captainIgn || '')}" placeholder="Your Free Fire IGN" required />
            </div>
            <div class="field">
              <label>${playerCount > 1 ? 'Captain' : 'Player'} Free Fire UID *</label>
              <input type="text" class="input mono" name="captainUid" value="${esc(formData?.captainUid || '')}" placeholder="6-15 digit UID" pattern="\\d{6,15}" required />
            </div>
            <div class="field">
              <label>WhatsApp / Phone Number *</label>
              <input type="tel" class="input mono" name="whatsapp" value="${esc(formData?.whatsapp || '')}" placeholder="10-digit number" pattern="\\d{10}" required />
            </div>
            <div class="field">
              <label>Your UPI ID (for winning prize) (Optional)</label>
              <input type="text" class="input mono" name="payoutUpi" value="${esc(formData?.payoutUpi || '')}" placeholder="e.g. name@okaxis" pattern="[a-zA-Z0-9._\\-]+@[a-zA-Z0-9.\\-]+" title="Enter a valid UPI ID (e.g. name@okaxis)" />
            </div>
            ${extraPlayersHtml}
          </div>
          <button type="submit" class="btn btn-primary">
            ${isFree ? 'Confirm Free Entry →' : `Continue to Pay ${formatInr(t.entryFee)} →`}
          </button>
        </form>
      `;

      document.getElementById('regStep1Form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const captainIgn = String(fd.get('captainIgn')).trim();
        const captainUid = String(fd.get('captainUid')).trim();
        const players = [{ ign: captainIgn, uid: captainUid }];
        for (let i = 2; i <= playerCount; i++) {
          players.push({
            ign: String(fd.get(`p${i}_ign`) || '').trim(),
            uid: String(fd.get(`p${i}_uid`) || '').trim()
          });
        }
        state.regFlow.formData = {
          tournamentId: t.id,
          teamName: String(fd.get('teamName') || captainIgn).trim(),
          captainName: captainIgn,
          captainIgn,
          captainUid,
          whatsapp: String(fd.get('whatsapp')).replace(/\D/g, ''),
          payoutUpi: String(fd.get('payoutUpi') || '').trim(),
          players
        };

        if (isFree) {
          await submitRegistration({ utrNumber: '', upiApp: 'Free' });
        } else {
          state.regFlow.step = 2;
          renderRegStep();
        }
      });
      return;
    }

    if (step === 2) {
      const s = state.settings || {};
      const upiId = t.upiId || s.upiId || 'arpitsharma2103-1@oksbi';
      const merchant = s.upiMerchantName || 'Arpit Sharma';
      const qrImage = t.upiQrImageUrl || s.upiQrImageUrl || '/upi-payment-qr.jpg';
      const upiUri = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(merchant)}&am=${encodeURIComponent(t.entryFee)}&cu=INR`;

      body.innerHTML = `
        ${indicator}
        <div class="upi-pay-grid">
          <div style="text-align:center;">
            <div class="qr-frame"><img src="${esc(qrImage)}" alt="UPI payment QR" style="display:block;width:100%;max-width:210px;height:auto;" /></div>
            <small style="display:block; margin-top:8px; color:var(--text-secondary);">Scan with any UPI app and enter ${formatInr(t.entryFee)}.</small>
          </div>
          <div style="display:flex; flex-direction:column; gap:10px;">
            <div>
              <small style="color:var(--text-muted); text-transform:uppercase; font-size:0.72rem;">Amount to Pay</small>
              <div class="mono" style="font-size:1.7rem; font-weight:700; color:var(--gold);">${formatInr(t.entryFee)}</div>
            </div>
            <div>
              <small style="color:var(--text-muted); display:block; margin-bottom:4px;">UPI ID</small>
              <div class="upi-id-chip">
                <span>${esc(upiId)}</span>
                <button type="button" class="btn btn-secondary btn-sm" id="copyUpiBtn">Copy</button>
              </div>
            </div>
            <a href="${esc(upiUri)}" class="btn btn-gold btn-sm" style="text-align:center;">📱 Open in UPI App</a>
          </div>
        </div>

        <form id="regStep2Form" style="display:flex; flex-direction:column; gap:12px;">
          <div class="form-grid">
            <div class="field">
              <label>UPI App Used *</label>
              <select class="select" name="upiApp" required>
                <option value="GPay">Google Pay</option>
                <option value="PhonePe">PhonePe</option>
                <option value="Paytm">Paytm</option>
                <option value="BHIM">BHIM / Bank App</option>
                <option value="Other">Other</option>
              </select>
            </div>
          </div>
          <div class="field">
            <label>Payment Screenshot (Optional)</label>
            <input type="file" class="input" id="screenshotInput" accept="image/png,image/jpeg,image/webp" />
            <div id="screenshotPreview" style="margin-top:6px;"></div>
          </div>
          <div style="display:flex; justify-content:space-between; gap:10px;">
            <button type="button" class="btn btn-secondary" id="backToStep1Btn">← Back</button>
            <button type="submit" class="btn btn-primary" id="submitPayBtn">Submit &amp; Book Slot ✓</button>
          </div>
        </form>
      `;

      document.getElementById('copyUpiBtn').onclick = () => copyText(upiId, 'UPI ID copied');
      document.getElementById('backToStep1Btn').onclick = () => {
        state.regFlow.step = 1;
        renderRegStep();
      };

      document.getElementById('screenshotInput').addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (!file) {
          state.regFlow.screenshotDataUrl = '';
          document.getElementById('screenshotPreview').innerHTML = '';
          return;
        }
        if (file.size > 2.5 * 1024 * 1024) {
          showToast('Screenshot must be under 2.5 MB.', 'error');
          e.target.value = '';
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          state.regFlow.screenshotDataUrl = reader.result;
          document.getElementById('screenshotPreview').innerHTML = `<img src="${reader.result}" alt="Preview" style="max-height:100px; border-radius:8px; border:1px solid var(--border);" />`;
        };
        reader.readAsDataURL(file);
      });

      document.getElementById('regStep2Form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const btn = document.getElementById('submitPayBtn');
        btn.disabled = true;
        btn.textContent = 'Submitting...';
        await submitRegistration({
          upiApp: fd.get('upiApp'),
          utrNumber: ''
        });
        btn.disabled = false;
        btn.textContent = 'Submit & Book Slot ✓';
      });
      return;
    }

    if (step === 3 && state.regFlow.result) {
      const r = state.regFlow.result;
      const isFreePass = r.paymentStatus === 'Free';
      body.innerHTML = `
        ${indicator}
        <div style="text-align:center; padding:10px 0;">
          <div style="font-size:2.3rem; margin-bottom:6px;">${isFreePass ? '✅' : '⏳'}</div>
          <h3 style="font-family:var(--font-display); font-size:1.65rem; margin:0 0 6px;">
            ${isFreePass ? 'Slot Confirmed!' : 'Payment Submitted!'}
          </h3>
          <p style="color:var(--text-secondary); margin:0 0 16px;">
            Save your Pass ID below. Check <strong>Room ID &amp; Pass</strong> once your payment is verified.
          </p>
          <div class="t-prize-row" style="max-width:420px; margin:0 auto 16px;">
            <div class="t-prize-cell"><small>Pass ID</small><strong style="color:var(--cyan);">${esc(r.id)}</strong></div>
            <div class="t-prize-cell"><small>Slot</small><strong style="color:var(--gold);">#${r.slotNumber}</strong></div>
            <div class="t-prize-cell"><small>Status</small><strong>${esc(r.paymentStatus)}</strong></div>
          </div>
          <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap;">
            <button class="btn btn-secondary" id="copyPassIdBtn">Copy ${esc(r.id)}</button>
            <button class="btn btn-primary" id="goToMyPassBtn">Check My Room ID →</button>
          </div>
        </div>
      `;
      document.getElementById('copyPassIdBtn').onclick = () => copyText(r.id, 'Pass ID copied');
      document.getElementById('goToMyPassBtn').onclick = () => {
        closeModal('regModalBackdrop');
        document.getElementById('passQueryInput').value = r.id;
        lookupPass(r.id);
        document.getElementById('my-pass').scrollIntoView({ behavior: 'smooth' });
      };
    }
  }

  async function submitRegistration(payDetails) {
    try {
      const payload = {
        ...state.regFlow.formData,
        upiApp: payDetails.upiApp,
        utrNumber: payDetails.utrNumber,
        screenshotDataUrl: state.regFlow.screenshotDataUrl
      };
      const res = await fetch('/api/registrations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!data.ok) {
        showToast(data.error || 'Registration failed', 'error');
        return;
      }
      state.regFlow.result = data.registration;
      state.regFlow.step = 3;
      renderRegStep();
      showToast(`Pass ID: ${data.registration.id}`, 'success');
      await loadBootstrap();
    } catch (err) {
      showToast(err.message || 'Network error', 'error');
    }
  }

  async function lookupPass(query) {
    const out = document.getElementById('passResults');
    out.innerHTML = '<p style="color:var(--text-secondary);">Searching...</p>';
    try {
      const res = await fetch(`/api/pass/lookup?query=${encodeURIComponent(query)}`);
      const data = await res.json();
      if (!data.ok) {
        out.innerHTML = `<p style="color:var(--red);">${esc(data.error)}</p>`;
        return;
      }
      if (!data.passes.length) {
        out.innerHTML = `<p style="color:var(--text-secondary);">No pass found for <code>${esc(query)}</code>.</p>`;
        return;
      }
      out.innerHTML = data.passes.map((p) => {
        const isApproved = p.paymentStatus === 'Verified' || p.paymentStatus === 'Free';
        const badgeCls = isApproved ? 'badge-open' : p.paymentStatus === 'Pending' ? 'badge-fast' : 'badge-live';

        let roomSection = '';
        if (isApproved && p.roomId) {
          roomSection = `
            <div class="room-box">
              <div style="font-size:0.78rem; color:#34d399; font-weight:700; margin-bottom:6px;">🔓 ROOM ID &amp; PASSWORD</div>
              <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:4px;">
                <span>Room ID: <strong class="mono">${esc(p.roomId)}</strong></span>
                <button class="btn btn-secondary btn-sm copy-cred" data-copy="${esc(p.roomId)}">Copy</button>
              </div>
              <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                <span>Password: <strong class="mono">${esc(p.roomPassword)}</strong></span>
                <button class="btn btn-secondary btn-sm copy-cred" data-copy="${esc(p.roomPassword)}">Copy</button>
              </div>
            </div>
          `;
        } else if (isApproved) {
          roomSection = `
            <div class="room-box locked">
              <small style="color:var(--text-secondary);">✅ Verified! Room ID &amp; Password will appear here before the match starts.</small>
            </div>
          `;
        } else if (p.paymentStatus === 'Pending') {
          roomSection = `
            <div class="room-box locked">
              <small style="color:var(--amber);">⏳ Waiting for payment verification${p.utrNumber ? ` (UTR: <strong class="mono">${esc(p.utrNumber)}</strong>)` : ''}.</small>
            </div>
          `;
        } else {
          roomSection = `
            <div class="room-box locked" style="border-color:rgba(239,68,68,0.45);">
              <small style="color:#fca5a5; display:block; margin-bottom:8px;">❌ Rejected: ${esc(p.rejectionReason || 'Payment proof could not be verified')}</small>
              <form class="resubmit-form" data-reg="${esc(p.id)}" data-uid="${esc(p.captainUid)}" style="display:flex; gap:6px; flex-wrap:wrap;">
                <input type="file" class="input" name="proof" accept="image/png,image/jpeg,image/webp" style="flex:1; min-width:180px; padding:6px 10px; font-size:0.82rem;" />
                <button type="submit" class="btn btn-primary btn-sm">Resubmit</button>
              </form>
            </div>
          `;
        }

        return `
          <div class="pass-card">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
              <span class="mono" style="font-weight:700; color:var(--cyan);">${esc(p.id)}</span>
              <span class="badge ${badgeCls}">${esc(p.paymentStatus)}</span>
            </div>
            <div>
              <strong style="font-size:1.05rem;">${esc(p.tournamentTitle)}</strong>
              <div style="font-size:0.8rem; color:var(--text-secondary); margin-top:2px;">
                ${esc(p.tournamentMode)} • ${esc(p.tournamentMap)} • ${esc(formatDateTime(p.startTime))}
              </div>
            </div>
            <div style="display:flex; justify-content:space-between; font-size:0.85rem; color:var(--text-secondary); background:rgba(0,0,0,0.25); padding:8px 10px; border-radius:8px;">
              <span>Team: <strong style="color:var(--text-primary);">${esc(p.teamName)}</strong></span>
              <span>Slot: <strong class="mono" style="color:var(--gold);">#${p.slotNumber}</strong></span>
            </div>
            ${roomSection}
          </div>
        `;
      }).join('');

      out.querySelectorAll('.copy-cred').forEach((btn) => {
        btn.onclick = () => copyText(btn.dataset.copy, 'Copied');
      });
      out.querySelectorAll('.resubmit-form').forEach((form) => {
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const proofFile = form.querySelector('input[name="proof"]').files?.[0];
          if (proofFile && proofFile.size > 2.5 * 1024 * 1024) {
            showToast('Screenshot must be under 2.5 MB.', 'error');
            return;
          }
          let screenshotDataUrl = '';
          if (proofFile) {
            screenshotDataUrl = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result);
              reader.onerror = () => reject(new Error('Could not read screenshot.'));
              reader.readAsDataURL(proofFile);
            });
          }
          const rRes = await fetch(`/api/registrations/${encodeURIComponent(form.dataset.reg)}/resubmit`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ captainUid: form.dataset.uid, screenshotDataUrl })
          });
          const rData = await rRes.json();
          if (!rData.ok) {
            showToast(rData.error || 'Failed to resubmit', 'error');
            return;
          }
          showToast('Payment details resubmitted!', 'success');
          lookupPass(query);
        });
      });
    } catch (err) {
      out.innerHTML = `<p style="color:var(--red);">${esc(err.message)}</p>`;
    }
  }

  function openModal(id) {
    document.getElementById(id).classList.add('open');
  }
  function closeModal(id) {
    document.getElementById(id).classList.remove('open');
  }

  function wireEvents() {
    document.querySelectorAll('#modeFilterPills .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#modeFilterPills .pill-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.modeFilter = btn.dataset.mode;
        renderTournaments();
      });
    });

    document.getElementById('passLookupForm').addEventListener('submit', (e) => {
      e.preventDefault();
      lookupPass(document.getElementById('passQueryInput').value.trim());
    });

    document.getElementById('closeRegModal').onclick = () => closeModal('regModalBackdrop');
    document.getElementById('closeDetailsModal').onclick = () => closeModal('detailsModalBackdrop');
    ['regModalBackdrop', 'detailsModalBackdrop'].forEach((id) => {
      document.getElementById(id).addEventListener('click', (e) => {
        if (e.target.id === id) closeModal(id);
      });
    });

    setInterval(() => {
      document.querySelectorAll('[data-countdown]').forEach((el) => {
        const iso = el.dataset.countdown;
        if (!iso) return;
        el.textContent = formatCountdown(iso);
      });
    }, 1000);
  }

  wireEvents();
  loadBootstrap().catch((err) => showToast(err.message, 'error'));
})();
