'use strict';

/**
 * Token con spazi in mezzo (6/12/2026: token Meta incollato da un testo a capo, 15 spazi →
 * «Malformed access token», 3 post falliti per EMC e Terre di Miele). Si ripuliscono da soli.
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const { EventEmitter } = require('events');
const { pulisciToken, CAMPI_TOKEN } = require('../lib/token');

describe('pulisciToken', () => {
  test('toglie spazi, tabulazioni e a capo, anche in mezzo', () => {
    // Forma del token rotto: gruppi di 3 spazi ogni 42 caratteri (finto, nessun token vero).
    const finto = 'EAAfinto' + 'x'.repeat(10) + '   ' + 'y'.repeat(39) + '   ' + 'z'.repeat(20);
    expect(pulisciToken(finto)).toBe('EAAfinto' + 'x'.repeat(10) + 'y'.repeat(39) + 'z'.repeat(20));
    expect(pulisciToken('  abc\n\tdef \r\n')).toBe('abcdef');
    expect(pulisciToken('giaPulito')).toBe('giaPulito');
  });

  test('valori che non sono testo restano come sono', () => {
    expect(pulisciToken(null)).toBeNull();
    expect(pulisciToken(undefined)).toBeUndefined();
    expect(pulisciToken('')).toBe('');
  });

  test('tutti i token e le chiavi API salvabili dal cliente sono tra i campi ripuliti', () => {
    const rotta = fs.readFileSync(path.join(__dirname, '../routes/api/clients.js'), 'utf8');
    const campi = rotta.match(/const fields = \[([\s\S]*?)\];/)[1];
    const salvabili = [...campi.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    const daRipulire = salvabili.filter(
      (c) => /_token$|_api_key$/.test(c) && !/expires_at$/.test(c),
    );
    expect(daRipulire.sort()).toEqual([...CAMPI_TOKEN].sort());
  });
});

describe('getPageToken con un token salvato con gli spazi', () => {
  afterEach(() => jest.restoreAllMocks());

  test('a Meta arriva il token senza spazi', async () => {
    let percorso = '';
    jest.spyOn(https, 'request').mockImplementation((opzioni, cb) => {
      percorso = opzioni.path;
      const risposta = new EventEmitter();
      risposta.statusCode = 200;
      risposta.setEncoding = () => {};
      const richiesta = new EventEmitter();
      richiesta.write = () => {};
      richiesta.setTimeout = () => {};
      richiesta.end = () => {
        cb(risposta);
        risposta.emit('data', JSON.stringify({ data: [{ id: '123', access_token: 'PAGINA' }] }));
        risposta.emit('end');
      };
      return richiesta;
    });
    const { getPageToken } = require('../lib/meta-publish');
    await expect(getPageToken('EAAfinto   con   spazi', '123')).resolves.toBe('PAGINA');
    expect(percorso).toContain('access_token=EAAfintoconspazi');
    expect(percorso).not.toMatch(/%20|\s/);
  });
});
