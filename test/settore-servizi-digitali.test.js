jest.mock('../lib/gemini', () => ({ callGemini: jest.fn() }));
jest.mock('../lib/settings', () => ({ getEffectiveGeminiKey: jest.fn() }));

const { getQuestionnaireConfig, getSectorKeys, sectorLabel, SETTORI } = require('../lib/questionnaire-config');
const { SECTOR_LABELS } = require('../lib/plan-templates');
const { buildPrompt } = require('../lib/visual-prompt');
const { callGemini } = require('../lib/gemini');
const { getEffectiveGeminiKey } = require('../lib/settings');

describe('settore servizi_digitali (software house)', () => {
  const cfg = getQuestionnaireConfig('servizi_digitali');
  const domande = cfg.sections.flatMap(s => s.domande);

  test('elencato con etichetta leggibile', () => {
    expect(getSectorKeys()).toContainEqual({ key: 'servizi_digitali', label: 'Software house / Servizi digitali e IT' });
  });

  test('questionario standard: 10 sezioni con quelle universali', () => {
    expect(cfg.sections).toHaveLength(10);
    expect(cfg.sections[2].help).toMatch(/Software house/);
  });

  test('titoli unici (le risposte sono salvate per titolo)', () => {
    const titoli = domande.map(d => d.titolo);
    expect(new Set(titoli).size).toBe(titoli.length);
  });

  test('ogni scelta ha opzioni; categorie e materiale risolti dal settore', () => {
    for (const d of domande.filter(d => d.tipo === 'choice' || d.tipo === 'checkbox')) {
      expect(Array.isArray(d.opzioni) && d.opzioni.length > 1).toBe(true);
      expect(d.options_from_sector).toBeUndefined();
    }
    const temi = domande.find(d => d.titolo === 'Quali tipi di contenuto ti interessano di più?');
    expect(temi.opzioni).toContain('Progetti realizzati (casi reali, con il permesso del cliente)');
    const mat = domande.find(d => d.titolo === 'Quale materiale puoi fornirci?');
    expect(mat.opzioni).toContain('Screenshot e video dei software / app realizzati');
  });

  test('aggettivi del settore senza doppioni con quelli universali', () => {
    const agg = domande.find(d => d.extra_from_sector);
    expect(new Set(agg.opzioni).size).toBe(agg.opzioni.length);
    expect(agg.opzioni).toContain('Su misura');
  });

  test('niente domande da studio professionale (F24, 730, IVA)', () => {
    const sezione3 = JSON.stringify(cfg.sections[2]);
    expect(sezione3).not.toMatch(/\bF24\b|\b730\b|\bIVA\b|commercialista/);
    expect(sezione3).toMatch(/Che tipo di realtà siete\?/);
  });
});

describe('sectorLabel', () => {
  test('chiave nota → etichetta', () => {
    expect(sectorLabel('studio_professionale')).toBe('Studio Professionale');
    expect(sectorLabel('servizi_digitali')).toBe('Software house / Servizi digitali e IT');
  });
  test('valore libero (vecchi clienti) → invariato', () => {
    expect(sectorLabel('apicoltura')).toBe('apicoltura');
  });
  test('vuoto → stringa vuota', () => {
    expect(sectorLabel(null)).toBe('');
    expect(sectorLabel(undefined)).toBe('');
    expect(sectorLabel('')).toBe('');
  });
  test('nomi di proprietà ereditate non sono settori', () => {
    expect(sectorLabel('toString')).toBe('toString');
    expect(sectorLabel('__proto__')).toBe('__proto__');
  });
});

describe('SECTOR_LABELS dei template piano', () => {
  test('allineato a tutti i settori del questionario (prima mancava associazione_ai)', () => {
    expect(Object.keys(SECTOR_LABELS).sort()).toEqual(Object.keys(SETTORI).sort());
    expect(SECTOR_LABELS.associazione_ai).toBe(SETTORI.associazione_ai.label);
    expect(SECTOR_LABELS.servizi_digitali).toBe('Software house / Servizi digitali e IT');
  });
});

describe('prompt immagini: etichetta, non chiave interna', () => {
  const client = { brand_name: 'A2Digital', sector: 'servizi_digitali', location: 'Agrigento' };
  const post = { category: 'Progetti realizzati', sub_topic: 'App per prenotazioni', caption: 'Nuova app' };

  beforeEach(() => { callGemini.mockReset(); getEffectiveGeminiKey.mockReset(); });

  test('testo inviato all\'AI contiene l\'etichetta', async () => {
    getEffectiveGeminiKey.mockReturnValue('k');
    callGemini.mockResolvedValue({ text: 'prompt generato' });
    await buildPrompt(client, post, '1:1', { consumeRotation: false });
    const userPrompt = callGemini.mock.calls[0][2];
    expect(userPrompt).toContain('settore="Software house / Servizi digitali e IT"');
    expect(userPrompt).not.toContain('servizi_digitali');
  });

  test('prompt di riserva (senza chiave AI) usa l\'etichetta', async () => {
    getEffectiveGeminiKey.mockReturnValue(null);
    const out = await buildPrompt(client, post, '1:1', { consumeRotation: false });
    expect(out).toContain('in a Software house / Servizi digitali e IT setting');
    expect(out).not.toContain('servizi_digitali');
  });
});
