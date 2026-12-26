'use strict';

/**
 * Accesso dei collaboratori (ruolo 'editor') a una parte dei clienti.
 *
 * - 'admin' e 'operator' vedono tutto, come prima.
 * - 'editor' vede SOLO i clienti in user_clients (più quelli che crea lui).
 *   Non vede impostazioni, log, audit, template piani, panoramica insights
 *   multi-cliente né i token/chiavi dei clienti.
 *
 * Il controllo è centrale e "chiuso per default": ogni rotta API che un
 * collaboratore può chiamare è elencata in REGOLE_API con il modo per risalire
 * al cliente. Una rotta non elencata risponde 403 al collaboratore, così una
 * rotta nuova non diventa accessibile per sbaglio.
 */

const { getDb } = require('./db');
const { verifyToken } = require('./auth');
const { CAMPI_TOKEN } = require('./token');

const RUOLO_COLLABORATORE = 'editor';
const CAMPI_SEGRETI = new Set(CAMPI_TOKEN);

/** Il ruolo si legge dal DB quando c'è l'id: un token di 24h non deve "ricordare" un ruolo cambiato. */
function eCollaboratore(user) {
  if (!user) return false;
  if (user.id != null) {
    const r = getDb().prepare('SELECT role FROM users WHERE id = ?').get(user.id);
    if (r) return r.role === RUOLO_COLLABORATORE;
  }
  return user.role === RUOLO_COLLABORATORE;
}

/** Id dei clienti assegnati all'utente (solo per i collaboratori ha senso). */
function clientiDi(userId) {
  return getDb().prepare('SELECT client_id FROM user_clients WHERE user_id = ?').all(userId).map(r => r.client_id);
}

function puoVedereCliente(user, clientId) {
  if (!eCollaboratore(user)) return true;
  if (!clientId) return false;
  return !!getDb().prepare('SELECT 1 FROM user_clients WHERE user_id = ? AND client_id = ?').get(user.id, clientId);
}

function assegnaCliente(userId, clientId) {
  getDb().prepare('INSERT OR IGNORE INTO user_clients (user_id, client_id) VALUES (?, ?)').run(userId, clientId);
}

/** Toglie token e chiavi da un oggetto/array (copia profonda, limite di profondità). */
function senzaSegreti(valore, profondita = 0) {
  if (profondita > 8 || valore === null || typeof valore !== 'object') return valore;
  if (valore instanceof Date || Buffer.isBuffer(valore)) return valore;
  if (Array.isArray(valore)) return valore.map(v => senzaSegreti(v, profondita + 1));
  const out = {};
  for (const [k, v] of Object.entries(valore)) {
    if (CAMPI_SEGRETI.has(k)) { out[k] = v ? '••••••' : v; continue; }
    out[k] = senzaSegreti(v, profondita + 1);
  }
  return out;
}

// ── Risalire al cliente ──────────────────────────────────────────────────────

const q = (sql) => (id) => {
  if (!id || typeof id !== 'string') return null;
  const r = getDb().prepare(sql).get(id);
  return r ? r.client_id : null;
};
const daPiano = q('SELECT client_id FROM editorial_plans WHERE id = ?');
const daPost = q('SELECT client_id FROM posts WHERE id = ?');
const daSchedule = q('SELECT client_id FROM schedules WHERE id = ?');
const daQuestionario = q('SELECT client_id FROM questionnaires WHERE id = ?');
const daLinkInsights = q('SELECT client_id FROM insights_share_links WHERE id = ?');
const daApprovazione = q(`SELECT p.client_id FROM monthly_approvals a
  JOIN editorial_plans p ON p.id = a.editorial_plan_id WHERE a.id = ?`);

const LIBERO = Symbol('libero');
const listaPost = (ids) => (Array.isArray(ids) && ids.length ? ids.map(id => daPost(String(id))) : [null]);

/**
 * [metodi | '*', regex sul path dopo /dashboard/api, (match, req) => LIBERO | [clientId...]]
 * La prima regola che combacia decide. Un clientId null = negato.
 */
const REGOLE_API = [
  ['POST', /^\/auth\/login(\/codice)?$/, () => LIBERO],
  ['GET', /^\/auth\/me$/, () => LIBERO],

  // Clienti: lista filtrata nel gestore, creazione assegnata a chi crea
  ['GET', /^\/clients\/?$/, () => LIBERO],
  ['POST', /^\/clients\/?$/, () => LIBERO],
  ['*', /^\/clients\/_admin(\/|$)/, () => [null]],
  ['*', /^\/clients\/([^/]+)(\/.*)?$/, (m) => [decodeURIComponent(m[1])]],

  // Questionari
  ['GET', /^\/questionnaires\/config\/sectors$/, () => LIBERO],
  ['POST', /^\/questionnaires\/?$/, (m, req) => [req.body && req.body.client_id]],
  ['GET', /^\/questionnaires\/by-client\/([^/]+)$/, (m) => [decodeURIComponent(m[1])]],
  ['*', /^\/questionnaires\/([^/]+)(\/.*)?$/, (m) => [daQuestionario(m[1])]],

  // Piani
  ['POST', /^\/plans\/(import|generate)$/, (m, req) => [req.body && req.body.client_id]],
  ['GET', /^\/plans\/by-client\/([^/]+)$/, (m) => [decodeURIComponent(m[1])]],
  ['*', /^\/plans\/([^/]+)(\/.*)?$/, (m) => [daPiano(m[1])]],

  // Post
  ['GET', /^\/posts\/by-plan\/([^/]+)\/month\/\d+$/, (m) => [daPiano(m[1])]],
  ['POST', /^\/posts\/bulk-reorder$/, (m, req) => listaPost((req.body && Array.isArray(req.body.items)) ? req.body.items.map(i => i && i.id) : null)],
  ['POST', /^\/posts\/bulk-(generate|time|ready|date)$/, (m, req) => listaPost(req.body && req.body.post_ids)],
  ['POST', /^\/posts\/bulk-(clear-dates|distribute-dates)$/, (m, req) => [daPiano(req.body && req.body.plan_id)]],
  ['POST', /^\/posts\/?$/, (m, req) => {
    const b = req.body || {};
    const ids = [b.client_id];
    if (b.editorial_plan_id) ids.push(daPiano(b.editorial_plan_id));
    return ids;
  }],
  ['*', /^\/posts\/([^/]+)(\/.*)?$/, (m) => [daPost(m[1])]],

  // Pubblicazione automatica (Attiva piano)
  ['GET', /^\/schedules\/by-client\/([^/]+)$/, (m) => [decodeURIComponent(m[1])]],
  ['POST', /^\/schedules\/([^/]+)\/month\/\d+\/confirm$/, (m) => [daPiano(m[1])]],
  ['PUT', /^\/schedules\/([^/]+)$/, (m) => [daSchedule(m[1])]],

  // Approvazioni del cliente (link pubblici e gestione)
  ['*', /^\/approvals\/public\//, () => LIBERO],
  ['*', /^\/approvals\/admin\/plans\/([^/]+)(\/.*)?$/, (m) => [daPiano(m[1])]],
  ['*', /^\/approvals\/admin\/posts\/([^/]+)(\/.*)?$/, (m) => [daPost(m[1])]],
  ['*', /^\/approvals\/admin\/([^/]+)(\/.*)?$/, (m) => [daApprovazione(m[1])]],

  // Link insights per il cliente
  ['*', /^\/insights-share\/public\//, () => LIBERO],
  ['*', /^\/insights-share\/admin\/clients\/([^/]+)$/, (m) => [decodeURIComponent(m[1])]],
  ['*', /^\/insights-share\/admin\/([^/]+)$/, (m) => [daLinkInsights(m[1])]],

  // Template piani: li usa sui suoi clienti, ma non li crea/modifica/cancella
  ['GET', /^\/plan-templates\/?$/, () => LIBERO],
  ['GET', /^\/plan-templates\/[^/]+$/, () => LIBERO],
  ['POST', /^\/plan-templates\/[^/]+\/apply$/, (m, req) => [req.body && req.body.client_id]],

  // Musica di sottofondo (libreria condivisa): usa, carica e genera; non cancella
  ['GET', /^\/music\/?$/, () => LIBERO],
  ['POST', /^\/music\/(upload|generate)$/, () => LIBERO],
];

function trovaRegola(regole, method, path) {
  for (const [metodi, re, risolvi] of regole) {
    if (metodi !== '*' && metodi !== method) continue;
    const m = path.match(re);
    if (m) return { m, risolvi };
  }
  return null;
}

function leggiToken(req) {
  const h = req.headers.authorization;
  if (h && h.startsWith('Bearer ')) return h.slice(7);
  return (req.cookies && req.cookies.dashboard_token) || null;
}

/** Utente attivo letto dal DB (il ruolo nel token potrebbe essere vecchio). */
function utenteAttuale(payload) {
  if (!payload || payload.id == null) return null;
  return getDb().prepare('SELECT id, username, display_name, role, status FROM users WHERE id = ?').get(payload.id) || null;
}

/** Rende innocuo il corpo di una PUT sul cliente: il collaboratore non tocca token e chiavi. */
function ripulisciCorpo(req) {
  if (req.body && typeof req.body === 'object') {
    for (const k of CAMPI_SEGRETI) delete req.body[k];
  }
}

function avvolgiJson(res) {
  const json = res.json.bind(res);
  res.json = (body) => json(senzaSegreti(body));
}

/**
 * Montato su /dashboard/api PRIMA dei router. Per admin/operator non fa nulla;
 * l'autenticazione vera resta nei router (authMiddleware).
 */
function guardiaApi(req, res, next) {
  const token = leggiToken(req);
  const payload = token ? verifyToken(token) : null;
  if (!payload) return next();                       // ci pensa authMiddleware (401) o è una rotta pubblica
  const user = utenteAttuale(payload);
  if (!user || user.status === 'disabled') {
    if (/^\/(approvals|insights-share)\/public\//.test(req.path) || req.path === '/auth/login' || req.path === '/auth/login/codice') return next();
    return res.status(401).json({ error: 'Utente non più attivo' });
  }
  if (!eCollaboratore(user)) return next();

  const regola = trovaRegola(REGOLE_API, req.method, req.path);
  if (!regola) return res.status(403).json({ error: 'Non hai accesso a questa funzione' });
  const esito = regola.risolvi(regola.m, req);
  if (esito !== LIBERO) {
    const consentiti = new Set(clientiDi(user.id));
    const ok = Array.isArray(esito) && esito.length && esito.every(id => id && consentiti.has(id));
    if (!ok) return res.status(403).json({ error: 'Non hai accesso a questo cliente' });
  }
  ripulisciCorpo(req);
  avvolgiJson(res);
  next();
}

// ── Pagine ───────────────────────────────────────────────────────────────────

const REGOLE_PAGINE = [
  ['GET', /^\/?$/, () => LIBERO],
  ['GET', /^\/archived$/, () => LIBERO],
  ['GET', /^\/manuale$/, () => LIBERO],
  ['GET', /^\/clients\/([^/]+)\/plan\/([^/]+)(\/month\/\d+)?$/, (m) => {
    const c = decodeURIComponent(m[1]);
    const p = daPiano(m[2]);
    return [c, p && p === c ? p : null];
  }],
  ['GET', /^\/clients\/([^/]+)$/, (m) => [decodeURIComponent(m[1])]],
  ['GET', /^\/posts\/([^/]+)$/, (m) => [daPost(m[1])]],
  ['GET', /^\/insights\/client\/([^/]+)$/, (m) => [decodeURIComponent(m[1])]],
];

/** Montato nel router delle pagine DOPO pageAuthMiddleware. */
function guardiaPagine(req, res, next) {
  const user = utenteAttuale(req.user);
  if (!user || user.status === 'disabled') {
    res.clearCookie('dashboard_token', { path: '/' });
    return res.redirect('/dashboard/login');
  }
  req.user = { ...req.user, role: user.role, display_name: user.display_name };
  res.locals.collaboratore = eCollaboratore(user);
  if (!eCollaboratore(user)) return next();

  const regola = trovaRegola(REGOLE_PAGINE, req.method, req.path);
  let ok = !!regola;
  if (ok) {
    const esito = regola.risolvi(regola.m, req);
    if (esito !== LIBERO) {
      const consentiti = new Set(clientiDi(user.id));
      ok = Array.isArray(esito) && esito.length && esito.every(id => id && consentiti.has(id));
    }
  }
  if (!ok) return res.redirect('/dashboard');

  const render = res.render.bind(res);
  res.render = (view, locals, cb) => render(view, senzaSegreti(locals || {}), cb);
  next();
}

module.exports = {
  RUOLO_COLLABORATORE,
  eCollaboratore,
  clientiDi,
  puoVedereCliente,
  assegnaCliente,
  senzaSegreti,
  guardiaApi,
  guardiaPagine,
  _REGOLE_API: REGOLE_API,
};
