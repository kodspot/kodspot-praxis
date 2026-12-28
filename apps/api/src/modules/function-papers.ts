// A function's official paper (Phase 23c; Kishan, 24 Dec 2026). The working plan stays open to
// change; "Issue" freezes it as a numbered version, and the prospectus is printed from a version,
// in the layout of the college's paper form. A change after that is the next version, and the
// earlier one prints as replaced. A print of a function that is not permitted says so across the
// page, so no one takes an old paper for a standing permission. The signed-copy tick names the
// version it is on. Also the month's prospectuses as one paper.
import type { ServerResponse } from 'node:http';
import { sql, writeAudit, type Db } from '@praxis/db';
import {
  can,
  formatRupees,
  FUNCTION_STATUS,
  functionNumber,
  prospectusStamp,
  type RequestUser,
} from '@praxis/shared';
import type { Storage } from '@praxis/storage';
import { z } from 'zod';
import { renderPaper, type College, type Paper, type ProspectusPage } from '../function-print.ts';
import { HttpError, type Router } from '../routes.ts';
import { setting } from '../settings.ts';
import { askerGone, CardsBusy } from '../share-card.ts';
import { addUpdate } from './function-team.ts';
import { menuOf, rows, sees, zoneOf, type Row } from './functions.ts';

const S = FUNCTION_STATUS;
const notFound = () => new HttpError(404, 'not_found', 'There is no such banquet order.');
const Day = z.iso
  .date()
  .refine((d) => d >= '2000-01-01' && d <= '2100-12-31', 'Use a date from 2000 to 2100.');
/** The most prospectuses in one paper: a busy month is 40. */
const PRINT_CAP = 150;

/** A day in words, as a paper reads: "Friday, 23 May 2031". */
export const dayInWords = (day: string | null): string =>
  day
    ? new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : '';
export const momentInWords = (at: Date | string, zone: string): string =>
  new Date(at).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: zone,
  });

/** What is frozen when a version is issued: the paper's fields in words, and staff as ids with
 * their names of that day (audit A65; erasure rewrites a name, never the paper's date). */
const Snapshot = z.object({
  page: z.object({
    partyName: z.string(),
    billTo: z.string(),
    paymentMode: z.string(),
    nature: z.string(),
    heldOn: z.string(),
    timings: z.string(),
    bookedOn: z.string(),
    venue: z.string(),
    seating: z.string(),
    pax: z.string(),
    menu: z.array(z.string()),
    /** The same lines under their courses (Phase 24); absent on a menu with no course. */
    menuCourses: z.array(z.object({ course: z.string(), lines: z.array(z.string()) })).optional(),
    price: z.string(),
    service: z.string(),
    vips: z.string(),
    bookedBy: z.string(),
    mobile: z.string(),
    idCopy: z.string(),
    special: z.string(),
    flowers: z.string(),
    entranceExit: z.string(),
    others: z.string(),
    visitorBook: z.string(),
    note: z.string(),
  }),
  inChargeId: z.string(),
  permittedBy: z.string().nullable(),
  permittedAt: z.string().nullable(),
  /** The names as they were when it was issued; absent on versions issued before (audit A65). */
  inChargeName: z.string().optional(),
  permittedByName: z.string().nullable().optional(),
  issuedByName: z.string().optional(),
  /** The notes at its foot when it was issued (audit A40); absent on versions issued before. */
  notes: z.array(z.string()).optional(),
});
type Snapshot = z.infer<typeof Snapshot>;

/** The college's notes for the foot of a prospectus, as they are today. */
const notesNow = async (db: Db) =>
  (await setting(db, 'functions.print_notes')).split('\n').filter((l) => l.trim());

async function snapshotOf(db: Db, r: Row): Promise<Snapshot> {
  const menu = await menuOf(db, r.id);
  // Course by course, in serving order; lines with no course come last, under no heading.
  const courses: { course: string; lines: string[] }[] = [];
  // A dish not cooked for everyone says for how many: the kitchen works from this paper too.
  const lineOf = (m: (typeof menu)[number]) =>
    m.pax === null || m.pax === r.pax_max ? m.name : `${m.name} (for ${m.pax})`;
  for (const m of menu) {
    const course = m.course ?? '';
    const last = courses.at(-1);
    if (last?.course === course) last.lines.push(lineOf(m));
    else courses.push({ course, lines: [lineOf(m)] });
  }
  return {
    page: {
      partyName: r.party_name ?? '',
      billTo: r.bill_to ?? '',
      paymentMode: r.payment_mode ?? '',
      nature: r.nature,
      heldOn: dayInWords(r.held_on),
      timings: r.start_time ? `${r.start_time}${r.end_time ? ` to ${r.end_time}` : ''}` : '',
      bookedOn: dayInWords(r.booked_on),
      venue: r.lab_name ?? r.venue ?? '',
      seating: r.seating ?? '',
      pax:
        r.pax_max === null
          ? ''
          : r.pax_min !== null && r.pax_min !== r.pax_max
            ? `Min: ${r.pax_min}   Max: ${r.pax_max}`
            : String(r.pax_max),
      menu: menu.map(lineOf),
      ...(menu.some((m) => m.course !== null) ? { menuCourses: courses } : {}),
      price: r.price_paise === null ? '' : formatRupees(r.price_paise),
      service: r.service ?? '',
      vips: r.vips ?? '',
      bookedBy: r.booked_by ?? '',
      mobile: r.party_mobile ?? '',
      idCopy: r.id_copy_collected ? 'ID copy collected' : 'ID copy not collected',
      special: r.special_arrangements ?? '',
      flowers: r.flowers ?? '',
      entranceExit: r.entrance_exit ?? '',
      others: r.other_arrangements ?? '',
      visitorBook: r.visitor_book ?? '',
      note: r.note ?? '',
    },
    inChargeId: r.in_charge_id,
    inChargeName: r.in_charge_name,
    notes: await notesNow(db),
    permittedBy: r.permitted !== null ? r.permitted_by : null,
    permittedByName: r.permitted !== null ? r.permitted_by_name : null,
    permittedAt:
      r.permitted !== null && r.permitted_at ? new Date(r.permitted_at).toISOString() : null,
  };
}

/** What a version is compared by: the paper, who is in charge and the permission it cites. */
const sameAs = (s: Snapshot | undefined) =>
  JSON.stringify(s ? [s.page, s.inChargeId, s.permittedAt] : null);

/** A stored version as the paper needs it; one written in a shape no longer read is said plainly. */
function readSnapshot(stored: unknown): Snapshot {
  const read = Snapshot.safeParse(stored);
  if (!read.success)
    throw new HttpError(
      409,
      'conflict',
      'An older version of this prospectus can no longer be printed. Issue a new version.',
    );
  return read.data;
}

/** The college as its papers show it: its name, the lines under it, and its logo if it has one. */
export async function collegeFor(
  db: Db,
  storage: Storage | undefined,
  tenant: { name: string },
): Promise<College> {
  const branding = await db
    .selectFrom('tenant_branding as t')
    .leftJoin('media as m', (on) =>
      on.onRef('m.id', '=', 't.logo_media_id').on('m.content_type', '=', 'image/jpeg'),
    )
    .select(['t.pdf_header_text', 'm.object_key as logo_key'])
    .executeTakeFirst();
  return {
    name: tenant.name,
    header: branding?.pdf_header_text ?? null,
    logo: branding?.logo_key && storage ? await storage.get(branding.logo_key) : null,
  };
}

/**
 * One of the module's papers, with a clean answer when printing is not set up or is busy. One
 * whose asker has gone by its turn is not made (audit A71); the closed connection gets no answer.
 */
export async function makePaper(
  typst: string | undefined,
  college: College,
  paper: Paper,
  reply: { raw: ServerResponse },
): Promise<Buffer> {
  if (!typst) throw new HttpError(503, 'unavailable', 'Printing is not set up on this server yet.');
  let pdf: Buffer | null;
  try {
    pdf = await renderPaper(typst, college, paper, askerGone(reply));
  } catch (error) {
    if (error instanceof CardsBusy)
      throw new HttpError(503, 'busy', 'Many papers are being made. Try again in a moment.');
    throw error;
  }
  if (!pdf) throw new HttpError(499, 'gone', 'The page closed before the paper was made.');
  return pdf;
}

/** The permission stands: permitted, or permitted with a change waiting for the principal. */
const inForce = (r: Row) =>
  r.status === S.permitted ||
  r.status === S.completed ||
  (r.status === S.awaiting && r.permitted !== null);

interface VersionRow {
  version_no: number;
  snapshot: unknown;
  issued_by: string;
  issued_at: Date;
  signed_at: Date | null;
}
const versionsOf = (db: Db, functionIds: string[]) =>
  functionIds.length === 0
    ? Promise.resolve([])
    : db
        .selectFrom('function_versions as v')
        .innerJoin('users as u', 'u.id', 'v.issued_by')
        .leftJoin('users as s', 's.id', 'v.signed_by')
        .select([
          'v.function_id',
          'v.version_no',
          'v.snapshot',
          'v.issued_by',
          'v.issued_at',
          'v.signed_at',
          'u.name as issued_by_name',
          's.name as signed_by_name',
        ])
        .where('v.function_id', 'in', functionIds)
        .orderBy('v.version_no')
        .execute();

/** The page as it prints: a frozen version, or the working plan. */
const pageOf = (
  r: Row,
  zone: string,
  snapshot: Snapshot,
  names: Map<string, string>,
  version: (VersionRow & { issued_by_name: string }) | null,
  latest: number,
  liveNotes: string[],
): ProspectusPage => ({
  ...snapshot.page,
  number: functionNumber(r.number_prefix, r.number_year, r.number_seq),
  notes: snapshot.notes ?? liveNotes,
  stamp: prospectusStamp(
    r.status,
    inForce(r),
    version
      ? {
          version: version.version_no,
          latest,
          // The permission the version was issued under is the one that stands now.
          samePermission:
            snapshot.permittedAt !== null &&
            r.permitted_at !== null &&
            new Date(r.permitted_at).toISOString() === snapshot.permittedAt,
        }
      : null,
  ),
  inCharge: snapshot.inChargeName ?? names.get(snapshot.inChargeId) ?? '',
  permitted:
    // The working plan while a change waits: the permission covers the earlier terms, not these.
    !version && r.status === S.awaiting && r.permitted !== null
      ? 'A change to what was permitted waits for the principal in Praxis.'
      : snapshot.permittedAt && inForce(r)
        ? `Permitted in Praxis by ${snapshot.permittedByName ?? names.get(snapshot.permittedBy ?? '') ?? 'the principal'} on ${momentInWords(snapshot.permittedAt, zone)}.`
        : r.status === S.withdrawn
          ? 'The permission given in Praxis has been withdrawn.'
          : 'Not permitted in Praxis.',
  version: version
    ? `Version ${version.version_no}, issued ${momentInWords(version.issued_at, zone)} by ${snapshot.issuedByName ?? version.issued_by_name}.${version.signed_at ? ' A signed copy of this version is on file.' : ''}`
    : 'Printed from the working plan: not an issued version.',
});

export function registerFunctionPapers(
  router: Router,
  db: Db,
  storage: Storage | undefined,
  typst: string | undefined,
): void {
  const requireSeer = async (user: RequestUser) => {
    if (!(await setting(db, 'functions.enabled')) || !sees(user)) throw notFound();
  };
  const namesOf = async (ids: (string | null)[]) => {
    const wanted = [...new Set(ids.filter((x): x is string => x !== null))];
    if (wanted.length === 0) return new Map<string, string>();
    const found = await db
      .selectFrom('users')
      .select(['id', 'name'])
      .where('id', 'in', wanted)
      .execute();
    return new Map(found.map((u) => [u.id, u.name]));
  };
  const paper = async (
    college: College,
    zone: string,
    items: ProspectusPage[],
    reply: { raw: ServerResponse },
  ) =>
    makePaper(
      typst,
      college,
      {
        kind: 'prospectus',
        footer: `${college.name} · printed ${momentInWords(new Date(), zone)} · Praxis`,
        items,
      },
      reply,
    );

  const IdParams = z.object({ id: z.uuid().toLowerCase() });
  const VersionView = z.object({
    no: z.number(),
    issuedAt: z.string(),
    issuedBy: z.string(),
    signedAt: z.string().nullable(),
    signedBy: z.string().nullable(),
  });

  // A function's issued versions, whether its paper stands, and whether the plan has moved on.
  router.guarded({
    method: 'GET',
    url: '/api/functions/:id/versions',
    permission: 'functions.read',
    params: IdParams,
    response: z.object({
      versions: z.array(VersionView),
      /** The principal's permission stands: an issued version may be worked from. */
      inForce: z.boolean(),
      /** The plan differs from the latest version (or none is issued yet). */
      pending: z.boolean(),
      mayIssue: z.boolean(),
    }),
    handler: async ({ user, params }) => {
      await requireSeer(user);
      const row = await rows(db, await zoneOf(db))
        .where('f.id', '=', params.id)
        .executeTakeFirst();
      if (!row) throw notFound();
      const versions = await versionsOf(db, [row.id]);
      const latest = versions.at(-1);
      const pending =
        !latest ||
        sameAs(Snapshot.safeParse(latest.snapshot).data) !== sameAs(await snapshotOf(db, row));
      return {
        versions: versions.map((v) => ({
          no: v.version_no,
          issuedAt: new Date(v.issued_at).toISOString(),
          issuedBy: v.issued_by_name,
          signedAt: v.signed_at ? new Date(v.signed_at).toISOString() : null,
          signedBy: v.signed_by_name,
        })),
        inForce: inForce(row),
        pending,
        // Only what the principal has permitted is issued; a change that waits is not.
        mayIssue: can(user, 'functions.manage') && row.status === S.permitted && pending,
      };
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/functions/:id/issue',
    permission: 'functions.manage',
    params: IdParams,
    response: z.object({ no: z.number() }),
    handler: async ({ user, params, req }) => {
      await requireSeer(user);
      const zone = await zoneOf(db);
      return db.transaction().execute(async (trx) => {
        const row = await rows(trx, zone)
          .where('f.id', '=', params.id)
          .forUpdate('f')
          .executeTakeFirst();
        if (!row) throw notFound();
        if (row.status !== S.permitted)
          throw new HttpError(
            409,
            'conflict',
            row.status === S.awaiting && row.permitted !== null
              ? 'A change waits for the principal. Issue the new version once it is permitted.'
              : 'Only a banquet order the principal has permitted is issued.',
          );
        const snapshot = await snapshotOf(trx, row);
        const last = await trx
          .selectFrom('function_versions')
          .select(['version_no', 'snapshot'])
          .where('function_id', '=', row.id)
          .orderBy('version_no', 'desc')
          .limit(1)
          .executeTakeFirst();
        if (last && sameAs(Snapshot.safeParse(last.snapshot).data) === sameAs(snapshot))
          throw new HttpError(
            409,
            'conflict',
            `Nothing on the paper has changed since version ${last.version_no}.`,
          );
        const no = (last?.version_no ?? 0) + 1;
        await trx
          .insertInto('function_versions')
          .values({
            function_id: row.id,
            version_no: no,
            snapshot: JSON.stringify({ ...snapshot, issuedByName: user.name }),
            issued_by: user.id,
          })
          .execute();
        await addUpdate(
          trx,
          row.id,
          {
            kind: 'terms',
            body: `Version ${no} of the prospectus is issued.`,
            audience: 'planners',
          },
          user.id,
        );
        await writeAudit(trx, {
          actorId: user.id,
          action: 'function.issued',
          entityType: 'function',
          entityId: row.id,
          after: { version: no },
          requestId: req.id,
        });
        return { no };
      });
    },
  });

  // The signed copy is on file: ticked on the version that was signed, by whoever files it.
  router.guarded({
    method: 'POST',
    url: '/api/functions/:id/versions/:no/signed',
    permission: 'functions.manage',
    params: z.object({ id: z.uuid().toLowerCase(), no: z.coerce.number().int().min(1).max(999) }),
    body: z.object({ signed: z.boolean() }),
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, body, req }) => {
      await requireSeer(user);
      return db.transaction().execute(async (trx) => {
        const done = await trx
          .updateTable('function_versions')
          .set(
            body.signed
              ? { signed_at: new Date(), signed_by: user.id }
              : { signed_at: null, signed_by: null },
          )
          .where('function_id', '=', params.id)
          .where('version_no', '=', params.no)
          .returning('id')
          .executeTakeFirst();
        if (!done) throw notFound();
        await writeAudit(trx, {
          actorId: user.id,
          action: 'function.signed_copy',
          entityType: 'function',
          entityId: params.id,
          after: { version: params.no, signed: body.signed },
          requestId: req.id,
        });
        return { ok: true as const };
      });
    },
  });

  // One function's prospectus: an issued version, or (no version given) the working plan, which
  // always says across the page that it is not an issued paper.
  router.guarded({
    method: 'GET',
    url: '/api/functions/:id/prospectus',
    permission: 'functions.read',
    params: IdParams,
    query: z.object({ version: z.coerce.number().int().min(1).max(999).optional() }),
    rateLimit: { max: 120, timeWindow: '1 hour', per: 'session' },
    handler: async ({ user, params, query, req, reply }) => {
      await requireSeer(user);
      const zone = await zoneOf(db);
      const row = await rows(db, zone).where('f.id', '=', params.id).executeTakeFirst();
      if (!row || !req.tenant) throw notFound();
      const versions = await versionsOf(db, [row.id]);
      const version = query.version
        ? versions.find((v) => v.version_no === query.version)
        : undefined;
      if (query.version && !version) throw notFound();
      const snapshot = version ? readSnapshot(version.snapshot) : await snapshotOf(db, row);
      const names = await namesOf([snapshot.inChargeId, snapshot.permittedBy]);
      const pdf = await paper(
        await collegeFor(db, storage, req.tenant),
        zone,
        [
          pageOf(
            row,
            zone,
            snapshot,
            names,
            version ?? null,
            versions.at(-1)?.version_no ?? 0,
            await notesNow(db),
          ),
        ],
        reply,
      );
      await writeAudit(db, {
        actorId: user.id,
        action: 'function.printed',
        entityType: 'function',
        entityId: row.id,
        after: { version: version?.version_no ?? null },
        requestId: req.id,
      });
      return reply
        .header('cache-control', 'private, no-store')
        .header('content-type', 'application/pdf')
        .header(
          'content-disposition',
          `attachment; filename="prospectus-${row.number_year}-${String(row.number_seq).padStart(3, '0')}${version ? `-v${version.version_no}` : '-draft'}.pdf"`,
        )
        .send(pdf);
    },
  });

  // The prospectuses of a day, a month or any period as one paper, in the order they were held:
  // each function's latest issued version, or its working plan marked as not issued. Drafts that
  // never went to the principal are left out.
  router.guarded({
    method: 'GET',
    url: '/api/functions/prospectuses',
    permission: 'functions.read',
    query: z.object({ from: Day, to: Day }),
    rateLimit: { max: 30, timeWindow: '1 hour', per: 'session' },
    handler: async ({ user, query, req, reply }) => {
      await requireSeer(user);
      if (query.to < query.from)
        throw new HttpError(400, 'invalid_request', 'The period ends before it starts.');
      const zone = await zoneOf(db);
      const found = await rows(db, zone)
        .where('f.held_on', '>=', query.from)
        .where('f.held_on', '<=', query.to)
        .where('f.status', '!=', S.draft)
        .orderBy('f.held_on')
        .orderBy('f.starts_at')
        .orderBy(sql`f.number_year, f.number_seq`)
        .limit(PRINT_CAP + 1)
        .execute();
      if (!req.tenant) throw notFound();
      if (found.length === 0)
        throw new HttpError(404, 'not_found', 'No banquet order was held in that period.');
      // Never a paper that looks complete and is not.
      if (found.length > PRINT_CAP)
        throw new HttpError(
          400,
          'invalid_request',
          `That period has more than ${PRINT_CAP} banquet orders. Print a shorter period.`,
        );
      const versions = await versionsOf(
        db,
        found.map((r) => r.id),
      );
      const liveNotes = await notesNow(db);
      const pages: { row: Row; snapshot: Snapshot; version: (typeof versions)[number] | null }[] =
        [];
      for (const row of found) {
        const version = versions.findLast((v) => v.function_id === row.id) ?? null;
        pages.push({
          row,
          version,
          snapshot: version ? readSnapshot(version.snapshot) : await snapshotOf(db, row),
        });
      }
      const names = await namesOf(
        pages.flatMap((p) => [p.snapshot.inChargeId, p.snapshot.permittedBy]),
      );
      const pdf = await paper(
        await collegeFor(db, storage, req.tenant),
        zone,
        pages.map((p) =>
          pageOf(p.row, zone, p.snapshot, names, p.version, p.version?.version_no ?? 0, liveNotes),
        ),
        reply,
      );
      await writeAudit(db, {
        actorId: user.id,
        action: 'function.printed_many',
        entityType: 'tenant_settings',
        after: { from: query.from, to: query.to, functions: found.length },
        requestId: req.id,
      });
      return reply
        .header('cache-control', 'private, no-store')
        .header('content-type', 'application/pdf')
        .header(
          'content-disposition',
          `attachment; filename="prospectuses-${query.from}-to-${query.to}.pdf"`,
        )
        .send(pdf);
    },
  });
}
