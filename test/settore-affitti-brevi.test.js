const { getQuestionnaireConfig, getSectorKeys, sectorLabel, SETTORI } = require('../lib/questionnaire-config');
const { SECTOR_LABELS } = require('../lib/plan-templates');

const LABEL = 'Affitti brevi / Case vacanza (portale o gestore)';

describe('settore affitti_brevi (portali e gestori di case vacanza)', () => {
  const cfg = getQuestionnaireConfig('affitti_brevi');
  const domande = cfg.sections.flatMap(s => s.domande);

  test('elencato con etichetta leggibile, anche nei template piano', () => {
    expect(getSectorKeys()).toContainEqual({ key: 'affitti_brevi', label: LABEL });
    expect(sectorLabel('affitti_brevi')).toBe(LABEL);
    expect(SECTOR_LABELS.affitti_brevi).toBe(LABEL);
  });

  test('questionario standard: 10 sezioni', () => {
    expect(cfg.sections).toHaveLength(10);
  });

  test('titoli unici (le risposte sono salvate per titolo)', () => {
    const titoli = domande.map(d => d.titolo);
    expect(new Set(titoli).size).toBe(titoli.length);
  });

  test('ogni scelta ha opzioni, senza doppioni', () => {
    for (const d of domande.filter(d => d.tipo === 'choice' || d.tipo === 'checkbox')) {
      expect(Array.isArray(d.opzioni) && d.opzioni.length > 1).toBe(true);
      expect(new Set(d.opzioni).size).toBe(d.opzioni.length);
      expect(d.options_from_sector).toBeUndefined();
    }
  });

  test('chiede a chi parlare per primo: proprietari o viaggiatori', () => {
    const d = domande.find(d => d.titolo === 'Chi volete raggiungere per primo con i social?');
    expect(d.required).toBe(true);
    expect(d.opzioni).toEqual(expect.arrayContaining(['Proprietari di case da affittare', 'Viaggiatori in cerca di una casa']));
  });

  test('il settore turismo (singole strutture) resta com\'era', () => {
    expect(SETTORI.turismo.label).toBe('Turismo / B&B / Hospitality');
    expect(SETTORI.turismo.domanda_prodotti).toMatch(/struttura ricettiva/);
  });
});
