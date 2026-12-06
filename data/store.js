const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname);
const DB_PATH = path.join(DATA_DIR, 'db.json');
const UPLOADS_DIR = process.env.UPLOADS_DIR
  ? path.resolve(process.env.UPLOADS_DIR)
  : path.join(__dirname, '..', 'uploads');

function ensureDirs() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, originalHash] = stored.split(':');
  const candidate = crypto.scryptSync(String(password), salt, 64);
  const original = Buffer.from(originalHash, 'hex');
  if (candidate.length !== original.length) return false;
  return crypto.timingSafeEqual(candidate, original);
}

function createInitialData() {
  const initialPassword = process.env.ADMIN_PASSWORD || 'admin123';
  const initialUpi = process.env.ADMIN_UPI_ID || 'arpitsharma2103-1@oksbi';
  const initialSite = process.env.SITE_NAME || 'BOOYAH ARENA';

  return {
    settings: {
      siteName: initialSite,
      tagline: 'Free Fire Esports Tournaments',
      upiId: initialUpi,
      upiMerchantName: `${initialSite} Esports`,
      upiQrImageUrl: '',
      supportWhatsapp: '+91 98765 43210',
      supportWhatsapp2: '',
      supportWhatsapp3: '',
      whatsappGroupUrl: 'https://chat.whatsapp.com/LYuuRUJbuatBNWXz4ojpJh',
      discordUrl: '',
      announcement: '🔥 Daily Free Fire Custom Rooms — Pay via UPI & get your Room ID in My Pass!',
      adminPasswordHash: hashPassword(initialPassword)
    },
    tournaments: [],
    registrations: [],
    payouts: []
  };
}

function readDb() {
  ensureDirs();
  if (!fs.existsSync(DB_PATH)) {
    const initial = createInitialData();
    writeDb(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    const initial = createInitialData();
    writeDb(initial);
    return initial;
  }
}

function writeDb(data) {
  ensureDirs();
  const tmpPath = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, DB_PATH);
}

function saveScreenshotFromDataUrl(dataUrl, regId) {
  if (!dataUrl || typeof dataUrl !== 'string') return '';
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new Error('Invalid screenshot format. Please upload PNG, JPG, or WEBP.');
  }
  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > 2.5 * 1024 * 1024) {
    throw new Error('Screenshot size exceeds 2.5 MB limit.');
  }
  ensureDirs();
  const filename = `${regId}-${Date.now()}.${ext}`;
  const fullPath = path.join(UPLOADS_DIR, filename);
  fs.writeFileSync(fullPath, buffer);
  return `/uploads/${filename}`;
}

module.exports = {
  readDb,
  writeDb,
  hashPassword,
  verifyPassword,
  saveScreenshotFromDataUrl,
  UPLOADS_DIR
};
