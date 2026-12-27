/**
 * file-media.js — riconoscimento del tipo reale e misure dei file caricati.
 *
 * file-type 16 (l'ultima versione usabile con require) va in ciclo infinito sui
 * file ASF/WMV costruiti apposta (GHSA-5v7r-6r5c-r473). Il formato non è tra
 * quelli accettati: si scarta dall'intestazione, prima di analizzarlo.
 */
'use strict';

const fs = require('fs');
const FileType = require('file-type');
const { imageSize } = require('image-size');

const ASF = Buffer.from('3026b2758e66cf11a6d900aa0062ce6c', 'hex');

/** Tipo reale ({ ext, mime }) oppure undefined se non riconosciuto o ASF.
 *  file-type salta un'eventuale intestazione ID3 e riparte: si cerca ovunque. */
async function tipoDaBuffer(buf) {
  if (buf.includes(ASF.subarray(0, 10))) return undefined;
  return FileType.fromBuffer(buf);
}

/** Misure { width, height } di un'immagine su disco (image-size 2 vuole i byte). */
function misureImmagine(percorso) {
  return imageSize(fs.readFileSync(percorso));
}

module.exports = { tipoDaBuffer, misureImmagine };
