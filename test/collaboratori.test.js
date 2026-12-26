/**
 * Collaboratori (ruolo editor): vedono solo i clienti assegnati, niente
 * impostazioni/log/audit/template, niente token. Admin e operator vedono tutto.
 * Router reali + DB temporaneo.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sig-collaboratori-'));
process.env.DUE_PASSAGGI = 'no'; // il codice via email ha i suoi test (due-passaggi.test.js)
process.env.DB_PATH = path.join(TMP, 'test.db');

const express = require('express');
const cookieParser = require('cookie-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { getDb, runMigrations, close: closeDb } = require('../lib/db');

jest.setTimeout(60000);

const SEGRETO = 'EAAsegretissimo-token-di-sistema-1234567890';
let app, tAdmin, tPaolo, tOperator;

function crea(username, role, password = 'password-lunga-1') {
  const db = getDb();
  const r = db.prepare('INSERT INTO users (username, password_hash, display_name, role) VALUES (?, ?, ?, ?)')
    .run(username, bcrypt.hashSync(password, 4), username, role);
  return r.lastInsertRowid;
}
async function entra(username, password = 'password-lunga-1') {
  const r = await request(app).post('/dashboard/api/auth/login').send({ username, password });
  return r.body.token;
}
const api = (metodo, url, token) => request(app)[metodo]('/dashboard/api' + url).set('Authorization', 'Bearer ' + token);
const pagina = (url, token) => request(app).get('/dashboard' + url).set('Cookie', 'dashboard_token=' + token);

beforeAll(async () => {
  runMigrations();
  const db = getDb();
  for (const [id, nome] of [['clienteA', 'Cliente A di Paolo'], ['clienteB', 'Cliente B riservato']]) {
    db.prepare("INSERT INTO clients (id, display_name, sector, fb_system_user_token, status) VALUES (?, ?, 'servizi_digitali', ?, 'active')").run(id, nome, SEGRETO);
    db.prepare("INSERT INTO editorial_plans (id, client_id, title, status, start_year_month) VALUES (?, ?, 'Piano', 'confirmed', '2026-12')").run('piano-' + id, id);
    db.prepare("INSERT INTO posts (id, client_id, editorial_plan_id, month_number, week_number, caption, status) VALUES (?, ?, ?, 1, 1, 'ciao', 'draft')").run('post-' + id, id, 'piano-' + id);
    db.prepare("INSERT INTO questionnaires (id, client_id, token, sector) VALUES (?, ?, ?, 'servizi_digitali')").run('q-' + id, id, 'tok-' + id);
  }
  crea('admin', 'admin');
  const paolo = crea('paolo', 'editor');
  crea('vecchio', 'operator');
  crea('spento', 'editor');
  db.prepare('INSERT INTO user_clients (user_id, client_id) VALUES (?, ?)').run(paolo, 'clienteA');

  app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'views'));
  app.locals.sectorLabel = require('../lib/questionnaire-config').sectorLabel;
  Object.assign(app.locals, require('../lib/month-labels'));
  app.use((req, res, next) => { res.locals.fmtRome = require('../lib/view-helpers').fmtRome; next(); });
  app.use('/dashboard/api', require('../lib/access').guardiaApi);
  app.use('/dashboard/api/users', require('../routes/api/users'));
  app.use('/dashboard/api/auth', require('../routes/api/auth'));
  app.use('/dashboard/api/clients', require('../routes/api/clients'));
  app.use('/dashboard/api/questionnaires', require('../routes/api/questionnaires'));
  app.use('/dashboard/api/plans', require('../routes/api/plans'));
  app.use('/dashboard/api/posts', require('../routes/api/posts'));
  app.use('/dashboard/api/schedules', require('../routes/api/schedules'));
  app.use('/dashboard/api/logs', require('../routes/api/logs'));
  app.use('/dashboard/api/settings', require('../routes/api/settings'));
  app.use('/dashboard/api/plan-templates', require('../routes/api/plan-templates'));
  app.use('/dashboard', require('../routes/dashboard'));

  tAdmin = await entra('admin');
  tPaolo = await entra('paolo');
  tOperator = await entra('vecchio');
});

afterAll(() => {
  closeDb();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
});

describe('collaboratore: API', () => {
  test('la lista clienti contiene solo i suoi', async () => {
    const r = await api('get', '/clients', tPaolo);
    expect(r.status).toBe(200);
    expect(r.body.map(c => c.id)).toEqual(['clienteA']);
  });

  test('vede il suo cliente ma col token nascosto', async () => {
    const r = await api('get', '/clients/clienteA', tPaolo);
    expect(r.status).toBe(200);
    expect(r.body.fb_system_user_token).toBe('••••••');
    expect(JSON.stringify(r.body)).not.toContain(SEGRETO);
  });

  test('non può modificare i token del suo cliente', async () => {
    const r = await api('put', '/clients/clienteA', tPaolo).send({ fb_system_user_token: 'rubato', tagline: 'Nuovo slogan' });
    expect(r.status).toBeLessThan(400);
    const c = getDb().prepare('SELECT fb_system_user_token, tagline FROM clients WHERE id = ?').get('clienteA');
    expect(c.fb_system_user_token).toBe(SEGRETO);
    expect(c.tagline).toBe('Nuovo slogan');
  });

  test.each([
    ['get', '/clients/clienteB'],
    ['get', '/clients/clienteB/library'],
    ['get', '/posts/post-clienteB'],
    ['put', '/posts/post-clienteB'],
    ['post', '/posts/post-clienteB/publish'],
    ['get', '/posts/by-plan/piano-clienteB/month/1'],
    ['get', '/plans/piano-clienteB'],
    ['get', '/plans/by-client/clienteB'],
    ['get', '/questionnaires/q-clienteB'],
    ['get', '/questionnaires/by-client/clienteB'],
    ['get', '/schedules/by-client/clienteB'],
    ['post', '/schedules/piano-clienteB/month/1/confirm'],
  ])('cliente altrui negato: %s %s', async (metodo, url) => {
    const r = await api(metodo, url, tPaolo).send({});
    expect(r.status).toBe(403);
  });

  test('i dati del corpo vengono controllati (import, bulk, nuovo post)', async () => {
    expect((await api('post', '/plans/import', tPaolo).send({ client_id: 'clienteB', plan_data: {} })).status).toBe(403);
    expect((await api('post', '/posts/bulk-time', tPaolo).send({ post_ids: ['post-clienteA', 'post-clienteB'], scheduled_time: '10:00' })).status).toBe(403);
    expect((await api('post', '/posts', tPaolo).send({ client_id: 'clienteA', editorial_plan_id: 'piano-clienteB', month_number: 1, week_number: 1 })).status).toBe(403);
    expect((await api('post', '/posts/bulk-clear-dates', tPaolo).send({ plan_id: 'piano-clienteB', month: 1 })).status).toBe(403);
    expect((await api('post', '/questionnaires', tPaolo).send({ client_id: 'clienteB' })).status).toBe(403);
    expect((await api('post', '/plan-templates/x/apply', tPaolo).send({ client_id: 'clienteB' })).status).toBe(403);
  });

  test('sul suo cliente lavora normalmente', async () => {
    expect((await api('get', '/posts/post-clienteA', tPaolo)).status).toBe(200);
    expect((await api('get', '/posts/by-plan/piano-clienteA/month/1', tPaolo)).status).toBe(200);
    expect((await api('put', '/posts/post-clienteA', tPaolo).send({ caption: 'testo nuovo' })).status).toBe(200);
    expect((await api('post', '/posts/bulk-time', tPaolo).send({ post_ids: ['post-clienteA'], scheduled_time: '10:00' })).status).toBe(200);
    expect((await api('get', '/schedules/by-client/clienteA', tPaolo)).status).toBe(200);
    expect((await api('get', '/plan-templates', tPaolo)).status).toBe(200);
  });

  test.each([
    ['get', '/settings'], ['get', '/logs'], ['post', '/plan-templates'], ['delete', '/plan-templates/x'],
    ['post', '/plan-templates/from-plan/piano-clienteA'], ['get', '/users'],
    ['post', '/users'], ['get', '/clients/_admin/insights/overview'], ['get', '/rotta-che-non-esiste'],
  ])('funzioni da amministratore negate: %s %s', async (metodo, url) => {
    expect((await api(metodo, url, tPaolo).send({})).status).toBe(403);
  });

  test('il cliente che crea diventa suo', async () => {
    const r = await api('post', '/clients', tPaolo).send({ id: 'nuovo-di-paolo', display_name: 'Nuovo di Paolo' });
    expect(r.status).toBe(201);
    expect((await api('get', '/clients/nuovo-di-paolo', tPaolo)).status).toBe(200);
    expect((await api('get', '/clients', tPaolo)).body.map(c => c.id).sort()).toEqual(['clienteA', 'nuovo-di-paolo']);
  });
});

describe('collaboratore: pagine', () => {
  test('la home mostra solo i suoi clienti e niente voci da amministratore', async () => {
    const r = await pagina('', tPaolo);
    expect(r.status).toBe(200);
    expect(r.text).toContain('Cliente A di Paolo');
    expect(r.text).not.toContain('Cliente B riservato');
    expect(r.text).not.toContain('href="/dashboard/settings"');
    expect(r.text).not.toContain('href="/dashboard/audit"');
  });

  test('scheda del suo cliente senza token nella pagina', async () => {
    const r = await pagina('/clients/clienteA', tPaolo);
    expect(r.status).toBe(200);
    expect(r.text).not.toContain(SEGRETO);
  });

  test.each(['/clients/clienteA/plan/piano-clienteA', '/clients/clienteA/plan/piano-clienteA/month/1', '/posts/post-clienteA', '/manuale', '/archived'])(
    'pagina del suo lavoro si apre: %s', async (url) => {
      const r = await pagina(url, tPaolo);
      expect(r.status).toBe(200);
      expect(r.text).not.toContain(SEGRETO);
    });

  test.each(['/clients/clienteB', '/clients/clienteA/plan/piano-clienteB', '/posts/post-clienteB', '/settings', '/audit', '/logs', '/plan-templates', '/insights'])(
    'pagina negata rimanda alla home: %s', async (url) => {
      const r = await pagina(url, tPaolo);
      expect(r.status).toBe(302);
      expect(r.headers.location).toBe('/dashboard');
    });
});

describe('amministratore e operatore vedono tutto', () => {
  test('admin: tutti i clienti e il token in chiaro', async () => {
    const r = await api('get', '/clients', tAdmin);
    expect(r.body.map(c => c.id)).toEqual(expect.arrayContaining(['clienteA', 'clienteB', 'nuovo-di-paolo']));
    expect((await api('get', '/clients/clienteB', tAdmin)).body.fb_system_user_token).toBe(SEGRETO);
    const home = await pagina('', tAdmin);
    expect(home.text).toContain('Cliente B riservato');
    expect(home.text).toContain('href="/dashboard/settings"');
    expect((await pagina('/settings', tAdmin)).status).toBe(200);
  });

  test('operator storico (DASHBOARD_USERS) invariato', async () => {
    expect((await api('get', '/clients/clienteB', tOperator)).status).toBe(200);
    expect((await api('get', '/settings', tOperator)).status).toBe(200);
  });
});

describe('gestione utenti', () => {
  test("l'admin crea un collaboratore e gli assegna i clienti", async () => {
    const r = await api('post', '/users', tAdmin).send({ username: 'Mario', display_name: 'Mario', password: 'una-password-lunga', role: 'editor', client_ids: ['clienteB', 'inesistente'] });
    expect(r.status).toBe(201);
    expect(r.body.user.username).toBe('mario');
    expect(r.body.user.client_ids).toEqual(['clienteB']);
    const t = await entra('mario', 'una-password-lunga');
    expect((await api('get', '/clients', t)).body.map(c => c.id)).toEqual(['clienteB']);
  });

  test('password corta rifiutata', async () => {
    expect((await api('post', '/users', tAdmin).send({ username: 'corto', password: 'breve' })).status).toBe(400);
  });

  test('togliere un cliente vale subito, senza rifare il login', async () => {
    const paolo = getDb().prepare("SELECT id FROM users WHERE username = 'paolo'").get().id;
    await api('put', '/users/' + paolo, tAdmin).send({ client_ids: [] });
    expect((await api('get', '/clients/clienteA', tPaolo)).status).toBe(403);
    await api('put', '/users/' + paolo, tAdmin).send({ client_ids: ['clienteA', 'nuovo-di-paolo'] });
    expect((await api('get', '/clients/clienteA', tPaolo)).status).toBe(200);
  });

  test('utente disattivato: niente login e token vecchio respinto', async () => {
    const tSpento = await entra('spento');
    const id = getDb().prepare("SELECT id FROM users WHERE username = 'spento'").get().id;
    expect((await api('put', '/users/' + id, tAdmin).send({ status: 'disabled' })).status).toBe(200);
    expect(await entra('spento')).toBeUndefined();
    expect((await api('get', '/clients', tSpento)).status).toBe(401);
    expect((await pagina('', tSpento)).status).toBe(302);
  });

  test("l'admin non può disattivare se stesso", async () => {
    const id = getDb().prepare("SELECT id FROM users WHERE username = 'admin'").get().id;
    expect((await api('put', '/users/' + id, tAdmin).send({ status: 'disabled' })).status).toBe(400);
  });
});
