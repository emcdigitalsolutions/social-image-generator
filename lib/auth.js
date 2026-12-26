const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { getDb } = require('./db');

const JWT_SECRET = process.env.JWT_SECRET || 'dashboard-dev-secret';
const TOKEN_EXPIRY = '24h';

function seedUsers() {
  const usersStr = process.env.DASHBOARD_USERS;
  if (!usersStr) return;

  const db = getDb();
  const upsert = db.prepare(`
    INSERT INTO users (username, password_hash, display_name, role)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(username) DO UPDATE SET password_hash = excluded.password_hash
  `);

  const pairs = usersStr.split(',');
  for (const pair of pairs) {
    const [username, password] = pair.trim().split(':');
    if (!username || !password) continue;
    const hash = bcrypt.hashSync(password, 10);
    const role = username === 'admin' ? 'admin' : 'operator';
    const displayName = username.charAt(0).toUpperCase() + username.slice(1);
    upsert.run(username, hash, displayName, role);
    console.log(`[auth] User seeded: ${username} (${role})`);
  }
}

/** Primo passaggio: utente con password giusta e attivo, altrimenti null. */
function verificaCredenziali(username, password) {
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user) return null;
  if (user.status === 'disabled') return null;
  if (!bcrypt.compareSync(password, user.password_hash)) return null;
  return user;
}

/** Utente attivo per id (secondo passaggio). */
function utenteAttivo(id) {
  const user = getDb().prepare('SELECT * FROM users WHERE id = ?').get(id);
  return user && user.status !== 'disabled' ? user : null;
}

/** Accesso completato: registra l'ultimo accesso e firma il token. */
function apriSessione(user) {
  const db = getDb();
  try { db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").run(user.id); } catch (_) { /* colonna assente su DB vecchi */ }

  const token = jwt.sign(
    { id: user.id, username: user.username, role: user.role, display_name: user.display_name },
    JWT_SECRET,
    { expiresIn: TOKEN_EXPIRY }
  );

  return { token, user: { id: user.id, username: user.username, display_name: user.display_name, role: user.role } };
}

function verifyToken(token) {
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch {
    return null;
  }
}

function authMiddleware(req, res, next) {
  // Accetta sia header Bearer (chiamate API client-side via apiFetch) che
  // cookie dashboard_token (apertura diretta in browser, es. download PDF
  // via window.open). Stesso JWT, due trasporti diversi.
  let token = null;
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    token = header.slice(7);
  } else if (req.cookies && req.cookies.dashboard_token) {
    token = req.cookies.dashboard_token;
  }
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const payload = verifyToken(token);
  if (!payload) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
  req.user = payload;
  next();
}

function pageAuthMiddleware(req, res, next) {
  // For page routes, check cookie or redirect to login
  const token = req.cookies && req.cookies.dashboard_token;
  if (!token) {
    return res.redirect('/dashboard/login');
  }
  const payload = verifyToken(token);
  if (!payload) {
    return res.redirect('/dashboard/login');
  }
  // Refresh del cookie ad ogni page load: fissa eventuali flag legacy
  // (es. SameSite=Strict che blocca i target=_blank su mobile) con la
  // policy attuale Lax. Idempotente: stesso valore, flag aggiornato.
  try {
    res.cookie('dashboard_token', token, {
      path: '/',
      maxAge: 24 * 60 * 60 * 1000,
      sameSite: 'lax',
      secure: req.protocol === 'https'
    });
  } catch (_) { /* cookie-parser potrebbe non esporre res.cookie in alcuni casi */ }
  req.user = payload;
  next();
}

module.exports = { seedUsers, verificaCredenziali, utenteAttivo, apriSessione, verifyToken, authMiddleware, pageAuthMiddleware };
