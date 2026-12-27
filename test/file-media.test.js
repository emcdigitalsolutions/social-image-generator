const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const { tipoDaBuffer, misureImmagine } = require('../lib/file-media');

const ASF = Buffer.from('3026b2758e66cf11a6d900aa0062ce6c', 'hex');

test('un file ASF costruito per bloccare il server viene scartato subito', async () => {
  const cattivo = Buffer.concat([ASF, Buffer.alloc(4084)]);
  await expect(tipoDaBuffer(cattivo)).resolves.toBeUndefined();
  // anche nascosto dietro un'intestazione ID3
  const id3 = Buffer.concat([Buffer.from('4944330300000000000a', 'hex'), Buffer.alloc(10), cattivo]);
  await expect(tipoDaBuffer(id3)).resolves.toBeUndefined();
});

test.each(['jpeg', 'png', 'webp'])('%s: tipo reale e misure', async (formato) => {
  const f = path.join(os.tmpdir(), `sig-media-${process.pid}.${formato}`);
  await sharp({ create: { width: 120, height: 80, channels: 3, background: '#c33' } }).toFormat(formato).toFile(f);
  try {
    expect((await tipoDaBuffer(fs.readFileSync(f))).mime).toBe(`image/${formato}`);
    expect(misureImmagine(f)).toMatchObject({ width: 120, height: 80 });
  } finally { fs.unlinkSync(f); }
});
