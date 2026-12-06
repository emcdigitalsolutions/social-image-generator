'use strict';

/**
 * Token e chiavi API non contengono mai spazi: un token incollato da un testo andato a capo
 * (6/12/2026: 15 spazi in mezzo al token Meta di EMC, Fratelli Di Rosa e Terre di Miele →
 * «Malformed access token» e 3 post falliti) si ripulisce da solo, sia quando si salva sia
 * quando si usa. Toglie ogni spazio, tabulazione e a capo, anche in mezzo.
 */
function pulisciToken(valore) {
  if (typeof valore !== 'string') return valore;
  return valore.replace(/\s+/g, '');
}

/** Campi del cliente che sono token o chiavi API (si ripuliscono al salvataggio). */
const CAMPI_TOKEN = [
  'fb_system_user_token',
  'linkedin_access_token',
  'tiktok_access_token',
  'tiktok_refresh_token',
  'anthropic_api_key',
  'gemini_api_key',
];

module.exports = { pulisciToken, CAMPI_TOKEN };
