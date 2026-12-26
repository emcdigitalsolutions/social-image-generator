/** Accesso alla dashboard con codice via email, blocco dei tentativi e registro. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sig-accesso-'));
process.env.DB_PATH = path.join(TMP, 'test.db');
delete process.env.DUE_PASSAGGI;

const express = require('express');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { getDb, runMigrations, close: closeDb } = require('../lib/db');
const due = require('../lib/due-passaggi');

const PW = 'password-lunga-1';
const posta = [];
let app;
const post = (url, corpo, ip = '10.8.0.1') => request(app).post('/dashboard/api/auth' + url).set('X-Forwarded-For', ip).send(corpo);
const password = (username, pw = PW, ip) => post('/login', { username, password: pw }, ip);
const codice = () => posta.at(-1).html.match(/<strong>(\d{6})<\/strong>/)[1];
const altro = (c) => (c === '000000' ? '111111' : '000000');

beforeAll(() => {
  runMigrations();
  const ins = getDb().prepare('INSERT INTO users (username, password_hash, display_name, role, email) VALUES (?, ?, ?, ?, ?)');
  ins.run('admin', bcrypt.hashSync(PW, 4), 'Admin', 'admin', null);
  ins.run('paolo', bcrypt.hashSync(PW, 4), 'Paolo', 'editor', 'paolo@prova.example');
  app = express();
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  app.use(express.json());
  app.use('/dashboard/api', require('../lib/access').guardiaApi);
  app.use('/dashboard/api/users', require('../routes/api/users'));
  app.use('/dashboard/api/auth', require('../routes/api/auth'));
});
afterAll(() => { closeDb(); fs.rmSync(TMP, { recursive: true, force: true }); });
beforeEach(() => { posta.length = 0; due.perITest(async (m) => { posta.push(m); }); });

test('la sola password non basta; il codice vale una volta', async () => {
  const r = await password('admin');
  expect(r.body.token).toBeUndefined();
  expect(posta[0].to).toBe('emcdigitalsolution@gmail.com');
  const c = codice();
  expect((await post('/login/codice', { verifica: r.body.verifica, codice: altro(c) })).status).toBe(401);
  const ok = await post('/login/codice', { verifica: r.body.verifica, codice: c });
  expect(ok.status).toBe(200);
  expect((await request(app).get('/dashboard/api/users').set('Authorization', 'Bearer ' + ok.body.token)).status).toBe(200);
  expect((await post('/login/codice', { verifica: r.body.verifica, codice: c })).status).toBe(401);
});

test('il codice del collaboratore va alla sua email, anche con un vecchio token nella pagina', async () => {
  const r = await password('paolo');
  expect(posta[0].to).toBe('paolo@prova.example');
  const ok = await post('/login/codice', { verifica: r.body.verifica, codice: codice() });
  const r2 = await password('paolo');
  const ok2 = await post('/login/codice', { verifica: r2.body.verifica, codice: codice() }).set('Authorization', 'Bearer ' + ok.body.token);
  expect(ok2.status).toBe(200);
});

test('5 codici sbagliati annullano quello giusto; 6 invii l\'ora', async () => {
  const r = await password('admin');
  const c = codice();
  for (let i = 0; i < 5; i++) await post('/login/codice', { verifica: r.body.verifica, codice: altro(c) });
  expect((await post('/login/codice', { verifica: r.body.verifica, codice: c })).status).toBe(401);
  for (let i = 0; i < 5; i++) expect((await password('admin')).status).toBe(200);
  expect((await password('admin')).status).toBe(429);
});

test('10 errori da IP diversi bloccano l\'utente e mandano un solo avviso; gli altri entrano', async () => {
  for (let i = 0; i < 10; i++) expect((await password('admin', 'no', '10.8.1.' + (i + 1))).status).toBe(401);
  expect((await password('admin', PW, '10.8.2.1')).status).toBe(429);
  expect((await password('paolo', PW, '10.8.2.1')).status).toBe(200);
  expect(posta.filter((m) => /troppe password/.test(m.subject))).toHaveLength(1);
});

test('utente disattivato tra password e codice: non entra', async () => {
  const r = await password('paolo');
  getDb().prepare("UPDATE users SET status = 'disabled' WHERE username = 'paolo'").run();
  expect((await post('/login/codice', { verifica: r.body.verifica, codice: codice() })).status).toBe(401);
  getDb().prepare("UPDATE users SET status = 'active' WHERE username = 'paolo'").run();
});

test('posta ferma: 503 e nessun token; dati non testuali: 400', async () => {
  due.perITest(async () => { throw new Error('ferma'); });
  const r = await password('admin');
  expect(r.status).toBe(503);
  expect(r.body.token).toBeUndefined();
  expect((await password({ a: 1 })).status).toBe(400);
});

test('registro delle attività: accesso riuscito e fallito con IP', async () => {
  await password('admin', 'no', '10.8.3.1');
  const righe = getDb().prepare("SELECT action, ip FROM audit_log WHERE action LIKE 'auth.%' ORDER BY rowid DESC LIMIT 1").all();
  expect(righe[0]).toEqual({ action: 'auth.login_failed', ip: '10.8.3.1' });
  expect(getDb().prepare("SELECT COUNT(*) n FROM audit_log WHERE action = 'auth.login'").get().n).toBeGreaterThan(0);
});
