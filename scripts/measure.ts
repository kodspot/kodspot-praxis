// Phase 0A measurements (PLAN.md): Harper's size and speed, and the inputs for the Typst journal.
//   node scripts/measure.ts harper
//   node scripts/measure.ts journal <out-dir> [photo-px]   (journal.typ, journal.json and 90 photos;
//   2048 px is the screen size the photo pipeline makes, 1200 px a print size)
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import sharp from 'sharp';
import { repo } from './local.ts';

const METHOD =
  'Heat oil in a heavy kadai and splutter the mustard seeds. Add the chana dal and fry until golden, then the curry leaves, slit green chillies and a pinch of asafoetida. Add the turmeric and the cooled rice, fold gently so the grains stay whole, and season with salt. Take it off the heat, add the lemon juice and the roasted peanuts, and finish with chopped coriander. Rest for five minutes so the rice takes in the tempering before plating. Their are two mistake in this sentence to find.';

const mb = (n: number) => `${(n / 1_048_576).toFixed(1)} MB`;

async function harper(): Promise<void> {
  // harper.js exports only ES modules, so resolve it the ES way.
  const dist = dirname(fileURLToPath(import.meta.resolve('harper.js')));
  const wasm = readFileSync(join(dist, 'harper_wasm_bg.wasm'));
  console.log(
    `Harper WASM: ${mb(wasm.length)} raw, ${mb(gzipSync(wasm, { level: 9 }).length)} gzip, ${mb(brotliCompressSync(wasm, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length)} brotli`,
  );

  const { LocalLinter } = await import('harper.js');
  const { binary } = await import('harper.js/binary');
  const started = performance.now();
  const linter = new LocalLinter({ binary });
  await linter.setup();
  console.log(`Harper set-up: ${(performance.now() - started).toFixed(0)} ms`);
  const times: number[] = [];
  let found = 0;
  for (let i = 0; i < 15; i++) {
    const t = performance.now();
    found = (await linter.lint(METHOD)).length;
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  console.log(
    `Harper check of a ${METHOD.length}-character method: median ${times[7]?.toFixed(1)} ms, ${found} suggestions`,
  );
}

const DISHES = [
  'Lemon Rice',
  'Sambar',
  'Cabbage Poriyal',
  'Rava Kesari',
  'Minestrone',
  'Béchamel Sauce',
  'Croissant',
  'Chicken Chettinad',
  'Jeera Rice',
  'Cucumber Raita',
  'Crème Caramel',
  'Paneer Tikka',
  'Dal Makhani',
  'Vegetable Biryani',
  'Gazpacho',
  'Hollandaise',
  'Focaccia',
  'Fish Amritsari',
  'Palak Paneer',
  'Kheer',
  'Caesar Salad',
  'Ratatouille',
  'Pav Bhaji',
  'Masala Dosa',
  'Coconut Chutney',
  'Gulab Jamun',
  'Pasta Arrabbiata',
  'Chocolate Mousse',
  'Mushroom Soup',
  'Tandoori Roti',
];

/** A photo-like JPEG, `size` px on its long side, quality 82. */
async function photo(path: string, seed: number, size: number): Promise<void> {
  const w = size;
  const h = Math.round(size * 0.75);
  const hue = (seed * 47) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><radialGradient id="g" cx="${30 + (seed % 40)}%" cy="45%" r="70%"><stop offset="0" stop-color="hsl(${hue},70%,62%)"/><stop offset="0.6" stop-color="hsl(${(hue + 30) % 360},55%,40%)"/><stop offset="1" stop-color="hsl(${(hue + 200) % 360},30%,18%)"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${w / 2}" cy="${h / 2}" r="${h / 2.6}" fill="#f4efe6"/><circle cx="${w / 2}" cy="${h / 2}" r="${h / 3.6}" fill="hsl(${hue},65%,50%)"/></svg>`;
  // Noise makes the JPEG as hard to compress as a real photo.
  const noise = await sharp({
    create: {
      width: w,
      height: h,
      channels: 3,
      background: '#808080',
      noise: { type: 'gaussian', mean: 128, sigma: 28 },
    },
  })
    .png()
    .toBuffer();
  await sharp(Buffer.from(svg))
    .composite([{ input: noise, blend: 'overlay' }])
    .jpeg({ quality: 82, mozjpeg: true })
    .toFile(path);
}

async function journal(out: string, size: number): Promise<void> {
  mkdirSync(join(out, 'photos'), { recursive: true });
  copyFileSync(
    join(repo, 'packages', 'render-templates', 'journal', 'journal.typ'),
    join(out, 'journal.typ'),
  );
  const records = DISHES.map((dish, i) => ({
    dish,
    sheet: i + 1,
    date: `2026-${String(7 + Math.floor(i / 8)).padStart(2, '0')}-${String(1 + ((i * 3) % 27)).padStart(2, '0')}`,
    pax: 4,
    time: 25 + (i % 5) * 10,
    rating: 3 + (i % 3),
    marks: 6 + (i % 5),
    method: METHOD,
    lines: Array.from({ length: 8 + (i % 7) }, (_, n) => ({
      name: `Ingredient ${n + 1}`,
      qty: String(10 * (n + 1)),
      unit: n % 2 ? 'g' : 'ml',
      prep: 'Washed, chopped fine',
    })),
    photos: [0, 1, 2].map((p) => `photos/${i}-${p}.jpg`),
  }));
  for (const [i] of records.entries())
    for (const p of [0, 1, 2]) await photo(join(out, 'photos', `${i}-${p}.jpg`), i * 3 + p, size);
  writeFileSync(
    join(out, 'journal.json'),
    JSON.stringify({
      title: 'Food Production Journal',
      college: { name: 'Demo College of Hotel Management' },
      programme: 'BHM',
      semester: 1,
      student: { name: 'Demo Student', urn: '24HM00017', batch: 'BHM Year 1 · Batch B' },
      records,
    }),
  );
  console.log(`Wrote ${records.length} records and ${records.length * 3} photos to ${out}`);
}

const [command, out, size] = process.argv.slice(2);
if (command === 'harper') await harper();
else if (command === 'journal' && out) await journal(out, Number(size ?? 2048));
else throw new Error('Usage: node scripts/measure.ts harper | journal <out-dir> [photo-px]');
