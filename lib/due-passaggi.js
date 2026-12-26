'use strict';

/**
 * Secondo passaggio dell'accesso alla dashboard (codice di 6 cifre via email)
 * e blocco dei tentativi di password.
 *
 * Il codice va all'email dell'utente; se manca, alla casella EMC. Vale 10
 * minuti, una volta sola, 5 errori. Codici e contatori stanno in memoria.
 * Emergenza (posta ferma): DUE_PASSAGGI=no nelle variabili e riavvio.
 */

const crypto = require('crypto');
const { sendViaGasEmailRelay, EMC_OWNER_EMAIL } = require('./notifier');

const MINUTO = 60 * 1000;
const codici = new Map();
const contatori = new Map();
let invia = sendViaGasEmailRelay;

const attivo = () => process.env.DUE_PASSAGGI !== 'no';

/** Conta in una finestra fissa. Con passo 0 legge soltanto. */
function conta(chiave, finestra, passo = 1) {
  const ora = Date.now();
  if (contatori.size > 5000) for (const [k, v] of contatori) if (v.fine <= ora) contatori.delete(k);
  let v = contatori.get(chiave);
  if (!v || v.fine <= ora) v = { n: 0, fine: ora + finestra };
  if (passo) { v.n += passo; contatori.set(chiave, v); }
  return v.n;
}

/** Errori ammessi in 15 minuti: 10 per utente (da qualunque IP), 30 per IP. */
const bloccato = (utente, ip) => conta('u|' + utente, 15 * MINUTO, 0) >= 10 || conta('ip|' + ip, 15 * MINUTO, 0) >= 30;
function sbagliato(utente, ip) {
  conta('ip|' + ip, 15 * MINUTO);
  if (utente && conta('u|' + utente, 15 * MINUTO) === 10) {
    invia({ to: EMC_OWNER_EMAIL, subject: 'Social: troppe password sbagliate', html: `<p>10 password sbagliate in 15 minuti per l'utente ${testo(utente)}. Ultimo indirizzo IP: ${testo(ip)}.</p>` })
      .catch((e) => console.warn('[accessi] avviso non inviato:', e.message));
  }
}
const riuscito = (utente) => contatori.delete('u|' + utente);

const testo = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const impronta = (id, codice) => crypto.createHash('sha256').update(`${id}|${codice}`).digest();

/** Manda il codice e restituisce l'id della verifica. Lancia un errore con `stato` se non può. */
async function inviaCodice(user, ip) {
  if (conta('invii|' + user.id, 60 * MINUTO) > 6) throw Object.assign(new Error("Troppi codici richiesti: riprova tra un'ora"), { stato: 429 });
  const id = crypto.randomBytes(24).toString('hex');
  const codice = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  try {
    await invia({
      to: user.email || EMC_OWNER_EMAIL,
      subject: 'Codice di accesso alla dashboard Social',
      html: `<p>Codice per l'accesso di <strong>${testo(user.username)}</strong>:</p><p style="font-size:28px;letter-spacing:4px"><strong>${codice}</strong></p><p>Vale 10 minuti. Richiesto dall'indirizzo ${testo(ip)}.<br>Se non stai entrando tu, qualcuno conosce la password: cambiala subito.</p>`
    });
  } catch (e) {
    console.error('[accessi] codice non inviato:', e.message);
    throw Object.assign(new Error('Non riesco a inviare il codice via email: riprova tra poco'), { stato: 503 });
  }
  for (const [k, v] of codici) if (v.scade <= Date.now() || v.userId === user.id) codici.delete(k);
  codici.set(id, { userId: user.id, impronta: impronta(id, codice), scade: Date.now() + 10 * MINUTO, errori: 0 });
  return id;
}

/** Codice giusto → id utente (una volta sola), altrimenti null. */
function verificaCodice(id, codice) {
  const v = codici.get(id);
  if (!v || v.scade <= Date.now()) { codici.delete(id); return null; }
  if (crypto.timingSafeEqual(v.impronta, impronta(id, codice))) { codici.delete(id); return v.userId; }
  v.errori += 1;
  if (v.errori >= 5) codici.delete(id);
  return null;
}

/** Solo per i test. */
function perITest(f) { codici.clear(); contatori.clear(); invia = f || sendViaGasEmailRelay; }

module.exports = { attivo, bloccato, sbagliato, riuscito, inviaCodice, verificaCodice, perITest };
