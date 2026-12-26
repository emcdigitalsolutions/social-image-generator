'use strict';

// Utenti della dashboard: amministratori e collaboratori con clienti assegnati.
// Solo chi NON è collaboratore può gestirli (la guardia centrale già blocca
// i collaboratori; qui c'è un secondo controllo per sicurezza).

const express = require('express');
const bcrypt = require('bcryptjs');
const { getDb } = require('../../lib/db');
const { authMiddleware } = require('../../lib/auth');
const access = require('../../lib/access');
const audit = require('../../lib/audit');

const router = express.Router();
router.use(authMiddleware);
router.use((req, res, next) => {
  if (access.eCollaboratore(req.user)) return res.status(403).json({ error: 'Non hai accesso a questa funzione' });
  next();
});

const RUOLI = ['admin', 'editor'];
const PASSWORD_MIN = 10;
const emailValida = (e) => !e || (typeof e === 'string' && e.length <= 190 && /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(e));

function elenco() {
  const db = getDb();
  const users = db.prepare(`SELECT id, username, display_name, email, role, status, created_at, last_login_at
    FROM users ORDER BY role = 'admin' DESC, username`).all();
  return users.map(u => ({ ...u, client_ids: access.clientiDi(u.id) }));
}

function impostaClienti(db, userId, clientIds) {
  const validi = new Set(db.prepare('SELECT id FROM clients').all().map(r => r.id));
  const ids = [...new Set((clientIds || []).map(String))].filter(id => validi.has(id));
  db.prepare('DELETE FROM user_clients WHERE user_id = ?').run(userId);
  for (const id of ids) access.assegnaCliente(userId, id);
  return ids;
}

router.get('/', (req, res) => {
  res.json({ users: elenco() });
});

router.post('/', (req, res) => {
  const db = getDb();
  const { username, display_name, email, password, role, client_ids } = req.body || {};
  if (!emailValida(email)) return res.status(400).json({ error: 'Email non valida' });
  const u = String(username || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(u)) return res.status(400).json({ error: 'Nome utente: 3-32 caratteri tra lettere minuscole, numeri, punto, trattino' });
  if (!password || String(password).length < PASSWORD_MIN) return res.status(400).json({ error: `La password deve avere almeno ${PASSWORD_MIN} caratteri` });
  const r = role || 'editor';
  if (!RUOLI.includes(r)) return res.status(400).json({ error: 'Ruolo non valido' });
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(u)) return res.status(409).json({ error: 'Nome utente già usato' });

  const info = db.prepare('INSERT INTO users (username, password_hash, display_name, role, email) VALUES (?, ?, ?, ?, ?)')
    .run(u, bcrypt.hashSync(String(password), 10), (display_name || '').trim() || u, r, email || null);
  const ids = r === 'editor' ? impostaClienti(db, info.lastInsertRowid, client_ids) : [];
  audit.logFromReq(req, { action: 'user.created', entity_type: 'user', entity_id: String(info.lastInsertRowid), details: { username: u, role: r, client_ids: ids } });
  res.status(201).json({ user: elenco().find(x => x.id === info.lastInsertRowid) });
});

router.put('/:id', (req, res) => {
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'Utente non trovato' });
  const { display_name, email, password, status, client_ids } = req.body || {};
  if (!emailValida(email)) return res.status(400).json({ error: 'Email non valida' });
  const self = String(user.id) === String(req.user.id);

  if (display_name !== undefined) db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(String(display_name).trim() || user.username, user.id);
  if (email !== undefined) db.prepare('UPDATE users SET email = ? WHERE id = ?').run(email || null, user.id);
  if (password !== undefined && password !== '') {
    if (String(password).length < PASSWORD_MIN) return res.status(400).json({ error: `La password deve avere almeno ${PASSWORD_MIN} caratteri` });
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(String(password), 10), user.id);
  }
  if (status !== undefined) {
    if (!['active', 'disabled'].includes(status)) return res.status(400).json({ error: 'Stato non valido' });
    if (self && status === 'disabled') return res.status(400).json({ error: 'Non puoi disattivare te stesso' });
    db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, user.id);
  }
  let ids;
  if (client_ids !== undefined && user.role === 'editor') ids = impostaClienti(db, user.id, client_ids);

  audit.logFromReq(req, { action: 'user.updated', entity_type: 'user', entity_id: String(user.id), details: { username: user.username, status, client_ids: ids, password_changed: !!password, email_changed: email !== undefined } });
  res.json({ user: elenco().find(x => x.id === user.id) });
});

module.exports = router;
