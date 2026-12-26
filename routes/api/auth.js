const express = require('express');
const { verificaCredenziali, utenteAttivo, apriSessione, authMiddleware } = require('../../lib/auth');
const due = require('../../lib/due-passaggi');
const audit = require('../../lib/audit');

const router = express.Router();

/** Registro delle attività: accessi riusciti e falliti, con l'indirizzo IP. */
const annota = (req, action, username) => audit.logFromReq(req, { action, entity_type: 'user', entity_id: null, details: { username } });

router.post('/login', async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }
  const nome = username.trim().toLowerCase().slice(0, 40);
  if (due.bloccato(nome, req.ip)) return res.status(429).json({ error: 'Troppi tentativi: riprova tra 15 minuti' });
  const user = verificaCredenziali(username, password);
  if (!user) {
    due.sbagliato(nome, req.ip);
    annota(req, 'auth.login_failed', nome);
    return res.status(401).json({ error: 'Credenziali non valide' });
  }
  due.riuscito(nome);
  if (due.attivo()) {
    try {
      return res.json({ serveCodice: true, verifica: await due.inviaCodice(user, req.ip) });
    } catch (err) {
      return res.status(err.stato || 500).json({ error: err.message });
    }
  }
  annota(req, 'auth.login', user.username);
  res.json(apriSessione(user));
});

// Secondo passaggio: { verifica, codice } → token
router.post('/login/codice', (req, res) => {
  const b = req.body || {};
  if (due.bloccato('', req.ip)) return res.status(429).json({ error: 'Troppi tentativi: riprova tra 15 minuti' });
  const id = due.verificaCodice(String(b.verifica || ''), String(b.codice || '').trim());
  const user = id && utenteAttivo(id);
  if (!user) {
    due.sbagliato('', req.ip);
    annota(req, 'auth.code_failed', null);
    return res.status(401).json({ error: 'Codice sbagliato o scaduto' });
  }
  annota(req, 'auth.login', user.username);
  res.json(apriSessione(user));
});

router.get('/me', authMiddleware, (req, res) => {
  res.json({ user: req.user });
});

module.exports = router;
