// Renders a student's printed journal (J8, ADR-0006): the records they picked, in their order, in
// the design they chose. Every paper-sheet field (SPEC section 4), photos at print size, the
// digital sign-offs with blank spaces to sign by hand, and the review only as the college lets
// students see it (J8.3). Typst runs on a copy in a temporary folder, with a time limit; the
// file is kept 30 days.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { setting, type Db } from '@praxis/db';
import {
  formatQuantity,
  formatRupees,
  perPortionPaise,
  RECORD_STATUS,
  uuidv7,
} from '@praxis/shared';
import { keyFor, type Storage } from '@praxis/storage';
import sharp from 'sharp';

const run = promisify(execFile);
const RENDER = fileURLToPath(new URL('../../../packages/render-templates/', import.meta.url));
const TEMPLATES = join(RENDER, 'journal');
const FONTS = join(RENDER, 'fonts');
// ADR-0006 (amended in Phase 7): photos go in at print size, never the 2048 px screen size. A photo
// prints about 85 mm wide, so 1000 px is about 300 dpi.
const PRINT_PX = 1000;
const PRINT_QUALITY = 80;
// ADR-0006: a 30-dish journal renders in under 10 s; a minute means something is wrong.
const RENDER_TIMEOUT_MS = 60_000;
const KEEP_MS = 30 * 86_400_000;
const ZONE = 'Asia/Kolkata';

export interface JournalDeps {
  db: Db;
  storage: Storage;
  /** The Typst binary. */
  typst: string;
  tenantId: string;
}

const day = (date: Date | string) =>
  new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: ZONE,
  }).format(typeof date === 'string' ? new Date(`${date}T00:00:00+05:30`) : date);
const moment = (date: Date) =>
  new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: ZONE,
  }).format(date);
const amount = (value: string | number | null) =>
  value === null ? '' : formatQuantity(Number(value));

/** A sheet's cost for the journal: the sum of the saved amounts, per portion, and what is missing. */
function costingOf(
  lines: { amount_paise: number | null; is_unpriced: boolean; rate_price_paise: number | null }[],
  pax: number,
) {
  if (!lines.some((l) => l.rate_price_paise !== null || l.is_unpriced)) return null;
  const total = lines.reduce((sum, l) => sum + (l.amount_paise ?? 0), 0);
  const missing = lines.filter((l) => l.amount_paise === null && !l.is_unpriced).length;
  const portion = perPortionPaise(total, pax);
  return {
    total: formatRupees(total),
    portion: portion === null ? '' : formatRupees(portion),
    pax,
    missing,
  };
}

/** The journal's data, as the templates read it, and the files it needs from storage. */
export async function journalData(db: Db, exportId: string) {
  const exported = await db
    .selectFrom('pdf_exports')
    .select(['user_id', 'template_key'])
    .where('id', '=', exportId)
    .executeTakeFirstOrThrow();
  const items = await db
    .selectFrom('pdf_export_items')
    .select('record_id')
    .where('export_id', '=', exportId)
    .orderBy('position')
    .execute();
  const ids = items.map((i) => i.record_id);
  const [student, batch, college, branding, records, lines, photos, reviews, menus] =
    await Promise.all([
      db
        .selectFrom('users')
        .select(['name', 'urn'])
        .where('id', '=', exported.user_id)
        .executeTakeFirstOrThrow(),
      db
        .selectFrom('batch_members as m')
        .innerJoin('batches as b', 'b.id', 'm.batch_id')
        .innerJoin('programmes as p', 'p.id', 'b.programme_id')
        .select(['b.name as batch', 'p.name as programme'])
        .where('m.user_id', '=', exported.user_id)
        .where('m.member_kind', '=', 'student')
        .where('m.left_on', 'is', null)
        .executeTakeFirst(),
      db.selectFrom('tenants').select(['name']).executeTakeFirstOrThrow(),
      db
        .selectFrom('tenant_branding as t')
        .leftJoin('media as m', (on) =>
          on.onRef('m.id', '=', 't.logo_media_id').on('m.content_type', '=', 'image/jpeg'),
        )
        .select(['t.pdf_header_text', 'm.object_key as logo_key'])
        .executeTakeFirst(),
      // Only the student's own (J8.5), submitted or reviewed records, whatever the export lists.
      ids.length === 0
        ? []
        : db
            .selectFrom('work_records')
            .selectAll()
            .where('id', 'in', ids)
            .where('student_id', '=', exported.user_id)
            // A record returned for correction since the export was asked for is a draft again.
            .where('status', 'in', [RECORD_STATUS.submitted, RECORD_STATUS.reviewed])
            .execute(),
      ids.length === 0
        ? []
        : db
            .selectFrom('record_ingredient_lines as l')
            .leftJoin('units as u', 'u.id', 'l.unit_id')
            .leftJoin('units as ru', 'ru.id', 'l.rate_unit_id')
            .select([
              'l.record_id',
              'l.ingredient_name',
              'l.quantity',
              'u.code as unit',
              'l.mise_en_place',
              'l.rate_price_paise',
              'l.rate_quantity',
              'ru.code as rate_unit',
              'l.is_unpriced',
              'l.amount_paise',
            ])
            .where('l.record_id', 'in', ids)
            .where('l.removed_at', 'is', null)
            .orderBy('l.record_id')
            .orderBy('l.position')
            .execute(),
      ids.length === 0
        ? []
        : db
            .selectFrom('media')
            .select(['id', 'entity_id', 'object_key', 'credit_text'])
            .where('entity_id', 'in', ids)
            .where('kind', '=', 'dish_photo')
            .where('status', '=', 'ready')
            .orderBy('created_at')
            .execute(),
      ids.length === 0
        ? []
        : db
            .selectFrom('assessments')
            .selectAll()
            .where('record_id', 'in', ids)
            .where('status', '=', 'signed_off')
            .execute(),
      ids.length === 0
        ? []
        : db
            .selectFrom('work_records as r')
            .innerJoin('session_items as i', 'i.session_id', 'r.session_id')
            .innerJoin('dishes as d', 'd.id', 'i.dish_id')
            .select(['r.id as record_id', 'd.name'])
            .where('r.id', 'in', ids)
            .orderBy('i.position')
            .execute(),
    ]);
  // What students may see of reviews (J8.3), as on the screen (J7.3).
  const [enabled, showRating, showMarks] = await Promise.all([
    setting(db, 'marking.enabled'),
    setting(db, 'marking.show_rating'),
    setting(db, 'marking.show_marks'),
  ]);
  const units = new Map(
    (await db.selectFrom('units').select(['id', 'code']).execute()).map((u) => [u.id, u.code]),
  );
  const byId = new Map(records.map((r) => [r.id, r]));
  const files: { key: string; file: string }[] = [];
  const data = {
    college: {
      name: college.name,
      header: branding?.pdf_header_text ?? null,
      logo: branding?.logo_key ? 'logo.jpg' : null,
    },
    student: {
      name: student.name,
      urn: student.urn,
      programme: batch?.programme ?? null,
      batch: batch?.batch ?? null,
    },
    printedOn: day(new Date()),
    records: ids.flatMap((id) => {
      const r = byId.get(id);
      if (!r) return [];
      const review = reviews.find((a) => a.record_id === id);
      return [
        {
          sheet: r.sheet_no,
          dish: r.dish_name,
          kind: r.kind,
          date: day(r.record_on),
          semester: r.semester_no,
          pax: r.pax,
          time: r.cooking_time_min,
          temperature: r.temperature_c,
          // As it was at submission; a sheet submitted before that was kept prints today's (A65).
          menu: r.menu_names ?? menus.filter((m) => m.record_id === id).map((m) => m.name),
          lines: lines
            .filter((l) => l.record_id === id)
            .map((l, n) => ({
              no: n + 1,
              name: l.ingredient_name,
              quantity: amount(l.quantity),
              unit: l.unit ?? '',
              mise: l.mise_en_place ?? '',
              rate:
                l.rate_price_paise === null
                  ? ''
                  : `${formatRupees(l.rate_price_paise)} / ${amount(l.rate_quantity)} ${l.rate_unit ?? ''}`.trim(),
              cost:
                l.amount_paise !== null
                  ? formatRupees(l.amount_paise)
                  : l.is_unpriced
                    ? 'No price'
                    : '',
            })),
          // The amounts as saved (Phase 15b): the PDF shows what the sheet shows. A sheet from
          // before costing, with no rate anywhere, prints no cost.
          costing:
            r.kind === 'activity'
              ? null
              : costingOf(
                  lines.filter((l) => l.record_id === id),
                  r.pax,
                ),
          method: r.method,
          notes: r.notes,
          portions: r.yield_portions,
          portion:
            r.portion_size === null
              ? null
              : `${amount(r.portion_size)} ${units.get(r.portion_unit_id ?? '') ?? ''}`.trim(),
          photos: photos
            .filter((p) => p.entity_id === id)
            .map((p) => {
              const file = `photos/${p.id}.jpg`;
              files.push({ key: p.object_key, file });
              return { file, credit: p.credit_text };
            }),
          signoff:
            r.submitted_at && r.signoff_name
              ? { name: r.signoff_name, when: moment(r.submitted_at) }
              : null,
          review: review
            ? {
                feedback: review.feedback,
                ...(enabled && showRating && review.rating !== null
                  ? { rating: review.rating }
                  : {}),
                ...(enabled &&
                showMarks &&
                review.marks_awarded !== null &&
                review.marks_max !== null
                  ? { marks: `${amount(review.marks_awarded)} / ${amount(review.marks_max)}` }
                  : {}),
                signoff:
                  review.signoff_name && review.signed_off_at
                    ? { name: review.signoff_name, when: moment(review.signed_off_at) }
                    : null,
              }
            : null,
        },
      ];
    }),
  };
  if (branding?.logo_key) files.push({ key: branding.logo_key, file: 'logo.jpg' });
  return { data, files, userId: exported.user_id, template: exported.template_key };
}

/** The number of pages in a PDF Typst wrote. */
export function pageCount(pdf: Buffer): number | null {
  const found = pdf.toString('latin1').match(/\/Type\s*\/Page(?![a-z])/g);
  return found ? found.length : null;
}

/**
 * Renders one export and keeps the file. Returns false when there was nothing to do (already
 * rendered, or gone). Throws on failure; the caller decides whether to try again.
 */
export async function renderExport(deps: JournalDeps, exportId: string): Promise<boolean> {
  const { db, storage, typst, tenantId } = deps;
  const claimed = await db
    .updateTable('pdf_exports')
    .set({ status: 'rendering' })
    .where('id', '=', exportId)
    .where('status', 'in', ['queued', 'rendering'])
    .returning('id')
    .executeTakeFirst();
  if (!claimed) return false;
  const work = await mkdtemp(join(tmpdir(), 'praxis-journal-'));
  try {
    const { data, files, userId, template } = await journalData(db, exportId);
    await mkdir(join(work, 'photos'));
    for (const { key, file } of files) {
      const bytes = await storage.get(key);
      if (!bytes) throw new Error(`A file of the journal is missing: ${file}`);
      const print = await sharp(bytes)
        .rotate()
        .resize({ width: PRINT_PX, height: PRINT_PX, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: PRINT_QUALITY })
        .toBuffer();
      await writeFile(join(work, file), print);
    }
    await writeFile(join(work, 'journal.json'), JSON.stringify(data));
    await copyFile(join(TEMPLATES, 'lib.typ'), join(work, 'lib.typ'));
    await copyFile(join(TEMPLATES, `${template}.typ`), join(work, `${template}.typ`));
    await run(
      typst,
      [
        'compile',
        '--root',
        work,
        '--font-path',
        FONTS,
        '--ignore-system-fonts',
        join(work, `${template}.typ`),
        join(work, 'journal.pdf'),
      ],
      { timeout: RENDER_TIMEOUT_MS, maxBuffer: 1_048_576 },
    );
    const pdf = await readFile(join(work, 'journal.pdf'));
    const mediaId = uuidv7();
    const key = keyFor('pdf_export', tenantId, mediaId, 'journal');
    await storage.put(key, pdf);
    const sha256 = createHash('sha256').update(pdf).digest();
    const pages = pageCount(pdf);
    const expires = new Date(Date.now() + KEEP_MS);
    // The photos it printed (the college's logo apart).
    const printed = files.filter((f) => f.file !== 'logo.jpg').map((f) => f.key);
    const recorded = await db
      .transaction()
      .execute(async (trx) => {
        // A photo taken down while this was made (audit A35): the take-down waits on these locks,
        // then expires the journal; one taken down first sends this back to be made again.
        if (printed.length > 0) {
          const still = await trx
            .selectFrom('media')
            .select('id')
            .where('object_key', 'in', printed)
            .where('status', '=', 'ready')
            .forShare()
            .execute();
          if (still.length < printed.length) return false;
        }
        await trx
          .insertInto('media')
          .values({
            id: mediaId,
            kind: 'pdf_export',
            owner_user_id: userId,
            entity_type: 'pdf_export',
            entity_id: exportId,
            object_key: key,
            content_type: 'application/pdf',
            byte_size: pdf.length,
            sha256,
            status: 'ready',
            delete_after: expires,
          })
          .execute();
        await trx
          .updateTable('pdf_exports')
          .set({
            status: 'ready',
            media_id: mediaId,
            sha256,
            page_count: pages,
            byte_size: pdf.length,
            expires_at: expires,
            error: null,
          })
          .where('id', '=', exportId)
          .execute();
        await trx
          .insertInto('notifications')
          .values({
            user_id: userId,
            type: 'export_ready',
            title: 'Your journal is ready to download',
            body: `${data.records.length} records${pages ? `, ${pages} pages` : ''}. It is kept for 30 days.`,
            link: '/journal',
          })
          .execute();
        return true;
      })
      .catch(async (error: unknown) => {
        // Not recorded: nothing else would find the file, so it goes now (audit A93).
        await storage.remove(key).catch(() => undefined);
        throw error;
      });
    if (!recorded) {
      await storage.remove(key);
      return await renderExport(deps, exportId);
    }
    return true;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** After the last try: the export failed, and the student is told in words they can act on. */
export async function markExportFailed(db: Db, exportId: string): Promise<void> {
  const row = await db
    .updateTable('pdf_exports')
    .set({
      status: 'failed',
      error: 'The journal could not be made. Make it again; if it fails again, tell your college.',
    })
    .where('id', '=', exportId)
    .where('status', 'in', ['queued', 'rendering'])
    .returning('user_id')
    .executeTakeFirst();
  if (!row) return;
  await db
    .insertInto('notifications')
    .values({
      user_id: row.user_id,
      type: 'export_failed',
      title: 'Your journal could not be made',
      body: 'Open your journal to make it again.',
      link: '/journal',
    })
    .execute();
}
