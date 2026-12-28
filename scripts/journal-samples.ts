// The three journal designs (J8) rendered from synthetic data: sample PDFs to print and judge by eye,
// and the preview pictures the journal screen shows.
//   node scripts/journal-samples.ts <out-dir> [records]            (PDFs and timings)
//   node scripts/journal-samples.ts <out-dir> [records] --previews (also apps/web/public/journal/*.png)
//   node scripts/journal-samples.ts <out-dir> 30 --budget          (J8.6: three photo-like photos per
//     dish; fails if a design takes 10 s or more, or its PDF reaches 25 MB, as ADR-0006 sets)
//   node scripts/journal-samples.ts <out-dir> 40 --most            (the largest journal the API takes:
//     120 photo-like photos; run inside the worker's memory limit, which kills it if it needs more)
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import sharp from 'sharp';
import { localDir, repo } from './local.ts';

const TEMPLATES = ['mise', 'pass', 'glasshouse'] as const;
const templates = join(repo, 'packages', 'render-templates', 'journal');
const fonts = join(repo, 'packages', 'render-templates', 'fonts');
const typst =
  process.env.TYPST_BIN ??
  join(localDir, 'typst', process.platform === 'win32' ? 'typst.exe' : 'typst');

const DISHES = ['Lemon Rice', 'Sambar', 'Rava Kesari', 'Minestrone', 'Béchamel Sauce', 'Croissant'];
const METHOD =
  'Heat oil in a heavy kadai and splutter the mustard seeds.\nAdd the chana dal and fry until golden, then the curry leaves and a pinch of asafoetida.\nFold in the cooled rice and season. Finish with lemon juice and chopped coriander.';

const budget = process.argv.includes('--budget');
const most = process.argv.includes('--most');
/** Photos as hard to compress as real ones, three to a dish. */
const realistic = budget || most;
const previews = process.argv.includes('--previews');

/** A photo-like JPEG as the worker embeds it (1000 px, quality 80: apps/worker/src/journal.ts). For
 * the budget, with noise so it compresses like a real photo. */
async function photo(path: string, seed: number): Promise<void> {
  const hue = (seed * 47) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="750"><rect width="100%" height="100%" fill="hsl(${hue},45%,35%)"/><circle cx="500" cy="375" r="285" fill="#f4efe6"/><circle cx="500" cy="375" r="210" fill="hsl(${(hue + 30) % 360},65%,50%)"/></svg>`;
  const picture = sharp(Buffer.from(svg));
  if (realistic)
    picture.composite([
      {
        input: await sharp({
          create: {
            width: 1000,
            height: 750,
            channels: 3,
            background: '#808080',
            noise: { type: 'gaussian', mean: 128, sigma: 28 },
          },
        })
          .png()
          .toBuffer(),
        blend: 'overlay',
      },
    ]);
  await picture.jpeg({ quality: 80 }).toFile(path);
}

const [out, count] = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
if (!out)
  throw new Error('Usage: node scripts/journal-samples.ts <out-dir> [records] [--previews]');
const records = Number(count ?? 30);
mkdirSync(join(out, 'photos'), { recursive: true });
const data = {
  college: { name: 'Demo College of Hotel Management', header: null, logo: null },
  student: { name: 'Demo Student', urn: '24HM00017', programme: 'BHM', batch: 'Year 1 · Batch B' },
  printedOn: '5 December 2026',
  records: await Promise.all(
    Array.from({ length: records }, async (_, i) => {
      // The first dish has photos and a review, so the previews show a full page.
      const photos = Array.from(
        { length: realistic ? 3 : (i + 3) % 4 },
        (__, p) => `photos/${i}-${p}.jpg`,
      );
      for (const [p, file] of photos.entries()) await photo(join(out, file), i * 4 + p);
      return {
        sheet: i + 1,
        dish: DISHES[i % DISHES.length] ?? 'Dish',
        date: `${1 + (i % 27)} Aug 2026`,
        semester: 1,
        pax: 4,
        time: 25 + (i % 5) * 10,
        temperature: i % 2 ? 180 : null,
        menu: DISHES.slice(0, 2 + (i % 3)),
        lines: Array.from({ length: 6 + (i % 8) }, (__, n) => ({
          no: n + 1,
          name: `Ingredient ${n + 1}`,
          quantity: String(10 * (n + 1)),
          unit: n % 2 ? 'g' : 'ml',
          mise: n % 3 ? 'Washed, chopped fine' : '',
        })),
        method: METHOD,
        notes: i % 3 ? '' : 'Rest the rice before plating.',
        portions: 4,
        portion: '150 g',
        photos: photos.map((file, p) => ({ file, credit: p === 0 ? 'Chef Asha' : null })),
        signoff: { name: 'Demo Student', when: `${1 + (i % 27)} Aug 2026, 11:40` },
        review:
          i % 2 === 0
            ? {
                feedback: 'Good tempering. Season a little earlier.',
                rating: 4,
                marks: '8.5 / 10',
                signoff: { name: 'Demo Professor', when: `${2 + (i % 27)} Aug 2026, 16:05` },
              }
            : null,
      };
    }),
  ),
};
writeFileSync(join(out, 'journal.json'), JSON.stringify(data));
copyFileSync(join(templates, 'lib.typ'), join(out, 'lib.typ'));

for (const name of TEMPLATES) {
  copyFileSync(join(templates, `${name}.typ`), join(out, `${name}.typ`));
  const args = ['compile', '--root', out, '--font-path', fonts, '--ignore-system-fonts'];
  const started = performance.now();
  execFileSync(typst, [...args, join(out, `${name}.typ`), join(out, `${name}.pdf`)], {
    stdio: 'inherit',
  });
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  const mb = (statSync(join(out, `${name}.pdf`)).size / 1_048_576).toFixed(1);
  console.log(`${name}: ${records} records in ${seconds} s, ${mb} MB`);
  if (budget && (Number(seconds) >= 10 || Number(mb) >= 25)) {
    console.error(`${name} is over the J8.6 budget (under 10 s and under 25 MB).`);
    process.exitCode = 1;
  }
  if (previews) {
    // The first dish page, small: what the journal screen shows for each design.
    const pictures = join(repo, 'apps', 'web', 'public', 'journal');
    mkdirSync(pictures, { recursive: true });
    execFileSync(
      typst,
      [
        ...args,
        '--format',
        'png',
        '--pages',
        '3',
        '--ppi',
        '48',
        join(out, `${name}.typ`),
        join(pictures, `${name}.png`),
      ],
      { stdio: 'inherit' },
    );
  }
}
