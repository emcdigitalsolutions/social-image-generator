const https = require('https');
const { EventEmitter } = require('events');
const { publishPost } = require('../lib/meta-publish');

const cliente = () => ({ id: 'x', fb_page_id: 'PAG', ig_user_id: 'IGU', fb_system_user_token: 'SYS', linkedin_org_id: '1', linkedin_access_token: 'L' });
const video = [{ kind: 'video', url: 'https://media.example.it/v.mp4', created_at: '2026-12-31 10:00:00' }];
const foto = [{ kind: 'image', url: 'https://media.example.it/f.jpg', created_at: '2026-12-31 10:00:00' }];
let chiamate, risposte;

beforeEach(() => {
  chiamate = [];
  risposte = {
    'me/accounts': { data: [{ id: 'PAG', access_token: 'TOK' }] },
    'IGU/media_publish': { id: 'IG1' }, 'IGU/media': { id: 'CONT' }, 'CONT?': { status_code: 'FINISHED' },
    'PAG/video_stories:start': { video_id: 'VID', upload_url: 'https://rupload.facebook.com/video-upload/v25.0/VID' },
    'video-upload': { success: true }, 'PAG/video_stories:finish': { success: true, post_id: 'FB1' },
    'PAG/photos': { id: 'FOTO' }, 'PAG/photo_stories': { success: true, post_id: 'FB2' }
  };
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(https, 'request').mockImplementation((o, cb) => {
    const req = new EventEmitter(); let corpo = '';
    req.setTimeout = () => {}; req.write = d => { corpo += d; };
    req.end = () => {
      const b = Object.fromEntries(new URLSearchParams(corpo));
      chiamate.push({ host: o.hostname, path: o.path, headers: o.headers, body: b });
      const nome = o.path + (b.upload_phase ? ':' + b.upload_phase : '');
      const k = Object.keys(risposte).find(r => nome.includes(r));
      const res = new EventEmitter(); cb(res);
      process.nextTick(() => { res.emit('data', JSON.stringify(risposte[k] || { error: { message: 'inattesa ' + nome } })); res.emit('end'); });
    };
    return req;
  });
});
afterEach(() => jest.restoreAllMocks());

test('storia video: esce su Facebook e Instagram e su nessun altro canale', async () => {
  const r = await publishPost(cliente(), { media_type: 'story', caption: 'x' }, video, { channels: ['fb', 'ig', 'linkedin', 'tiktok'] });
  expect(r).toMatchObject({ fb_post_id: 'FB1', ig_media_id: 'IG1', linkedin_post_id: null, tiktok_publish_id: null, errors: [] });
  const ig = chiamate.find(c => c.path.endsWith('IGU/media'));
  expect(ig.body.media_type).toBe('STORIES');
  expect(ig.body.video_url).toContain('v.mp4');
  expect(ig.body.caption).toBeUndefined();
  const up = chiamate.find(c => c.host === 'rupload.facebook.com');
  expect(up.headers.file_url).toContain('v.mp4');
  expect(up.headers.Authorization).toBe('OAuth TOK');
});

test('storia foto: caricata non pubblicata, poi photo_stories', async () => {
  const r = await publishPost(cliente(), { media_type: 'story' }, foto, { channels: ['fb', 'ig'] });
  expect(r).toMatchObject({ fb_post_id: 'FB2', ig_media_id: 'IG1', errors: [] });
  expect(chiamate.find(c => c.path.endsWith('PAG/photos')).body.published).toBe('false');
  expect(chiamate.find(c => c.path.endsWith('IGU/media')).body.image_url).toContain('f.jpg');
});

test('storia già uscita su Instagram: non si ripubblica', async () => {
  const r = await publishPost(cliente(), { media_type: 'story', ig_media_id: 'GIA' }, video, { channels: ['fb', 'ig'] });
  expect(r.ig_media_id).toBe('GIA');
  expect(chiamate.some(c => c.path.includes('IGU/'))).toBe(false);
});

test('Facebook in errore al finish: un solo tentativo, Instagram esce lo stesso', async () => {
  risposte['PAG/video_stories:finish'] = { error: { code: 2, message: 'riprova' } };
  const r = await publishPost(cliente(), { media_type: 'story' }, video, { channels: ['fb', 'ig'] });
  expect(r.fb_post_id).toBeNull();
  expect(r.ig_media_id).toBe('IG1');
  expect(r.errors[0]).toMatch(/FB story finish/);
  expect(chiamate.filter(c => c.body.upload_phase === 'finish')).toHaveLength(1);
});

test('indirizzo di caricamento fuori da Facebook: il token non parte', async () => {
  risposte['PAG/video_stories:start'].upload_url = 'https://facebook.com.cattivo.it/x';
  const r = await publishPost(cliente(), { media_type: 'story' }, video, { channels: ['fb'] });
  expect(r.errors[0]).toMatch(/host di upload inatteso/);
  expect(chiamate.some(c => c.host.includes('cattivo'))).toBe(false);
});

test('solo LinkedIn: errore chiaro, nessuna chiamata', async () => {
  const r = await publishPost(cliente(), { media_type: 'story' }, video, { channels: ['linkedin'] });
  expect(r.errors).toHaveLength(1);
  expect(chiamate).toHaveLength(0);
});
