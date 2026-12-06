const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');
const {
  readDb,
  writeDb,
  hashPassword,
  verifyPassword,
  saveScreenshotFromDataUrl,
  UPLOADS_DIR
} = require('./data/store');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const ADMIN_SESSIONS = new Map(); // token -> { expiresAt }
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function sendError(res, statusCode, message) {
  sendJson(res, statusCode, { ok: false, error: message });
}

function readJsonBody(req, maxBytes = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request payload too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error('Invalid JSON body.'));
      }
    });
    req.on('error', reject);
  });
}

function getBearerToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return '';
}

function requireAdmin(req, res) {
  const token = getBearerToken(req);
  const session = ADMIN_SESSIONS.get(token);
  if (!session || session.expiresAt < Date.now()) {
    if (session) ADMIN_SESSIONS.delete(token);
    sendError(res, 401, 'Admin authentication required.');
    return false;
  }
  session.expiresAt = Date.now() + SESSION_TTL_MS;
  return true;
}

function sanitizePublicSettings(settings) {
  const { adminPasswordHash, ...pub } = settings;
  return pub;
}

function getTournamentSlotCounts(db, tournamentId) {
  const regs = db.registrations.filter((r) => r.tournamentId === tournamentId && r.paymentStatus !== 'Rejected');
  const verified = regs.filter((r) => r.paymentStatus === 'Verified' || r.paymentStatus === 'Free').length;
  const pending = regs.filter((r) => r.paymentStatus === 'Pending').length;
  return {
    filledSlots: regs.length,
    verifiedSlots: verified,
    pendingSlots: pending
  };
}

function sanitizePublicTournament(t, db) {
  const counts = getTournamentSlotCounts(db, t.id);
  const { roomId, roomPassword, ...safe } = t;
  return {
    ...safe,
    ...counts,
    roomReady: Boolean(t.roomReleased && roomId)
  };
}

function computeLeaderboard(db) {
  const map = new Map();
  for (const t of db.tournaments) {
    if (!Array.isArray(t.results)) continue;
    for (const r of t.results) {
      const key = String(r.teamName || '').trim().toUpperCase();
      if (!key) continue;
      const entry = map.get(key) || {
        teamName: r.teamName,
        matches: 0,
        booyahs: 0,
        kills: 0,
        totalPrize: 0,
        points: 0
      };
      entry.matches += 1;
      if (r.booyah || r.rank === 1) entry.booyahs += 1;
      entry.kills += Number(r.kills || 0);
      entry.totalPrize += Number(r.prizeWon || 0);
      const rankPts = r.rank === 1 ? 12 : r.rank === 2 ? 9 : r.rank === 3 ? 8 : 4;
      entry.points += rankPts + Number(r.kills || 0);
      map.set(key, entry);
    }
  }
  return Array.from(map.values())
    .sort((a, b) => b.points - a.points || b.booyahs - a.booyahs || b.totalPrize - a.totalPrize)
    .slice(0, 15);
}

function computePublicStats(db) {
  const totalPrizePaid = db.payouts
    .filter((p) => p.status === 'Paid')
    .reduce((acc, p) => acc + Number(p.amount || 0), 0);
  const activeTournaments = db.tournaments.filter((t) => ['Open', 'Filling Fast', 'Live'].includes(t.status)).length;
  const verifiedSquads = db.registrations.filter((r) => r.paymentStatus === 'Verified' || r.paymentStatus === 'Free').length;
  const totalPoolActive = db.tournaments
    .filter((t) => ['Open', 'Filling Fast', 'Live'].includes(t.status))
    .reduce((acc, t) => acc + Number(t.prizePool || 0), 0);
  return {
    totalPrizePaid,
    activeTournaments,
    verifiedSquads,
    totalPoolActive
  };
}

function modeRequiredPlayers(mode) {
  if (mode === 'Solo') return 1;
  if (mode === 'Duo') return 2;
  return 4; // Squad, Clash Squad 4v4
}

function generateId(prefix, existingSet) {
  for (let i = 0; i < 20; i++) {
    const num = Math.floor(1000 + Math.random() * 9000);
    const id = `${prefix}-${num}`;
    if (!existingSet.has(id)) return id;
  }
  return `${prefix}-${Date.now().toString().slice(-6)}`;
}

function assignNextSlot(db, tournamentId, maxSlots) {
  const used = new Set(
    db.registrations
      .filter((r) => r.tournamentId === tournamentId && r.paymentStatus !== 'Rejected')
      .map((r) => Number(r.slotNumber))
  );
  for (let s = 1; s <= maxSlots; s++) {
    if (!used.has(s)) return s;
  }
  return used.size + 1;
}

function csvEscape(val) {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function serveStaticFile(res, baseDir, relPath) {
  const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(baseDir, safePath);
  if (!fullPath.startsWith(baseDir)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(fullPath, (err, content) => {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream'
    });
    res.end(content);
  });
}

async function handleRequest(req, res) {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;
  const method = req.method.toUpperCase();

  try {
    // Cloud health check
    if (method === 'GET' && pathname === '/health') {
      return sendJson(res, 200, { ok: true });
    }

    // Public API: Bootstrap
    if (method === 'GET' && pathname === '/api/public/bootstrap') {
      const db = readDb();
      const tournaments = db.tournaments.map((t) => sanitizePublicTournament(t, db));
      return sendJson(res, 200, {
        ok: true,
        settings: sanitizePublicSettings(db.settings),
        tournaments,
        leaderboard: computeLeaderboard(db),
        stats: computePublicStats(db)
      });
    }

    // Public API: Lookup player pass & room credentials
    if (method === 'GET' && pathname === '/api/pass/lookup') {
      const q = (parsedUrl.searchParams.get('query') || '').trim();
      if (!q || q.length < 4) {
        return sendError(res, 400, 'Enter a valid Registration ID (e.g. REG-9041), Free Fire UID, or 10-digit WhatsApp number.');
      }
      const qLower = q.toLowerCase();
      const db = readDb();
      const matches = db.registrations.filter((r) => {
        if (r.id.toLowerCase() === qLower) return true;
        if (String(r.captainUid) === q) return true;
        if (String(r.whatsapp) === q) return true;
        if (Array.isArray(r.players) && r.players.some((p) => String(p.uid) === q)) return true;
        return false;
      });

      const passes = matches.map((r) => {
        const t = db.tournaments.find((item) => item.id === r.tournamentId);
        const approved = r.paymentStatus === 'Verified' || r.paymentStatus === 'Free';
        const canRevealRoom = Boolean(t && approved && t.roomReleased && t.roomId);
        return {
          id: r.id,
          tournamentId: r.tournamentId,
          tournamentTitle: t ? t.title : 'Unknown Tournament',
          tournamentMode: t ? t.mode : '',
          tournamentMap: t ? t.map : '',
          startTime: t ? t.startTime : '',
          tournamentStatus: t ? t.status : '',
          teamName: r.teamName,
          captainIgn: r.captainIgn,
          captainUid: r.captainUid,
          players: r.players,
          slotNumber: r.slotNumber,
          amount: r.amount,
          upiApp: r.upiApp,
          utrNumber: r.utrNumber,
          paymentStatus: r.paymentStatus,
          rejectionReason: r.rejectionReason,
          payoutUpi: r.payoutUpi,
          createdAt: r.createdAt,
          roomReleased: Boolean(t && t.roomReleased),
          roomId: canRevealRoom ? t.roomId : null,
          roomPassword: canRevealRoom ? t.roomPassword : null
        };
      });

      return sendJson(res, 200, { ok: true, passes });
    }

    // Public API: Register & Submit UPI Payment
    if (method === 'POST' && pathname === '/api/registrations') {
      const body = await readJsonBody(req);
      const db = readDb();

      const tournament = db.tournaments.find((t) => t.id === body.tournamentId);
      if (!tournament) return sendError(res, 404, 'Tournament not found.');
      if (!['Open', 'Filling Fast'].includes(tournament.status)) {
        return sendError(res, 400, 'Registrations are closed for this tournament.');
      }

      const counts = getTournamentSlotCounts(db, tournament.id);
      if (counts.filledSlots >= tournament.maxSlots) {
        return sendError(res, 400, 'All slots for this tournament are full.');
      }

      const captainName = String(body.captainName || '').trim();
      const captainIgn = String(body.captainIgn || '').trim();
      const captainUid = String(body.captainUid || '').trim();
      const whatsapp = String(body.whatsapp || '').replace(/\D/g, '');
      const payoutUpi = String(body.payoutUpi || '').trim();
      const teamName = String(body.teamName || '').trim() || captainIgn;

      if (!captainIgn || captainIgn.length < 2) return sendError(res, 400, 'Captain In-Game Name (IGN) is required.');
      if (!/^\d{6,15}$/.test(captainUid)) return sendError(res, 400, 'Free Fire UID must be 6 to 15 digits.');
      if (!/^\d{10}$/.test(whatsapp)) return sendError(res, 400, 'WhatsApp number must be 10 digits.');
      if (payoutUpi && !/^[\w.\-]+@[\w.\-]+$/.test(payoutUpi)) {
        return sendError(res, 400, 'Please enter a valid Payout UPI ID (e.g. name@okaxis) to receive winnings.');
      }

      const requiredCount = modeRequiredPlayers(tournament.mode);
      const rawPlayers = Array.isArray(body.players) ? body.players : [];
      const players = [{ ign: captainIgn, uid: captainUid }];
      for (let i = 1; i < requiredCount; i++) {
        const p = rawPlayers[i] || {};
        const ign = String(p.ign || '').trim();
        const uid = String(p.uid || '').trim();
        if (!ign || !/^\d{6,15}$/.test(uid)) {
          return sendError(res, 400, `Player ${i + 1} requires a valid IGN and 6-15 digit Free Fire UID.`);
        }
        players.push({ ign, uid });
      }

      const isFree = Number(tournament.entryFee) <= 0;
      const utrNumber = String(body.utrNumber || '').trim().toUpperCase();
      const upiApp = String(body.upiApp || 'GPay').trim();

      if (!isFree) {
        if (utrNumber && !/^[A-Z0-9]{8,22}$/.test(utrNumber)) {
          return sendError(res, 400, 'Please enter a valid 8-22 character UPI UTR / Transaction Reference ID.');
        }
        const dupUtr = utrNumber && db.registrations.find(
          (r) => r.utrNumber && r.utrNumber.toUpperCase() === utrNumber && r.paymentStatus !== 'Rejected'
        );
        if (dupUtr) {
          return sendError(res, 409, `UTR ${utrNumber} has already been submitted (${dupUtr.id}). Duplicate UTRs are not permitted.`);
        }
      }

      const dupUid = db.registrations.find(
        (r) =>
          r.tournamentId === tournament.id &&
          r.paymentStatus !== 'Rejected' &&
          (r.captainUid === captainUid || (Array.isArray(r.players) && r.players.some((p) => p.uid === captainUid)))
      );
      if (dupUid) {
        return sendError(res, 409, `UID ${captainUid} is already registered in this tournament (${dupUid.id}).`);
      }

      const existingIds = new Set(db.registrations.map((r) => r.id));
      const regId = generateId('REG', existingIds);

      let screenshotUrl = '';
      if (!isFree && body.screenshotDataUrl) {
        try {
          screenshotUrl = saveScreenshotFromDataUrl(body.screenshotDataUrl, regId);
        } catch (err) {
          return sendError(res, 400, err.message);
        }
      }

      const slotNumber = assignNextSlot(db, tournament.id, tournament.maxSlots);
      const newReg = {
        id: regId,
        tournamentId: tournament.id,
        teamName,
        captainName: captainName || captainIgn,
        captainIgn,
        captainUid,
        whatsapp,
        players,
        slotNumber,
        amount: Number(tournament.entryFee),
        upiApp: isFree ? 'Free' : upiApp,
        utrNumber: isFree ? 'FREE-ENTRY' : utrNumber,
        screenshotUrl,
        paymentStatus: isFree ? 'Free' : 'Pending',
        rejectionReason: '',
        payoutUpi,
        createdAt: new Date().toISOString(),
        verifiedAt: isFree ? new Date().toISOString() : ''
      };

      db.registrations.unshift(newReg);

      // Auto-mark Filling Fast if >= 75% filled
      const updatedCount = counts.filledSlots + 1;
      if (updatedCount >= Math.ceil(tournament.maxSlots * 0.75) && tournament.status === 'Open') {
        tournament.status = 'Filling Fast';
      }

      writeDb(db);
      return sendJson(res, 201, {
        ok: true,
        registration: {
          id: newReg.id,
          slotNumber: newReg.slotNumber,
          paymentStatus: newReg.paymentStatus,
          tournamentTitle: tournament.title
        }
      });
    }

    // Public API: Resubmit rejected payment proof
    const resubmitMatch = pathname.match(/^\/api\/registrations\/([^/]+)\/resubmit$/);
    if (method === 'POST' && resubmitMatch) {
      const regId = decodeURIComponent(resubmitMatch[1]);
      const body = await readJsonBody(req);
      const db = readDb();
      const reg = db.registrations.find((r) => r.id === regId);
      if (!reg) return sendError(res, 404, 'Registration not found.');
      if (reg.paymentStatus !== 'Rejected') {
        return sendError(res, 400, 'Only rejected registrations can resubmit payment proof.');
      }
      if (String(body.captainUid || '').trim() !== reg.captainUid) {
        return sendError(res, 403, 'Captain Free Fire UID verification failed.');
      }
      const utrNumber = String(body.utrNumber || '').trim().toUpperCase();
      if (utrNumber && !/^[A-Z0-9]{8,22}$/.test(utrNumber)) {
        return sendError(res, 400, 'Please enter a valid 8-22 character UPI UTR / Ref ID.');
      }
      const dupUtr = utrNumber && db.registrations.find(
        (r) => r.id !== reg.id && r.utrNumber && r.utrNumber.toUpperCase() === utrNumber && r.paymentStatus !== 'Rejected'
      );
      if (dupUtr) {
        return sendError(res, 409, `UTR ${utrNumber} is already used by another registration.`);
      }
      if (body.screenshotDataUrl) {
        try {
          reg.screenshotUrl = saveScreenshotFromDataUrl(body.screenshotDataUrl, reg.id);
        } catch (err) {
          return sendError(res, 400, err.message);
        }
      }
      reg.utrNumber = utrNumber;
      reg.upiApp = String(body.upiApp || reg.upiApp || 'GPay').trim();
      reg.paymentStatus = 'Pending';
      reg.rejectionReason = '';
      writeDb(db);
      return sendJson(res, 200, { ok: true, registration: reg });
    }

    // Admin API: Login
    if (method === 'POST' && pathname === '/api/admin/login') {
      const body = await readJsonBody(req);
      const db = readDb();
      const password = String(body.password || '');
      if (!verifyPassword(password, db.settings.adminPasswordHash)) {
        return sendError(res, 401, 'Invalid admin password.');
      }
      const token = crypto.randomBytes(24).toString('hex');
      ADMIN_SESSIONS.set(token, { expiresAt: Date.now() + SESSION_TTL_MS });
      return sendJson(res, 200, { ok: true, token });
    }

    if (method === 'POST' && pathname === '/api/admin/logout') {
      const token = getBearerToken(req);
      if (token) ADMIN_SESSIONS.delete(token);
      return sendJson(res, 200, { ok: true });
    }

    // Admin API: Dashboard data
    if (method === 'GET' && pathname === '/api/admin/dashboard') {
      if (!requireAdmin(req, res)) return;
      const db = readDb();
      const tournaments = db.tournaments.map((t) => ({
        ...t,
        ...getTournamentSlotCounts(db, t.id)
      }));

      const verifiedRevenue = db.registrations
        .filter((r) => r.paymentStatus === 'Verified')
        .reduce((sum, r) => sum + Number(r.amount || 0), 0);
      const pendingRevenue = db.registrations
        .filter((r) => r.paymentStatus === 'Pending')
        .reduce((sum, r) => sum + Number(r.amount || 0), 0);
      const pendingVerifications = db.registrations.filter((r) => r.paymentStatus === 'Pending').length;
      const pendingPayouts = db.payouts.filter((p) => p.status === 'Pending').length;
      const totalPaidOut = db.payouts
        .filter((p) => p.status === 'Paid')
        .reduce((sum, p) => sum + Number(p.amount || 0), 0);

      return sendJson(res, 200, {
        ok: true,
        kpis: {
          verifiedRevenue,
          pendingRevenue,
          pendingVerifications,
          totalRegistrations: db.registrations.length,
          activeTournaments: tournaments.filter((t) => ['Open', 'Filling Fast', 'Live'].includes(t.status)).length,
          pendingPayouts,
          totalPaidOut
        },
        settings: sanitizePublicSettings(db.settings),
        tournaments,
        registrations: db.registrations,
        payouts: db.payouts
      });
    }

    // Admin API: Create tournament
    if (method === 'POST' && pathname === '/api/admin/tournaments') {
      if (!requireAdmin(req, res)) return;
      const body = await readJsonBody(req);
      const db = readDb();

      const title = String(body.title || '').trim();
      if (!title) return sendError(res, 400, 'Tournament title is required.');

      const existingIds = new Set(db.tournaments.map((t) => t.id));
      const id = generateId('FF-2026', existingIds);
      const tournamentUpiId = String(body.upiId || '').trim();
      if (body.upiQrDataUrl && !/^[\w.\-]+@[\w.\-]+$/.test(tournamentUpiId)) {
        return sendError(res, 400, 'Enter a valid UPI ID that matches this tournament QR.');
      }
      let upiQrImageUrl = '';
      if (body.upiQrDataUrl) {
        try {
          upiQrImageUrl = saveScreenshotFromDataUrl(body.upiQrDataUrl, 'tourney-qr');
        } catch (err) {
          return sendError(res, 400, err.message);
        }
      }

      const newTournament = {
        id,
        title,
        mode: String(body.mode || 'Squad'),
        map: String(body.map || 'Bermuda'),
        perspective: String(body.perspective || 'TPP'),
        entryFee: Math.max(0, Number(body.entryFee || 0)),
        prizePool: Math.max(0, Number(body.prizePool || 0)),
        perKillPrize: Math.max(0, Number(body.perKillPrize || 0)),
        prizeBreakdown: {
          first: Math.max(0, Number(body.prizeBreakdown?.first || 0)),
          second: Math.max(0, Number(body.prizeBreakdown?.second || 0)),
          third: Math.max(0, Number(body.prizeBreakdown?.third || 0)),
          mvp: Math.max(0, Number(body.prizeBreakdown?.mvp || 0))
        },
        maxSlots: Math.max(2, Number(body.maxSlots || 12)),
        startTime: body.startTime || new Date(Date.now() + 6 * 3600 * 1000).toISOString(),
        status: String(body.status || 'Open'),
        bannerTag: String(body.bannerTag || 'ESPORTS CUP').toUpperCase(),
        roomId: String(body.roomId || '').trim(),
        roomPassword: String(body.roomPassword || '').trim(),
        roomReleased: Boolean(body.roomReleased),
        upiQrImageUrl,
        upiId: upiQrImageUrl ? tournamentUpiId : '',
        rules: Array.isArray(body.rules) && body.rules.length
          ? body.rules.map((r) => String(r).trim()).filter(Boolean)
          : ['Mobile only. No emulators or hacks.', 'Join custom room 15 minutes before start time.'],
        results: [],
        createdAt: new Date().toISOString()
      };

      db.tournaments.unshift(newTournament);
      writeDb(db);
      return sendJson(res, 201, { ok: true, tournament: newTournament });
    }

    // Admin API: Update tournament (including room ID / password / release / status)
    const tourneyMatch = pathname.match(/^\/api\/admin\/tournaments\/([^/]+)$/);
    if (method === 'PUT' && tourneyMatch) {
      if (!requireAdmin(req, res)) return;
      const tid = decodeURIComponent(tourneyMatch[1]);
      const body = await readJsonBody(req);
      const db = readDb();
      const t = db.tournaments.find((item) => item.id === tid);
      if (!t) return sendError(res, 404, 'Tournament not found.');

      if (body.useDefaultUpiQr) {
        t.upiQrImageUrl = '';
        t.upiId = '';
      }
      if (body.upiId !== undefined) {
        const tournamentUpiId = String(body.upiId).trim();
        if (!/^[\w.\-]+@[\w.\-]+$/.test(tournamentUpiId)) {
          return sendError(res, 400, 'Enter a valid UPI ID that matches this tournament QR.');
        }
        t.upiId = tournamentUpiId;
      }
      if (body.upiQrDataUrl) {
        if (!/^[\w.\-]+@[\w.\-]+$/.test(String(body.upiId || '').trim())) {
          return sendError(res, 400, 'Enter a valid UPI ID that matches this tournament QR.');
        }
        try {
          t.upiQrImageUrl = saveScreenshotFromDataUrl(body.upiQrDataUrl, 'tourney-qr');
        } catch (err) {
          return sendError(res, 400, err.message);
        }
      }

      const updatable = [
        'title', 'mode', 'map', 'perspective', 'startTime', 'status', 'bannerTag',
        'roomId', 'roomPassword'
      ];
      for (const field of updatable) {
        if (body[field] !== undefined) t[field] = String(body[field]).trim();
      }
      if (body.entryFee !== undefined) t.entryFee = Math.max(0, Number(body.entryFee));
      if (body.prizePool !== undefined) t.prizePool = Math.max(0, Number(body.prizePool));
      if (body.perKillPrize !== undefined) t.perKillPrize = Math.max(0, Number(body.perKillPrize));
      if (body.maxSlots !== undefined) t.maxSlots = Math.max(2, Number(body.maxSlots));
      if (body.roomReleased !== undefined) t.roomReleased = Boolean(body.roomReleased);
      if (body.prizeBreakdown) {
        t.prizeBreakdown = {
          first: Math.max(0, Number(body.prizeBreakdown.first || 0)),
          second: Math.max(0, Number(body.prizeBreakdown.second || 0)),
          third: Math.max(0, Number(body.prizeBreakdown.third || 0)),
          mvp: Math.max(0, Number(body.prizeBreakdown.mvp || 0))
        };
      }
      if (Array.isArray(body.rules)) {
        t.rules = body.rules.map((r) => String(r).trim()).filter(Boolean);
      }

      writeDb(db);
      return sendJson(res, 200, { ok: true, tournament: t });
    }

    if (method === 'DELETE' && tourneyMatch) {
      if (!requireAdmin(req, res)) return;
      const tid = decodeURIComponent(tourneyMatch[1]);
      const db = readDb();
      const idx = db.tournaments.findIndex((item) => item.id === tid);
      if (idx === -1) return sendError(res, 404, 'Tournament not found.');
      db.tournaments.splice(idx, 1);
      writeDb(db);
      return sendJson(res, 200, { ok: true });
    }

    // Admin API: Publish results & auto-create prize payouts
    const resultsMatch = pathname.match(/^\/api\/admin\/tournaments\/([^/]+)\/results$/);
    if (method === 'POST' && resultsMatch) {
      if (!requireAdmin(req, res)) return;
      const tid = decodeURIComponent(resultsMatch[1]);
      const body = await readJsonBody(req);
      const db = readDb();
      const t = db.tournaments.find((item) => item.id === tid);
      if (!t) return sendError(res, 404, 'Tournament not found.');

      const results = Array.isArray(body.results) ? body.results : [];
      t.results = results
        .filter((r) => String(r.teamName || '').trim())
        .map((r, idx) => ({
          rank: Number(r.rank || idx + 1),
          teamName: String(r.teamName).trim(),
          kills: Math.max(0, Number(r.kills || 0)),
          booyah: Boolean(r.booyah || Number(r.rank || idx + 1) === 1),
          prizeWon: Math.max(0, Number(r.prizeWon || 0))
        }));
      t.status = 'Completed';

      // Create payout records for winners with prizeWon > 0 if not already present for this tournament+team
      const existingPayIds = new Set(db.payouts.map((p) => p.id));
      for (const r of t.results) {
        if (r.prizeWon <= 0) continue;
        const already = db.payouts.find(
          (p) => p.tournamentId === t.id && p.teamName.toLowerCase() === r.teamName.toLowerCase()
        );
        if (already) continue;
        const matchingReg = db.registrations.find(
          (reg) =>
            reg.tournamentId === t.id &&
            reg.paymentStatus !== 'Rejected' &&
            (reg.teamName.toLowerCase() === r.teamName.toLowerCase() ||
              reg.captainIgn.toLowerCase() === r.teamName.toLowerCase())
        );
        const payId = generateId('PAY', existingPayIds);
        existingPayIds.add(payId);
        db.payouts.unshift({
          id: payId,
          tournamentId: t.id,
          tournamentTitle: t.title,
          teamName: r.teamName,
          rank: r.rank,
          winnerUpi: matchingReg?.payoutUpi || 'Ask Captain on WhatsApp',
          amount: r.prizeWon,
          status: 'Pending',
          utrRef: '',
          paidAt: ''
        });
      }

      writeDb(db);
      return sendJson(res, 200, { ok: true, tournament: t });
    }

    // Admin API: Export tournament confirmed players CSV
    const exportMatch = pathname.match(/^\/api\/admin\/tournaments\/([^/]+)\/export$/);
    if (method === 'GET' && exportMatch) {
      if (!requireAdmin(req, res)) return;
      const tid = decodeURIComponent(exportMatch[1]);
      const db = readDb();
      const t = db.tournaments.find((item) => item.id === tid);
      if (!t) return sendError(res, 404, 'Tournament not found.');
      const regs = db.registrations.filter((r) => r.tournamentId === tid);

      const header = [
        'Reg ID', 'Slot', 'Team Name', 'Captain IGN', 'Captain UID', 'WhatsApp',
        'Roster', 'Payment Status', 'Amount INR', 'UPI App', 'UTR Number', 'Payout UPI'
      ];
      const rows = regs.map((r) => {
        const roster = (r.players || []).map((p) => `${p.ign} (${p.uid})`).join(' | ');
        return [
          r.id, r.slotNumber, r.teamName, r.captainIgn, r.captainUid, r.whatsapp,
          roster, r.paymentStatus, r.amount, r.upiApp, r.utrNumber, r.payoutUpi
        ].map(csvEscape).join(',');
      });

      const csv = [header.join(','), ...rows].join('\n');
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${tid}-squads.csv"`
      });
      return res.end(csv);
    }

    // Admin API: Verify or Reject UPI Payment
    const verifyMatch = pathname.match(/^\/api\/admin\/registrations\/([^/]+)\/verify$/);
    if (method === 'PUT' && verifyMatch) {
      if (!requireAdmin(req, res)) return;
      const regId = decodeURIComponent(verifyMatch[1]);
      const body = await readJsonBody(req);
      const db = readDb();
      const reg = db.registrations.find((r) => r.id === regId);
      if (!reg) return sendError(res, 404, 'Registration not found.');

      const status = body.status;
      if (!['Verified', 'Rejected', 'Pending'].includes(status)) {
        return sendError(res, 400, 'Invalid payment status.');
      }

      reg.paymentStatus = status;
      reg.rejectionReason = status === 'Rejected' ? String(body.reason || 'Payment proof could not be verified.').trim() : '';
      reg.verifiedAt = status === 'Verified' ? new Date().toISOString() : '';

      writeDb(db);
      return sendJson(res, 200, { ok: true, registration: reg });
    }

    // Admin API: Delete registration
    const delRegMatch = pathname.match(/^\/api\/admin\/registrations\/([^/]+)$/);
    if (method === 'DELETE' && delRegMatch) {
      if (!requireAdmin(req, res)) return;
      const regId = decodeURIComponent(delRegMatch[1]);
      const db = readDb();
      const idx = db.registrations.findIndex((r) => r.id === regId);
      if (idx === -1) return sendError(res, 404, 'Registration not found.');
      db.registrations.splice(idx, 1);
      writeDb(db);
      return sendJson(res, 200, { ok: true });
    }

    // Admin API: Mark payout paid
    const payoutMatch = pathname.match(/^\/api\/admin\/payouts\/([^/]+)$/);
    if (method === 'PUT' && payoutMatch) {
      if (!requireAdmin(req, res)) return;
      const payId = decodeURIComponent(payoutMatch[1]);
      const body = await readJsonBody(req);
      const db = readDb();
      const p = db.payouts.find((item) => item.id === payId);
      if (!p) return sendError(res, 404, 'Payout record not found.');

      if (body.winnerUpi !== undefined) p.winnerUpi = String(body.winnerUpi).trim();
      if (body.status === 'Paid') {
        p.status = 'Paid';
        p.utrRef = String(body.utrRef || '').trim();
        p.paidAt = new Date().toISOString();
      } else if (body.status === 'Pending') {
        p.status = 'Pending';
        p.utrRef = '';
        p.paidAt = '';
      }
      writeDb(db);
      return sendJson(res, 200, { ok: true, payout: p });
    }

    // Admin API: Update settings
    if (method === 'PUT' && pathname === '/api/admin/settings') {
      if (!requireAdmin(req, res)) return;
      const body = await readJsonBody(req);
      const db = readDb();

      if (body.siteName !== undefined) db.settings.siteName = String(body.siteName).trim() || 'BOOYAH ARENA';
      if (body.upiId !== undefined) {
        const upi = String(body.upiId).trim();
        if (!/^[\w.\-]+@[\w.\-]+$/.test(upi)) {
          return sendError(res, 400, 'Please enter a valid UPI ID (e.g. name@okaxis).');
        }
        db.settings.upiId = upi;
      }
      if (body.upiMerchantName !== undefined) db.settings.upiMerchantName = String(body.upiMerchantName).trim();
      if (body.resetUpiQr) db.settings.upiQrImageUrl = '';
      if (body.upiQrDataUrl !== undefined) {
        try {
          db.settings.upiQrImageUrl = saveScreenshotFromDataUrl(body.upiQrDataUrl, 'upi-qr');
        } catch (err) {
          return sendError(res, 400, err.message);
        }
      }
      for (const key of ['supportWhatsapp', 'supportWhatsapp2', 'supportWhatsapp3']) {
        if (body[key] === undefined) continue;
        const number = String(body[key]).trim();
        if (number && !/^\+?[\d\s().-]{8,20}$/.test(number)) {
          const numberIndex = key === 'supportWhatsapp' ? '1' : key.slice(-1);
          return sendError(res, 400, `Please enter a valid Support WhatsApp Number (${numberIndex}).`);
        }
        db.settings[key] = number;
      }
      if (body.discordUrl !== undefined) db.settings.discordUrl = String(body.discordUrl).trim();
      if (body.whatsappGroupUrl !== undefined) {
        const groupUrl = String(body.whatsappGroupUrl).trim();
        if (groupUrl) {
          try {
            const parsed = new URL(groupUrl);
            if (parsed.protocol !== 'https:' || parsed.hostname !== 'chat.whatsapp.com') throw new Error('invalid URL');
          } catch {
            return sendError(res, 400, 'Please enter a valid WhatsApp group invite URL.');
          }
        }
        db.settings.whatsappGroupUrl = groupUrl;
      }
      if (body.announcement !== undefined) db.settings.announcement = String(body.announcement).trim();

      if (body.newAdminPassword) {
        const np = String(body.newAdminPassword);
        if (np.length < 6) return sendError(res, 400, 'New password must be at least 6 characters.');
        db.settings.adminPasswordHash = hashPassword(np);
      }

      writeDb(db);
      return sendJson(res, 200, { ok: true, settings: sanitizePublicSettings(db.settings) });
    }

    // Uploaded payment screenshots
    if (method === 'GET' && pathname.startsWith('/uploads/')) {
      const rel = pathname.slice('/uploads/'.length);
      return serveStaticFile(res, UPLOADS_DIR, rel);
    }

    // Static pages
    if (method === 'GET') {
      if (pathname === '/' || pathname === '/index.html') {
        return serveStaticFile(res, PUBLIC_DIR, 'index.html');
      }
      if (pathname === '/admin' || pathname === '/admin.html') {
        return serveStaticFile(res, PUBLIC_DIR, 'admin.html');
      }
      const rel = pathname.replace(/^\/+/, '');
      return serveStaticFile(res, PUBLIC_DIR, rel);
    }

    return sendError(res, 404, 'Endpoint not found.');
  } catch (err) {
    console.error('Server error:', err);
    return sendError(res, 500, err.message || 'Internal server error.');
  }
}

const server = http.createServer(handleRequest);

if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => {
    readDb();
    console.log(`FF Tournament server running on port ${PORT}`);
  });
}

module.exports = { server, handleRequest };
