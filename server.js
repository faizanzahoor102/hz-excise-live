/**
 * HZ Excise and Taxation Consultancy — standalone deployable app.
 *
 * Public website + customer tracker + PIN-protected backend, one shared
 * SQLite database. Cases stay in the database permanently: nothing
 * auto-deletes or expires; delete happens only through an explicit,
 * PIN-gated backend delete with confirmation.
 *
 * Run:  npm install && npm start        (http://localhost:3000)
 * Env:  PORT, DB_PATH (default ./hz-excise.db), UPLOAD_DIR (default ./uploads)
 * Deploy: see README.md (Render free tier).
 */
'use strict';

const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const Database = require('better-sqlite3');

const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'hz-excise.db');
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ---------------------------------------------------------------- database
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );
  CREATE TABLE IF NOT EXISTS cases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_name TEXT NOT NULL,
    mobile TEXT NOT NULL,
    reg_no TEXT NOT NULL,
    app_id TEXT NOT NULL UNIQUE,
    date_issued TEXT NOT NULL,
    vehicle_type TEXT NOT NULL DEFAULT 'bike',
    seller_bio TEXT NOT NULL DEFAULT 'pending',
    purchaser_bio TEXT NOT NULL DEFAULT 'pending',
    seller_pic TEXT,
    purchaser_pic TEXT,
    inspection TEXT NOT NULL DEFAULT 'pending',
    approval TEXT NOT NULL DEFAULT 'pending',
    transfer TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_cases_app ON cases(app_id);
  CREATE INDEX IF NOT EXISTS idx_cases_reg ON cases(reg_no);
`);

// ------------------------------------------------------------- PIN (scrypt)
function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pin, salt, 64).toString('hex');
  return salt + ':' + hash;
}
function verifyPin(pin) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('pin_hash');
  if (!row || typeof pin !== 'string' || pin.length === 0) return false;
  const parts = row.value.split(':');
  if (parts.length !== 2) return false;
  const [salt, stored] = parts;
  const hash = crypto.scryptSync(pin, salt, 64).toString('hex');
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(stored, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function pinIsSet() {
  return !!db.prepare('SELECT value FROM settings WHERE key = ?').get('pin_hash');
}

// ------------------------------------------------------------------ helpers
const DEADLINE_DAYS = 29;

function deadlineOf(dateIssued) {
  const d = new Date(dateIssued + 'T00:00:00');
  d.setDate(d.getDate() + DEADLINE_DAYS);
  return d;
}
function daysLeftOf(dateIssued) {
  const ms = deadlineOf(dateIssued).getTime() - Date.now();
  return Math.ceil(ms / 86400000);
}
function publicCase(row) {
  // NEVER include the customer's mobile number in a public response.
  const daysLeft = daysLeftOf(row.date_issued);
  return {
    id: row.id,
    reg_no: row.reg_no,
    app_id: row.app_id,
    date_issued: row.date_issued,
    vehicle_type: row.vehicle_type,
    deadline: deadlineOf(row.date_issued).toISOString().slice(0, 10),
    days_left: daysLeft,
    seller_bio: row.seller_bio,
    purchaser_bio: row.purchaser_bio,
    seller_pic: !!row.seller_pic,
    purchaser_pic: !!row.purchaser_pic,
    inspection: row.inspection,
    approval: row.approval,
    transfer: row.transfer,
    created_at: row.created_at,
  };
}
function bucketOf(row) {
  if (row.transfer === 'done') return 'complete';
  if (daysLeftOf(row.date_issued) < 0) return 'overdue';
  if (daysLeftOf(row.date_issued) <= 7) return 'due_soon';
  if (row.seller_bio === 'uploaded' || row.purchaser_bio === 'uploaded') return 'verification_pending';
  return 'pending';
}
function fullCase(row) {
  return Object.assign({}, row, {
    deadline: deadlineOf(row.date_issued).toISOString().slice(0, 10),
    days_left: daysLeftOf(row.date_issued),
    bucket: bucketOf(row),
  });
}

// --------------------------------------------------------------------- app
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ------------------------------------------------------- public: track case
app.get('/api/track', (req, res) => {
  const q = (req.query.q || '').trim();
  if (!q) return res.status(400).json({ error: 'Application ID ya Registration Number likhein.' });
  const row = db.prepare(
    'SELECT * FROM cases WHERE app_id = ? COLLATE NOCASE OR reg_no = ? COLLATE NOCASE LIMIT 1'
  ).get(q, q);
  if (!row) return res.status(404).json({ error: 'Case nahi mila. Application ID ya Registration Number dobara check karein.' });
  res.json({ case: publicCase(row) });
});

// ------------------------------------------- public: upload biometric picture
const IMAGE_EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (_req, file, cb) => {
      cb(null, crypto.randomBytes(16).toString('hex') + (IMAGE_EXT[file.mimetype] || '.jpg'));
    },
  }),
  fileFilter: (_req, file, cb) => {
    if (IMAGE_EXT[file.mimetype]) cb(null, true);
    else cb(new Error('Sirf JPG, PNG ya WebP tasveer upload karein.'));
  },
  limits: { fileSize: 5 * 1024 * 1024 },
});
app.post('/api/upload/:id/:side', upload.single('picture'), (req, res) => {
  const side = req.params.side;
  if (side !== 'seller' && side !== 'purchaser') {
    if (req.file) fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: 'Side ghalat hai.' });
  }
  const row = db.prepare('SELECT * FROM cases WHERE id = ?').get(req.params.id);
  if (!row) {
    if (req.file) fs.unlinkSync(req.file.path);
    return res.status(404).json({ error: 'Case nahi mila.' });
  }
  if (!req.file) return res.status(400).json({ error: 'Koi tasveer nahi mili.' });
  const picCol = side + '_pic';
  const bioCol = side + '_bio';
  const old = row[picCol];
  if (old) { try { fs.unlinkSync(path.join(UPLOAD_DIR, old)); } catch (e) { /* already gone */ } }
  db.prepare(`UPDATE cases SET ${picCol} = ?, ${bioCol} = 'uploaded' WHERE id = ?`)
    .run(req.file.filename, row.id);
  res.json({ ok: true, status: 'uploaded', message: 'Tasveer mil gayi. Hamari team verify karegi.' });
});

// ------------------------------------------------- backend: PIN status/setup
app.get('/api/admin/pin-status', (_req, res) => res.json({ pinSet: pinIsSet() }));

app.post('/api/admin/set-pin', (req, res) => {
  const { pin, currentPin } = req.body || {};
  if (typeof pin !== 'string' || pin.length < 4) {
    return res.status(400).json({ error: 'PIN kam az kam 4 digits ka ho.' });
  }
  if (pinIsSet()) {
    if (!verifyPin(currentPin)) return res.status(401).json({ error: 'Maujooda PIN ghalat hai.' });
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('pin_hash', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(hashPin(pin));
  res.json({ ok: true });
});

app.post('/api/admin/verify-pin', (req, res) => {
  if (!verifyPin((req.body || {}).pin)) return res.status(401).json({ error: 'PIN ghalat hai.' });
  res.json({ ok: true });
});

// Every backend action below re-verifies the PIN from the x-pin header.
function requirePin(req, res, next) {
  if (!pinIsSet()) return res.status(403).json({ error: 'PIN abhi set nahi hua.' });
  if (!verifyPin(req.header('x-pin'))) return res.status(401).json({ error: 'PIN ghalat hai.' });
  next();
}

// ------------------------------------------------------- backend: add a case
app.post('/api/admin/cases', requirePin, (req, res) => {
  const { customer_name, mobile, reg_no, app_id, date_issued, vehicle_type } = req.body || {};
  if (!customer_name || !mobile || !reg_no || !app_id || !date_issued) {
    return res.status(400).json({ error: 'Saare fields zaroori hain: naam, mobile, registration number, Application ID, date.' });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date_issued)) {
    return res.status(400).json({ error: 'Date YYYY-MM-DD format mein ho.' });
  }
  try {
    const info = db.prepare(
      `INSERT INTO cases (customer_name, mobile, reg_no, app_id, date_issued, vehicle_type, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(customer_name.trim(), mobile.trim(), reg_no.trim().toUpperCase(), app_id.trim(),
      date_issued, vehicle_type === 'car' ? 'car' : 'bike', new Date().toISOString());
    const row = db.prepare('SELECT * FROM cases WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ case: fullCase(row) });
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'Is Application ID ka case pehle se mojood hai.' });
    }
    res.status(500).json({ error: 'Case save nahi ho saka.' });
  }
});

// ------------------------------------------------- backend: list/search cases
app.get('/api/admin/cases', requirePin, (req, res) => {
  const q = (req.query.q || '').trim();
  const filter = (req.query.filter || 'all').trim();
  let rows;
  if (q) {
    const like = '%' + q + '%';
    rows = db.prepare(
      `SELECT * FROM cases WHERE customer_name LIKE ? OR mobile LIKE ? OR reg_no LIKE ? OR app_id LIKE ?
       ORDER BY id DESC`
    ).all(like, like, like, like);
  } else {
    rows = db.prepare('SELECT * FROM cases ORDER BY id DESC').all();
  }
  const full = rows.map(fullCase);
  const list = filter === 'all' ? full : full.filter((c) => c.bucket === filter);
  res.json({ cases: list, counts: {
    all: full.length,
    pending: full.filter((c) => c.bucket === 'pending').length,
    verification_pending: full.filter((c) => c.bucket === 'verification_pending').length,
    due_soon: full.filter((c) => c.bucket === 'due_soon').length,
    overdue: full.filter((c) => c.bucket === 'overdue').length,
    complete: full.filter((c) => c.bucket === 'complete').length,
  }});
});

// ------------------------------------------- backend: verify biometric (Done)
app.post('/api/admin/verify-biometric', requirePin, (req, res) => {
  const { id, side } = req.body || {};
  if (side !== 'seller' && side !== 'purchaser') return res.status(400).json({ error: 'Side ghalat hai.' });
  const row = db.prepare('SELECT * FROM cases WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'Case nahi mila.' });
  const bioCol = side + '_bio';
  if (row[bioCol] !== 'uploaded') {
    return res.status(400).json({ error: 'Pehle customer ki tasveer upload honi chahiye, phir verify ho sakta hai.' });
  }
  db.prepare(`UPDATE cases SET ${bioCol} = 'done' WHERE id = ?`).run(id);
  res.json({ ok: true, case: fullCase(db.prepare('SELECT * FROM cases WHERE id = ?').get(id)) });
});

// ---------------------------------- backend: stage update (strict order gate)
app.post('/api/admin/stage', requirePin, (req, res) => {
  const { id, stage } = req.body || {};
  if (!['inspection', 'approval', 'transfer'].includes(stage)) {
    return res.status(400).json({ error: 'Stage ghalat hai.' });
  }
  const row = db.prepare('SELECT * FROM cases WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'Case nahi mila.' });
  if (stage === 'inspection' && !(row.seller_bio === 'done' && row.purchaser_bio === 'done')) {
    return res.status(400).json({ error: 'Inspection se pehle seller aur purchaser dono ki biometric Done honi chahiye.' });
  }
  if (stage === 'approval' && row.inspection !== 'done') {
    return res.status(400).json({ error: 'Approval se pehle Inspection Done honi chahiye.' });
  }
  if (stage === 'transfer' && row.approval !== 'done') {
    return res.status(400).json({ error: 'Transfer se pehle Approval Done honi chahiye.' });
  }
  db.prepare(`UPDATE cases SET ${stage} = 'done' WHERE id = ?`).run(id);
  res.json({ ok: true, case: fullCase(db.prepare('SELECT * FROM cases WHERE id = ?').get(id)) });
});

// ----------------------------------------- backend: delete (explicit, PIN'd)
app.post('/api/admin/delete', requirePin, (req, res) => {
  const { id } = req.body || {};
  const row = db.prepare('SELECT * FROM cases WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'Case nahi mila.' });
  for (const f of [row.seller_pic, row.purchaser_pic]) {
    if (f) { try { fs.unlinkSync(path.join(UPLOAD_DIR, f)); } catch (e) { /* already gone */ } }
  }
  db.prepare('DELETE FROM cases WHERE id = ?').run(id);
  res.json({ ok: true });
});

// --------------------------------- backend: view an uploaded picture (PIN'd)
app.get('/api/picture/:file', requirePin, (req, res) => {
  const file = req.params.file;
  if (!file || file.includes('/') || file.includes('\\') || file.includes('..')) {
    return res.status(400).json({ error: 'Ghalat file.' });
  }
  const full = path.join(UPLOAD_DIR, file);
  if (!fs.existsSync(full)) return res.status(404).json({ error: 'Tasveer nahi mili.' });
  res.sendFile(full);
});

// ------------------------------------------------------------------ fallback
app.get('/', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

// ------------------------------------------------------------- error handler
app.use((err, _req, res, _next) => {
  if (err && err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'Tasveer 5MB se bari nahi ho sakti.' });
  if (err) return res.status(400).json({ error: err.message || 'Kuch ghalat ho gaya.' });
  res.status(500).json({ error: 'Server error.' });
});

app.listen(PORT, () => {
  console.log('HZ Excise and Taxation Consultancy — live on port ' + PORT);
  console.log('Database: ' + DB_PATH);
});
