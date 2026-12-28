// A student's record (J4): one sheet for one dish in one session. The header and ingredient lines
// are copied from the catalogue when it is made, so the catalogue never changes it (J2.4) and it
// never changes the catalogue (J4.3). Only its student writes it; the professors who teach the
// batch and the principal read it. Saves follow the offline sync rules of ADR-0004.
import { createHash } from 'node:crypto';
import { recordStatus, sql, writeAudit, type Db } from '@praxis/db';
import {
  ASSESSMENT_STATUS,
  can,
  ITEM_STATUS,
  lineCost,
  MAX_PRICE_PAISE,
  normalizeName,
  RATE_SOURCES,
  roundPack,
  RECORD_STATUS,
  REQUEST_STATUS,
  scaleQuantity,
  SESSION_STATUS,
  setResourceRule,
  type RequestUser,
} from '@praxis/shared';
import { z } from 'zod';
import { createIngredient, IngredientInput, lockNames, nameClash } from '../catalogue.ts';
import { HttpError, type Router } from '../routes.ts';
import { reviewOf, ReviewView, studentSees } from './marking.ts';
import { photosOf, PhotoView } from './photos.ts';
import { setting } from '../settings.ts';
import { storeOfSession, syncAfter, type Team } from '../stock-usage.ts';
import { batchMembers, LabDay, uploadClosesAt } from './sessions.ts';

setResourceRule(
  'records.read',
  (user, record) =>
    record.studentId === user.id ||
    user.permissions.has('academic.manage') ||
    (Array.isArray(record.facultyIds) && record.facultyIds.includes(user.id)),
);
setResourceRule('records.write', (user, record) => record.studentId === user.id);

const MAX_LINES = 200;
/** Conflict revisions kept per record and section. */
const KEPT_REVISIONS = 20;
const MAX_OPEN_REQUESTS = 20;
const MAX_REQUESTS_A_DAY = 60;
const QUEUE = 200;
const IdParams = z.object({ id: z.uuid() });
/** Which team of a dish a sheet joins (Phase 21a): a team's number, or one of their own. */
const TeamChoice = z.union([z.literal('alone'), z.number().int().min(1).max(40)]);
/**
 * A student's app also sends 'ask': if others are on the dish already, the server answers 409
 * `choose_team` with the teams, and the student chooses. The server decides, not the menu the phone
 * holds, which may be old or (a dish from the syllabus) not list the dish at all (review, 21 Dec 2026).
 */
const StudentTeamChoice = z.union([TeamChoice, z.literal('ask')]);
const Name = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((name) => normalizeName(name).length <= 120, 'Too long');
const Quantity = z.number().min(0.001).max(999_999);
/** A line's own rate (Phase 15b): a price for a pack, and where the student found it. */
const LineRate = z.object({
  pricePaise: z.number().int().min(0).max(MAX_PRICE_PAISE),
  // Rounded as the column keeps it, so the phone and the stored amount agree.
  quantity: Quantity.transform(roundPack),
  unitId: z.uuid(),
  source: z.enum(RATE_SOURCES),
});

const LineView = z.object({
  id: z.string(),
  ingredientId: z.string().nullable(),
  ingredientName: z.string(),
  request: z.object({ id: z.string(), status: z.string() }).nullable(),
  quantity: z.number().nullable(),
  baseQuantity: z.number().nullable(),
  /** The unit the recipe quantity is in: "Use suggested" puts the line back in it. */
  baseUnitId: z.string().nullable(),
  version: z.number(),
  unitId: z.string().nullable(),
  miseEnPlace: z.string().nullable(),
  isManual: z.boolean(),
  rate: LineRate.extend({ unitId: z.string() }).nullable(),
  /** To taste, or needs no price of its own. */
  unpriced: z.boolean(),
  /** What the line costs, as last saved; null when it cannot be costed (Phase 15b). */
  amountPaise: z.number().nullable(),
});
const RecordView = z.object({
  /** Something the student should know about the save, such as a request not made. */
  notice: z.string().nullable().optional(),
  /** Text sections another device had changed: kept as revisions (ADR-0004 rule 4). */
  conflicts: z.array(z.enum(['method', 'notes'])).optional(),
  methodVersion: z.number(),
  notesVersion: z.number(),
  /** How the sheet's amounts were worked out (COSTING_VERSION). */
  costingVersion: z.number(),
  id: z.string(),
  /** food_production, or activity (ADR-0028): what the sheet asks for and how it is named. */
  kind: z.string(),
  sessionId: z.string(),
  dishId: z.string(),
  studentId: z.string(),
  sheetNo: z.number(),
  recordOn: z.string(),
  semesterNo: z.number().nullable(),
  basePax: z.number(),
  pax: z.number(),
  cookingTimeMin: z.number().nullable(),
  temperatureC: z.number().nullable(),
  dishName: z.string(),
  /** The college's standard method as it was when the sheet was made (Phase 15c). */
  referenceMethod: z.string(),
  method: z.string(),
  notes: z.string(),
  yieldPortions: z.number().nullable(),
  portionSize: z.number().nullable(),
  portionUnitId: z.string().nullable(),
  status: z.string(),
  /** The student's sign-off (J5.5): set on submitting. */
  submittedAt: z.string().nullable(),
  signoffName: z.string().nullable(),
  /** Submitted after the session's upload window closed: the professor decides (ADR-0004). */
  isLate: z.boolean(),
  canEdit: z.boolean(),
  lines: z.array(LineView),
  photos: z.array(PhotoView),
  /** The professor's review (J7): for the student, only once signed off, and only what they may see. */
  review: ReviewView.nullable(),
  /** Returned for correction (J7.7): the professor's note. */
  returnNote: z.string().nullable(),
  returnedAt: z.string().nullable(),
});

const notFound = () => new HttpError(404, 'not_found', 'There is no such record.');
const invalid = (path: string, message: string) =>
  new HttpError(400, 'invalid_request', message, [{ path, message }]);

async function facultyOf(db: Db, batchId: string): Promise<string[]> {
  const rows = await db
    .selectFrom('batch_members')
    .select('user_id')
    .where('batch_id', '=', batchId)
    .where('member_kind', '=', 'faculty')
    .where('left_on', 'is', null)
    .execute();
  return rows.map((r) => r.user_id);
}

/** The record with what the access rules need, or a 404 that does not say whether it exists. */
async function findRecord(
  db: Db,
  user: RequestUser,
  id: string,
  action: 'records.read' | 'records.write',
) {
  const record = await db
    .selectFrom('work_records as r')
    .innerJoin('activity_sessions as s', 's.id', 'r.session_id')
    .selectAll('r')
    .select(['s.batch_id', 's.status as session_status'])
    .where('r.id', '=', id)
    .executeTakeFirst();
  if (!record) throw notFound();
  const resource = {
    studentId: record.student_id,
    facultyIds: await facultyOf(db, record.batch_id),
  };
  if (!can(user, 'records.read', resource)) throw notFound();
  if (action === 'records.write' && !can(user, 'records.write', resource))
    throw new HttpError(403, 'forbidden', 'Only the student who owns a record changes it.');
  // A cancelled practical's sheets stay as they were (audit A15).
  const cancelled = record.session_status === SESSION_STATUS.archived;
  return { record, canEdit: !cancelled && can(user, 'records.write', resource) };
}

async function linesOf(db: Db, recordId: string) {
  return db
    .selectFrom('record_ingredient_lines as l')
    .leftJoin('ingredient_requests as q', 'q.id', 'l.request_id')
    .select([
      'l.id',
      'l.ingredient_id',
      'l.ingredient_name',
      'l.request_id',
      'q.status as request_status',
      'q.normalized_name as request_name',
      'q.resolved_ingredient_id as request_resolved_to',
      'l.quantity',
      'l.base_quantity',
      'l.base_unit_id',
      'l.unit_id',
      'l.mise_en_place',
      'l.position',
      'l.is_manual',
      'l.version',
      'l.rate_price_paise',
      'l.rate_quantity',
      'l.rate_unit_id',
      'l.rate_source',
      'l.is_unpriced',
      'l.amount_paise',
    ])
    .where('l.record_id', '=', recordId)
    .where('l.removed_at', 'is', null)
    .orderBy('l.position')
    .execute();
}

async function view(db: Db, user: RequestUser, id: string): Promise<z.input<typeof RecordView>> {
  const { record: r, canEdit } = await findRecord(db, user, id, 'records.read');
  const [lines, photos, review] = await Promise.all([
    linesOf(db, r.id),
    photosOf(db, r.id),
    reviewOf(db, r.id, r.student_id === user.id),
  ]);
  return {
    photos,
    review,
    returnNote: r.return_note,
    returnedAt: r.returned_at?.toISOString() ?? null,
    methodVersion: r.method_version,
    notesVersion: r.notes_version,
    costingVersion: r.costing_version,
    id: r.id,
    kind: r.kind,
    sessionId: r.session_id,
    dishId: r.dish_id,
    studentId: r.student_id,
    sheetNo: r.sheet_no,
    recordOn: r.record_on,
    semesterNo: r.semester_no,
    basePax: r.base_pax,
    pax: r.pax,
    cookingTimeMin: r.cooking_time_min,
    temperatureC: r.temperature_c,
    dishName: r.dish_name,
    referenceMethod: r.reference_method,
    method: r.method,
    notes: r.notes,
    yieldPortions: r.yield_portions,
    portionSize: r.portion_size === null ? null : Number(r.portion_size),
    portionUnitId: r.portion_unit_id,
    status: r.status,
    submittedAt: r.submitted_at?.toISOString() ?? null,
    signoffName: r.signoff_name,
    isLate: r.is_late,
    canEdit: canEdit && r.status === RECORD_STATUS.draft,
    lines: lines.map((l) => ({
      id: l.id,
      ingredientId: l.ingredient_id,
      ingredientName: l.ingredient_name,
      request: l.request_id ? { id: l.request_id, status: l.request_status ?? '' } : null,
      quantity: l.quantity === null ? null : Number(l.quantity),
      baseQuantity: l.base_quantity === null ? null : Number(l.base_quantity),
      baseUnitId: l.base_unit_id,
      version: l.version,
      unitId: l.unit_id,
      miseEnPlace: l.mise_en_place,
      isManual: l.is_manual,
      rate: rateOf(l),
      unpriced: l.is_unpriced,
      amountPaise: l.amount_paise,
    })),
  };
}

/** A stored line's rate, or null. */
function rateOf(l: {
  rate_price_paise: number | null;
  rate_quantity: string | number | null;
  rate_unit_id: string | null;
  rate_source: string | null;
}): z.infer<typeof LineRate> | null {
  if (l.rate_price_paise === null || l.rate_quantity === null || l.rate_unit_id === null)
    return null;
  const source = RATE_SOURCES.find((s) => s === l.rate_source) ?? 'other';
  return {
    pricePaise: l.rate_price_paise,
    quantity: Number(l.rate_quantity),
    unitId: l.rate_unit_id,
    source,
  };
}

/**
 * Works out each line's amount again with the shared costing (packages/shared costing.ts), after
 * anything that can change one: making the record, a pax change, a save of the table. An amount
 * is derived, so it changes no line's version.
 */
async function recost(trx: Db, recordId: string, refuseSlips = false): Promise<void> {
  const [lines, units] = await Promise.all([
    trx
      .selectFrom('record_ingredient_lines')
      .select([
        'id',
        'position',
        'quantity',
        'unit_id',
        'rate_price_paise',
        'rate_quantity',
        'rate_unit_id',
        'rate_source',
        'is_unpriced',
        'amount_paise',
      ])
      .where('record_id', '=', recordId)
      .where('removed_at', 'is', null)
      .execute(),
    trx.selectFrom('units').select(['id', 'dimension', 'to_base_factor']).execute(),
  ]);
  const byId = new Map(
    units.map((u) => [u.id, { dimension: u.dimension, toBaseFactor: Number(u.to_base_factor) }]),
  );
  for (const l of lines) {
    const rate = rateOf(l);
    const cost = lineCost(
      {
        quantity: l.quantity === null ? null : Number(l.quantity),
        unitId: l.unit_id,
        rate: rate && { pricePaise: rate.pricePaise, quantity: rate.quantity, unitId: rate.unitId },
        unpriced: l.is_unpriced,
      },
      byId,
    );
    // Refused only where the student typed it (a table save); a record being made or a pax change
    // leaves such a line not costed rather than refusing the whole change.
    if (cost.kind === 'too_much' && refuseSlips)
      throw invalid(
        `lines.${l.position}.rate`,
        'This line would cost more than ₹1 crore: check the quantity and the rate.',
      );
    const amount = cost.kind === 'costed' ? cost.paise : null;
    if (amount !== l.amount_paise)
      await trx
        .updateTable('record_ingredient_lines')
        .set({ amount_paise: amount })
        .where('id', '=', l.id)
        .execute();
  }
}

function catalogueMatch(trx: Db, normalized: string) {
  return trx
    .selectFrom('ingredients')
    .select(['id', 'name'])
    .where('status', '=', ITEM_STATUS.active)
    .where((eb) =>
      eb.or([
        eb('normalized_name', '=', normalized),
        eb(sql.val(normalized), '=', eb.fn.any('aliases')),
      ]),
    )
    .executeTakeFirst();
}

/**
 * The catalogue item a typed name stands for, by name or any other name. Otherwise free text and,
 * once the student asks for it (on leaving the field, not while typing), the open request for the
 * name: one per name in a college, so a second student's line joins the first.
 */
async function resolveName(trx: Db, user: RequestUser, name: string, requestIt: boolean) {
  const normalized = normalizeName(name);
  for (let attempt = 0; attempt < 3; attempt++) {
    const found = await catalogueMatch(trx, normalized);
    if (found) return { ingredientId: found.id, ingredientName: found.name, requestId: null };
    if (!requestIt) return { ingredientId: null, ingredientName: name, requestId: null };
    // Held until this save ends, so a decision cannot slip in between linking and saving.
    const open = await trx
      .selectFrom('ingredient_requests')
      .select('id')
      .where('normalized_name', '=', normalized)
      .where('status', '=', REQUEST_STATUS.open)
      .forShare()
      .executeTakeFirst();
    if (open) return { ingredientId: null, ingredientName: name, requestId: open.id };
    // Only requests some record still uses count, as in the queue.
    const { waiting } = await trx
      .selectFrom('ingredient_requests as q')
      .select((eb) => eb.fn.countAll<string>().as('waiting'))
      .where('q.requested_by', '=', user.id)
      .where('q.status', '=', REQUEST_STATUS.open)
      .where((eb) =>
        eb.exists(
          eb
            .selectFrom('record_ingredient_lines as l')
            .select('l.id')
            .whereRef('l.request_id', '=', 'q.id')
            .where('l.removed_at', 'is', null),
        ),
      )
      .executeTakeFirstOrThrow();
    // Over the limit the line still saves, as plain text, and the editor says why.
    if (Number(waiting) >= MAX_OPEN_REQUESTS)
      return {
        ingredientId: null,
        ingredientName: name,
        requestId: null,
        capped: 'waiting' as const,
      };
    // And every request made in a day counts, used or not: removing lines does not reset it (audit A89).
    const { today } = await trx
      .selectFrom('ingredient_requests')
      .select((eb) => eb.fn.countAll<string>().as('today'))
      .where('requested_by', '=', user.id)
      .where('created_at', '>', sql<Date>`now() - interval '1 day'`)
      .executeTakeFirstOrThrow();
    if (Number(today) >= MAX_REQUESTS_A_DAY)
      return {
        ingredientId: null,
        ingredientName: name,
        requestId: null,
        capped: 'today' as const,
      };
    await trx
      .insertInto('ingredient_requests')
      .values({ requested_by: user.id, name, normalized_name: normalized })
      .onConflict((oc) =>
        oc.columns(['tenant_id', 'normalized_name']).where('status', '=', 'open').doNothing(),
      )
      .execute();
    // Decided between the two statements: look again, it may be in the catalogue now.
  }
  throw new HttpError(409, 'busy', 'The catalogue changed while saving. Saving again will work.');
}

const Header = z
  .object({
    pax: z.number().int().min(1).max(500),
    recordOn: LabDay,
    cookingTimeMin: z.number().int().min(0).max(1440).nullable(),
    temperatureC: z.number().int().min(-40).max(400).nullable(),
    yieldPortions: z.number().int().min(0).max(5000).nullable(),
    portionSize: z.number().min(0.01).max(99_999).nullable(),
    portionUnitId: z.uuid().nullable(),
    method: z.string().max(20_000),
    notes: z.string().max(4000),
  })
  .partial()
  .extend({
    /** The text versions the device started from (ADR-0004 rule 4). */
    baseVersions: z
      .object({ method: z.number().int().min(1), notes: z.number().int().min(1) })
      .partial()
      .optional(),
    /** SHA-256 (hex) of text this device sent in a try it never heard back from. */
    sentBefore: z
      .object({
        method: z.string().regex(/^[0-9a-f]{64}$/),
        notes: z.string().regex(/^[0-9a-f]{64}$/),
      })
      .partial()
      .optional(),
  })
  .refine(
    (patch) => Object.keys(patch).some((key) => key !== 'baseVersions' && key !== 'sentBefore'),
    'Nothing to change',
  );

const Line = z
  .object({
    /** An existing line; a new line has none. */
    id: z.uuid().optional(),
    ingredientId: z.uuid().nullable(),
    ingredientName: Name,
    quantity: Quantity.nullable(),
    unitId: z.uuid().nullable(),
    miseEnPlace: z.string().trim().max(200).nullable(),
    /** The student typed this quantity: pax changes leave it alone. The client knows; the server
     * cannot tell a typed value from one scaled on the screen. */
    isManual: z.boolean().default(false),
    /** The student took the recipe's quantity back ("Use suggested"): the line follows the pax
     * again, in the recipe's unit. Without it a line once changed by hand stays so, since a
     * device that never saw that change must not undo it. */
    followPax: z.boolean().default(false),
    /** The version the device started from, and whether it changed the line since (rule 5). */
    version: z.number().int().min(1).optional(),
    edited: z.boolean().default(true),
    /** Ask the catalogue for this free-text name (sent when the student leaves the field). */
    requestIt: z.boolean().default(false),
    /** The line's own rate; null takes it away. Left out, the stored one stays: an app from
     * before costing sends none and must not wipe a rate. */
    rate: LineRate.nullable().optional(),
    /** To taste, or needs no price of its own. Left out, the stored mark stays. */
    unpriced: z.boolean().optional(),
  })
  .refine((l) => l.quantity === null || l.unitId !== null, {
    path: ['unitId'],
    message: 'Choose the unit for this quantity.',
  });

type StoredLine = Awaited<ReturnType<typeof linesOf>>[number];

/**
 * The student sent the word this line already stands for: the name it has, or the name its request
 * was made under. A screen opened before a request was decided still sends the old word.
 */
function sameWord(old: StoredLine, sent: string): boolean {
  const word = normalizeName(sent);
  return normalizeName(old.ingredient_name) === word || old.request_name === word;
}

/**
 * Keeps what the server knows about a line whose word did not change: its catalogue item, or its
 * request, following a request decided meanwhile to the item it was decided for.
 */
async function keptLink(
  trx: Db,
  user: RequestUser,
  old: StoredLine,
  sent: string,
  requestIt: boolean,
) {
  if (old.ingredient_id)
    return {
      ingredientId: old.ingredient_id,
      ingredientName: old.ingredient_name,
      requestId: null,
    };
  if (old.request_resolved_to) {
    const item = await trx
      .selectFrom('ingredients')
      .select(['id', 'name'])
      .where('id', '=', old.request_resolved_to)
      .executeTakeFirstOrThrow();
    return { ingredientId: item.id, ingredientName: item.name, requestId: null };
  }
  if (old.request_id)
    return { ingredientId: null, ingredientName: old.ingredient_name, requestId: old.request_id };
  return resolveName(trx, user, sent, requestIt);
}

/**
 * Keeps text that another replaced, to read and put back (ADR-0004 rule 4, audit A22). The newest
 * few are enough to recover from; a client that always sends an old version must not grow the table
 * without end (review, 6 Dec 2026). Text as it was returned is kept apart, one per return.
 */
async function keepRevision(
  trx: Db,
  recordId: string,
  section: 'method' | 'notes',
  content: string,
  reason: 'conflict' | 'restored',
) {
  await trx
    .insertInto('record_revisions')
    .values({ record_id: recordId, section, content, reason })
    .execute();
  await trx
    .deleteFrom('record_revisions')
    .where('record_id', '=', recordId)
    .where('section', '=', section)
    .where('reason', 'in', ['conflict', 'restored'])
    .where(
      'id',
      'not in',
      trx
        .selectFrom('record_revisions')
        .select('id')
        .where('record_id', '=', recordId)
        .where('section', '=', section)
        .where('reason', 'in', ['conflict', 'restored'])
        .orderBy('id', 'desc')
        .limit(KEPT_REVISIONS),
    )
    .execute();
}

/** Locks the record for the change. Only a draft changes; submitting (Phase 5) locks it. */
async function lockDraft(trx: Db, id: string) {
  const row = await trx
    .selectFrom('work_records')
    .select([
      'status',
      'kind',
      'pax',
      'base_pax',
      'portion_size',
      'portion_unit_id',
      'method',
      'notes',
      'method_version',
      'notes_version',
      'session_id',
      'is_late',
      'returned_at',
    ])
    .where('id', '=', id)
    .forUpdate()
    .executeTakeFirstOrThrow();
  if (row.status !== RECORD_STATUS.draft)
    throw new HttpError(409, 'locked', 'This record is submitted and can no longer be changed.');
  // A cancelled practical's sheets are neither changed nor submitted: nothing of it is cooked or
  // taken from the stores (audit A15). A cancel at the same moment is put right by its own count.
  const session = await trx
    .selectFrom('activity_sessions')
    .select('status')
    .where('id', '=', row.session_id)
    .executeTakeFirstOrThrow();
  if (session.status === SESSION_STATUS.archived)
    throw new HttpError(
      409,
      'locked',
      'This practical was cancelled: its sheets stay as they were and can no longer be changed.',
    );
  return { ...row, portion_size: row.portion_size === null ? null : Number(row.portion_size) };
}

/**
 * Ingredients and units must be in this college's catalogue. An archived ingredient stays only on
 * a line that already has it. Returns each ingredient's catalogue name, which the line takes.
 */
async function checkRefs(
  trx: Db,
  lines: z.infer<typeof Line>[],
  existing: Map<string, { ingredient_id: string | null }>,
): Promise<Map<string, string>> {
  const ingredientIds = [
    ...new Set(lines.flatMap((l) => (l.ingredientId ? [l.ingredientId] : []))),
  ];
  const unitIds = [
    ...new Set(
      lines.flatMap((l) => [...(l.unitId ? [l.unitId] : []), ...(l.rate ? [l.rate.unitId] : [])]),
    ),
  ];
  const [ingredients, units] = await Promise.all([
    ingredientIds.length === 0
      ? []
      : trx
          .selectFrom('ingredients')
          .select(['id', 'name', 'status'])
          .where('id', 'in', ingredientIds)
          .execute(),
    unitIds.length === 0
      ? []
      : trx.selectFrom('units').select('id').where('id', 'in', unitIds).execute(),
  ]);
  const byId = new Map(ingredients.map((i) => [i.id, i]));
  const unitSet = new Set(units.map((u) => u.id));
  for (const [i, l] of lines.entries()) {
    if (l.ingredientId) {
      const found = byId.get(l.ingredientId);
      if (!found) throw invalid(`lines.${i}.ingredientId`, 'There is no such ingredient.');
      const had = l.id !== undefined && existing.get(l.id)?.ingredient_id === l.ingredientId;
      if (found.status !== ITEM_STATUS.active && !had)
        throw invalid(`lines.${i}.ingredientId`, 'This ingredient is archived.');
    }
    if (l.unitId && !unitSet.has(l.unitId))
      throw invalid(`lines.${i}.unitId`, 'There is no such unit.');
    if (l.rate && !unitSet.has(l.rate.unitId))
      throw invalid(`lines.${i}.rate.unitId`, 'There is no such unit.');
  }
  return new Map(ingredients.map((i) => [i.id, i.name]));
}

/** A numeric column, which PostgreSQL hands over as text. */
const number = (value: string | number | null) => (value === null ? null : Number(value));

/** The most teams one dish has in a practical: `work_records.team_no` allows 1 to 40. */
const MAX_TEAMS = 40;

/**
 * The team a sheet joins on its dish (Phase 21a): the one asked for, a new one of their own, or the
 * dish's first team. Call it holding the dish's places lock, so two new teams never share a number.
 */
async function teamFor(
  trx: Db,
  sessionId: string,
  dishId: string,
  team: number | 'alone' | 'ask' | undefined,
  exceptRecordId?: string,
): Promise<number> {
  const [all, drew, kept] = await Promise.all([
    trx
      .selectFrom('work_records')
      .select(['team_no', sql<number>`count(*)::int`.as('students')])
      .where('session_id', '=', sessionId)
      .where('dish_id', '=', dishId)
      .$if(exceptRecordId !== undefined, (q) => q.where('id', '!=', exceptRecordId ?? ''))
      .groupBy('team_no')
      .orderBy('team_no')
      .execute(),
    trx
      .selectFrom('stock_entries')
      .select('team_no')
      .distinct()
      .where('kind', '=', 'used')
      .where('session_id', '=', sessionId)
      .where('dish_id', '=', dishId)
      .execute(),
    trx
      .selectFrom('kept_team_usage')
      .select('team_no')
      .where('session_id', '=', sessionId)
      .where('dish_id', '=', dishId)
      .execute(),
  ]);
  // A team whose usage the stores keep as recorded takes no one new (audit A17).
  const closed = new Set(kept.map((k) => k.team_no));
  const rows = all.filter((r) => !closed.has(r.team_no));
  const teams = rows.map((r) => r.team_no);
  // A new team takes the lowest number no team has and none drew from the stores with: a team
  // that emptied gives its number back only if it drew nothing, so no new team's usage nets
  // against an older one's (audit A17).
  const taken = new Set([...all.map((r) => r.team_no), ...drew.map((d) => d.team_no), ...closed]);
  const fresh = () => {
    for (let no = 1; no <= MAX_TEAMS; no++) if (!taken.has(no)) return no;
    throw new HttpError(409, 'teams_full', 'This dish has as many teams as it can have.');
  };
  if (team === 'ask') {
    if (rows.length === 0) return fresh();
    // The teams go with the refusal, a count each and no names: `team.<number>` is its students.
    throw new HttpError(
      409,
      'choose_team',
      'Others are already on this dish. Say whether you cook it with them or separately.',
      rows.map((r) => ({ path: `team.${r.team_no}`, message: String(r.students) })),
    );
  }
  if (team === 'alone') return fresh();
  if (team !== undefined) {
    if (!teams.includes(team)) throw invalid('team', 'That team is no longer there. Choose again.');
    return team;
  }
  return teams.length > 0 ? Math.min(...teams) : fresh();
}

/**
 * Makes a student's sheet for a dish of a practical, or finds the one already made (J4.1, J4.5).
 * A student taking a place on a menu dish waits for the dish's last place like everyone else
 * (Phase 15e); staff putting a student on a dish may go past the places.
 */
async function startSheet(
  db: Db,
  o: {
    session: { id: string; scheduled_on: string; semester_no: number | null; pax: number | null };
    dishId: string;
    studentId: string;
    onMenu: boolean;
    takesPlace: boolean;
    /** A team's number to join, 'alone' for a team of their own; left out, the dish's first team. */
    team?: number | 'alone' | 'ask' | undefined;
    actorId: string;
    action: 'record.created' | 'record.assigned';
    requestId: string;
  },
): Promise<{ id: string }> {
  const { session, studentId } = o;
  return db.transaction().execute(async (trx) => {
    // Sheet numbers count up per student: one at a time.
    await sql`select pg_advisory_xact_lock(hashtext(${`sheet:${studentId}`}))`.execute(trx);
    // Not while the menu is being replaced; and the dish must still be on it once it is.
    await sql`select 1 from activity_sessions where id = ${session.id} for share`.execute(trx);
    // Read again under the lock: a change may have taken the dish off the menu, or put a dish
    // picked from the syllabus on it, with its places (review, 14 Dec 2026).
    const item = await trx
      .selectFrom('session_items')
      .select(['pax', 'team_size'])
      .where('session_id', '=', session.id)
      .where('dish_id', '=', o.dishId)
      .executeTakeFirst();
    if (o.onMenu && !item) throw invalid('dishId', 'This dish is no longer on the menu.');
    const again = await trx
      .selectFrom('work_records')
      .select('id')
      .where('student_id', '=', studentId)
      .where('session_id', '=', session.id)
      .where('dish_id', '=', o.dishId)
      .executeTakeFirst();
    if (again) return again;
    const dish = await trx
      .selectFrom('dishes')
      .selectAll()
      .where('id', '=', o.dishId)
      .executeTakeFirstOrThrow();
    // One student at a time takes a place on this dish, so the last place goes to one only, and
    // two students starting a team at once do not get the same number.
    await sql`select pg_advisory_xact_lock(hashtext(${`places:${session.id}:${dish.id}`}))`.execute(
      trx,
    );
    if (o.takesPlace && item && item.team_size !== null) {
      const { taken } = await trx
        .selectFrom('work_records')
        .select(sql<number>`count(*)::int`.as('taken'))
        .where('session_id', '=', session.id)
        .where('dish_id', '=', dish.id)
        .executeTakeFirstOrThrow();
      if (taken >= item.team_size)
        throw new HttpError(
          409,
          'full',
          `All ${item.team_size} places for “${dish.name}” are taken. Pick another dish.`,
        );
    }
    const teamNo = await teamFor(trx, session.id, dish.id, o.team);
    // The starting price of each line, as the principal chose (Phase 21e).
    const rateSetting = await setting(trx, 'costing.default_rate');
    const rateMode = rateSetting === 'store' || rateSetting === 'none' ? rateSetting : 'catalogue';
    const rateStore =
      rateMode === 'store' && (await setting(trx, 'stores.enabled'))
        ? await storeOfSession(trx, session.id)
        : null;
    const { next } = await trx
      .selectFrom('work_records')
      .select(sql<number>`coalesce(max(sheet_no), 0) + 1`.as('next'))
      .where('student_id', '=', studentId)
      .executeTakeFirstOrThrow();
    // The dish's pax on this menu, else the practical's, else the recipe's own (Phase 15d).
    const pax = item?.pax ?? session.pax ?? dish.base_pax;
    const { id } = await trx
      .insertInto('work_records')
      .values({
        session_id: session.id,
        student_id: studentId,
        dish_id: dish.id,
        team_no: teamNo,
        // An activity's record is its own kind: no costing, no cooking fields (ADR-0028).
        kind: dish.kind === 'activity' ? 'activity' : 'food_production',
        sheet_no: next,
        record_on: session.scheduled_on,
        semester_no: session.semester_no,
        base_pax: dish.base_pax,
        pax,
        cooking_time_min: dish.cooking_time_min,
        temperature_c: dish.temperature_c,
        dish_name: dish.name,
        // The college's method as it is now: the student's reference, kept with the sheet.
        reference_method: dish.method,
        portion_size: dish.portion_size,
        portion_unit_id: dish.portion_unit_id,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await sql`
      insert into record_ingredient_lines
        (record_id, ingredient_id, ingredient_name, quantity, base_quantity, base_unit_id,
         unit_id, mise_en_place, position,
         rate_price_paise, rate_quantity, rate_unit_id, rate_source)
      select ${id}, di.ingredient_id, i.name, di.quantity, di.quantity, di.unit_id,
             di.unit_id, di.mise_en_place, di.position,
             case when s.price_paise is not null then s.price_paise else r.price_paise end,
             case when s.price_paise is not null then s.pack_quantity else r.pack_quantity end,
             case when s.price_paise is not null then s.pack_unit_id else r.pack_unit_id end,
             case when coalesce(s.price_paise, r.price_paise) is null then null else 'college' end
      from dish_ingredients di
      join ingredients i on i.id = di.ingredient_id
      -- The college's rate as it is now: the sheet keeps this copy (Phase 15b). Unless the
      -- principal chose no starting price (Phase 21e).
      left join lateral (
        select x.price_paise, x.pack_quantity, x.pack_unit_id
        from ingredient_rates x
        join units pu on pu.id = x.pack_unit_id
        join units du on du.id = i.default_unit_id
        -- Of the kind of unit it is kept in: a rate per kg for what is now counted in pieces is
        -- no rate (audit A62).
        where x.ingredient_id = di.ingredient_id and pu.dimension = du.dimension
        order by x.created_at desc, x.id desc
        limit 1
      ) r on ${dish.kind !== 'activity' && rateMode !== 'none'}
      -- Or what the practical's store last paid (Phase 21e), as a price for 1 kg, 1 l or 1 piece:
      -- a delivery can be far larger than a sheet's rate may be. Without one, the college's rate.
      left join lateral (
        select x.price_paise, x.pack_quantity, b.id as pack_unit_id
        from (
          select (case when own.dimension in ('mass', 'volume') then 1000 else 1 end) as pack_quantity,
                 round(e.price_paise * (case when own.dimension in ('mass', 'volume') then 1000 else 1 end)
                       / e.quantity)::bigint as price_paise,
                 own.dimension
          from stock_entries e
          join stock_bills sb on sb.id = e.bill_id
          join units own on own.id = i.default_unit_id
          where e.store_id = ${rateStore}::uuid
            and e.ingredient_id = di.ingredient_id
            and e.kind = 'received'
            and not exists (select 1 from stock_entries c where c.corrects_id = e.id)
          -- The latest bill by its date: one entered late is not the newest (audit A19).
          order by sb.received_on desc, e.created_at desc, e.id desc
          limit 1
        ) x
        join lateral (
          select u2.id from units u2
          where u2.dimension = x.dimension and u2.to_base_factor = 1
          order by (u2.code in ('g', 'ml', 'pc')) desc, u2.code
          limit 1
        ) b on true
        where x.price_paise between 0 and 100000000
      ) s on ${dish.kind !== 'activity' && rateStore !== null}
      -- An activity's materials are never costed (ADR-0028): no rate is copied.
      where di.dish_id = ${dish.id}
      order by di.position`.execute(trx);
    if (pax !== dish.base_pax) {
      const lines = await trx
        .selectFrom('record_ingredient_lines')
        .select(['id', 'base_quantity'])
        .where('record_id', '=', id)
        .execute();
      for (const l of lines)
        if (l.base_quantity !== null)
          await trx
            .updateTable('record_ingredient_lines')
            .set({ quantity: scaleQuantity(Number(l.base_quantity), dish.base_pax, pax) })
            .where('id', '=', l.id)
            .execute();
    }
    await recost(trx, id);
    await writeAudit(trx, {
      actorId: o.actorId,
      action: o.action,
      entityType: 'work_record',
      entityId: id,
      after: { sessionId: session.id, dishId: dish.id, studentId, teamNo },
      requestId: o.requestId,
    });
    return { id };
  });
}

export function registerRecords(router: Router, db: Db): void {
  // Opening a dish of a session makes the record, or finds the one already made (J4.1, J4.5).
  router.guarded({
    method: 'POST',
    url: '/api/records',
    permission: 'records.write',
    body: z.object({ sessionId: z.uuid(), dishId: z.uuid(), team: StudentTeamChoice.optional() }),
    response: z.object({ id: z.string() }),
    handler: async ({ user, body, req }) => {
      const session = await db
        .selectFrom('activity_sessions as s')
        .leftJoin('terms as t', 't.id', 's.term_id')
        .select([
          's.id',
          's.kind',
          's.batch_id',
          's.subject_id',
          's.scheduled_on',
          's.allow_alternate_dish',
          's.pax',
          's.starts_at',
          't.semester_no',
        ])
        .where('s.id', '=', body.sessionId)
        .where('s.status', '!=', SESSION_STATUS.archived)
        // A draft, or one scheduled for later, is not the students' yet (Phase 15d).
        .where('s.published_at', '<=', sql<Date>`now()`)
        .executeTakeFirst();
      // Only a student currently in the session's batch makes records for it, for a session that
      // is not cancelled, while picking is open (Phase 15e; before, on any day).
      const inBatch =
        session &&
        (await db
          .selectFrom('batch_members')
          .select('id')
          .where('batch_id', '=', session.batch_id)
          .where('user_id', '=', user.id)
          .where('member_kind', '=', 'student')
          .where('left_on', 'is', null)
          .executeTakeFirst());
      if (!session || !inBatch) throw new HttpError(404, 'not_found', 'There is no such session.');
      // An outside activity's sheets are for the dishes on its menu, if it has any (Phase 15h).
      const onMenu = await db
        .selectFrom('session_items')
        .select('id')
        .where('session_id', '=', session.id)
        .where('dish_id', '=', body.dishId)
        .executeTakeFirst();
      const inSyllabus =
        !onMenu && session.allow_alternate_dish && session.subject_id
          ? await db
              .selectFrom('syllabus_items as i')
              .innerJoin('dishes as d', 'd.id', 'i.dish_id')
              .select('i.id')
              .where('i.subject_id', '=', session.subject_id)
              .where('i.dish_id', '=', body.dishId)
              // A new record is new use: an archived dish is not offered from the syllabus.
              .where('d.status', '=', ITEM_STATUS.active)
              .executeTakeFirst()
          : undefined;
      if (!onMenu && !inSyllabus)
        throw invalid(
          'dishId',
          session.allow_alternate_dish
            ? 'Pick a dish from the menu or the subject’s syllabus.'
            : 'Pick a dish from the session’s menu.',
        );
      // Picking (Phase 15e): a student joins a dish until a while after the start; after that,
      // their professor puts them on one. A sheet already made always opens.
      const mine = await db
        .selectFrom('work_records')
        .select('id')
        .where('student_id', '=', user.id)
        .where('session_id', '=', session.id)
        .where('dish_id', '=', body.dishId)
        .executeTakeFirst();
      if (mine) return mine;
      const minutes = await setting(db, 'practical.picking_minutes');
      if (minutes > 0 && Date.now() > session.starts_at.getTime() + minutes * 60_000)
        throw new HttpError(
          409,
          'picking_closed',
          'Picking dishes for this practical has closed. Ask your professor to put you on a dish.',
        );
      return startSheet(db, {
        session,
        dishId: body.dishId,
        studentId: user.id,
        onMenu: !!onMenu,
        takesPlace: true,
        team: body.team,
        actorId: user.id,
        action: 'record.created',
        requestId: req.id,
      });
    },
  });

  // A professor puts a student on a dish (Phase 15e): after picking has closed, or on a dish whose
  // places are taken. Staff decide, so the places do not stop them.
  router.guarded({
    method: 'POST',
    url: '/api/records/assign',
    permission: 'sessions.manage',
    body: z.object({
      sessionId: z.uuid(),
      dishId: z.uuid(),
      studentId: z.uuid(),
      team: TeamChoice.optional(),
    }),
    response: z.object({ id: z.string() }),
    handler: async ({ user, body, req }) => {
      const session = await db
        .selectFrom('activity_sessions as s')
        .leftJoin('terms as t', 't.id', 's.term_id')
        .select([
          's.id',
          's.kind',
          's.batch_id',
          's.scheduled_on',
          's.pax',
          's.published_at',
          's.allow_alternate_dish',
          's.subject_id',
          't.semester_no',
        ])
        .where('s.id', '=', body.sessionId)
        .where('s.status', '!=', SESSION_STATUS.archived)
        .executeTakeFirst();
      // A session of a batch they do not teach looks the same as one that does not exist.
      if (
        !session ||
        !can(user, 'sessions.manage', { ...(await batchMembers(db, session.batch_id)) })
      )
        throw new HttpError(404, 'not_found', 'There is no such session.');
      // An outside activity's sheets are for the dishes on its menu, if it has any (Phase 15h).
      if (session.published_at === null || session.published_at.getTime() > Date.now())
        throw invalid('sessionId', 'Students do not see this practical yet: publish it first.');
      const student = await db
        .selectFrom('batch_members')
        .select('id')
        .where('batch_id', '=', session.batch_id)
        .where('user_id', '=', body.studentId)
        .where('member_kind', '=', 'student')
        .where('left_on', 'is', null)
        .executeTakeFirst();
      if (!student) throw invalid('studentId', 'This student is not in the batch.');
      const onMenu = await db
        .selectFrom('session_items')
        .select('id')
        .where('session_id', '=', session.id)
        .where('dish_id', '=', body.dishId)
        .executeTakeFirst();
      // A dish from the subject's syllabus too, when the practical allows one (J4.5).
      const inSyllabus =
        !onMenu && session.allow_alternate_dish && session.subject_id
          ? await db
              .selectFrom('syllabus_items as i')
              .innerJoin('dishes as d', 'd.id', 'i.dish_id')
              .select('i.id')
              .where('i.subject_id', '=', session.subject_id)
              .where('i.dish_id', '=', body.dishId)
              .where('d.status', '=', ITEM_STATUS.active)
              .executeTakeFirst()
          : undefined;
      if (!onMenu && !inSyllabus)
        throw invalid(
          'dishId',
          session.allow_alternate_dish
            ? 'Pick a dish from the menu or the subject’s syllabus.'
            : 'Pick a dish from the practical’s menu.',
        );
      return startSheet(db, {
        session,
        dishId: body.dishId,
        studentId: body.studentId,
        onMenu: !!onMenu,
        takesPlace: false,
        team: body.team,
        actorId: user.id,
        action: 'record.assigned',
        requestId: req.id,
      });
    },
  });

  // A professor moves a student to another team of the dish, or to a team of their own (Phase 21a):
  // who cooked together decides what the stores count, and only the kitchen knows.
  router.guarded({
    method: 'POST',
    url: '/api/records/:id/team',
    permission: 'sessions.manage',
    params: IdParams,
    body: z.object({ team: TeamChoice }),
    response: z.object({ teamNo: z.number() }),
    handler: async ({ user, params, body, req }) => {
      const record = await db
        .selectFrom('work_records as r')
        .innerJoin('activity_sessions as s', 's.id', 'r.session_id')
        .select(['r.id', 'r.session_id', 'r.dish_id', 's.batch_id'])
        .where('r.id', '=', params.id)
        // A cancelled practical's sheets stay as they were, as for putting a student on a dish.
        .where('s.status', '!=', SESSION_STATUS.archived)
        .executeTakeFirst();
      // A sheet of a batch they do not teach looks the same as one that does not exist.
      if (
        !record ||
        record.session_id === null ||
        record.dish_id === null ||
        !can(user, 'sessions.manage', { ...(await batchMembers(db, record.batch_id)) })
      )
        throw new HttpError(404, 'not_found', 'There is no such sheet.');
      const sessionId = record.session_id;
      const dishId = record.dish_id;
      const moved = await db.transaction().execute(async (trx) => {
        await sql`select pg_advisory_xact_lock(hashtext(${`places:${sessionId}:${dishId}`}))`.execute(
          trx,
        );
        // Read under the lock: another move of this sheet may have just finished (review).
        const now = await trx
          .selectFrom('work_records')
          .select('team_no')
          .where('id', '=', record.id)
          .forUpdate()
          .executeTakeFirstOrThrow();
        // What a team the stores keep as recorded used is already in it with this sheet's share:
        // counted again in another team, it would be taken twice (audit A17).
        const kept = await trx
          .selectFrom('kept_team_usage')
          .select('team_no')
          .where('session_id', '=', sessionId)
          .where('dish_id', '=', dishId)
          .where('team_no', '=', now.team_no)
          .executeTakeFirst();
        if (kept)
          throw new HttpError(
            409,
            'kept',
            'A student of this team was erased, so the stores keep what it used as recorded: its sheets stay in it.',
          );
        const teamNo = await teamFor(trx, sessionId, dishId, body.team, record.id);
        if (teamNo !== now.team_no) {
          await trx
            .updateTable('work_records')
            .set({ team_no: teamNo })
            .where('id', '=', record.id)
            .execute();
          await writeAudit(trx, {
            actorId: user.id,
            action: 'record.team_changed',
            entityType: 'work_record',
            entityId: record.id,
            before: { teamNo: now.team_no },
            after: { teamNo },
            requestId: req.id,
          });
        }
        return { teamNo, before: now.team_no };
      });
      // A submitted sheet moved team changes what both teams used (Phase 21d).
      if (moved.teamNo !== moved.before)
        await syncAfter(db, [
          { sessionId, dishId, teamNo: moved.before },
          { sessionId, dishId, teamNo: moved.teamNo },
        ]);
      return { teamNo: moved.teamNo };
    },
  });

  // A sheet opened by mistake gives its place back (audit A8): its student, while picking is open,
  // or a professor of the batch removes a sheet nothing was done on: no change, no photo, never
  // submitted. Under the dish's places lock, as picking takes one, and audited.
  router.guarded({
    method: 'DELETE',
    url: '/api/records/:id',
    permission: 'records.read',
    params: IdParams,
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, req }) => {
      const { record } = await findRecord(db, user, params.id, 'records.read');
      const staff = can(user, 'sessions.manage', { ...(await batchMembers(db, record.batch_id)) });
      const own = can(user, 'records.write', { studentId: record.student_id });
      // Someone else's sheet a professor of another batch, or a classmate, cannot see.
      if (!staff && !own) throw notFound();
      if (!staff) {
        const session = await db
          .selectFrom('activity_sessions')
          .select('starts_at')
          .where('id', '=', record.session_id)
          .executeTakeFirstOrThrow();
        const minutes = await setting(db, 'practical.picking_minutes');
        if (minutes > 0 && Date.now() > session.starts_at.getTime() + minutes * 60_000)
          throw new HttpError(
            409,
            'picking_closed',
            'Picking dishes for this practical has closed. Ask your professor to take you off this dish.',
          );
      }
      await db.transaction().execute(async (trx) => {
        await sql`select pg_advisory_xact_lock(hashtext(${`places:${record.session_id}:${record.dish_id ?? ''}`}))`.execute(
          trx,
        );
        const now = await trx
          .selectFrom('work_records as r')
          .innerJoin('activity_sessions as s', 's.id', 'r.session_id')
          .select([
            'r.status',
            'r.submitted_at',
            'r.returned_at',
            'r.header_version',
            'r.lines_version',
            'r.method_version',
            'r.notes_version',
            'r.team_no',
            'r.sheet_no',
            's.status as session_status',
          ])
          .where('r.id', '=', record.id)
          .forUpdate('r')
          .executeTakeFirstOrThrow();
        if (now.session_status === SESSION_STATUS.archived)
          throw new HttpError(
            409,
            'locked',
            'This practical was cancelled: its sheets stay as they were and can no longer be changed.',
          );
        const photo = await trx
          .selectFrom('media')
          .select('id')
          .where('entity_type', '=', 'work_record')
          .where('entity_id', '=', record.id)
          .executeTakeFirst();
        const touched =
          now.status !== RECORD_STATUS.draft ||
          now.submitted_at !== null ||
          now.returned_at !== null ||
          [now.header_version, now.lines_version, now.method_version, now.notes_version].some(
            (v) => v !== 1,
          ) ||
          photo !== undefined;
        if (touched)
          throw new HttpError(
            409,
            'touched',
            'Something was written or photographed on this sheet, so it stays.',
          );
        const kept = await trx
          .selectFrom('kept_team_usage')
          .select('team_no')
          .where('session_id', '=', record.session_id)
          .where('dish_id', '=', record.dish_id ?? '')
          .where('team_no', '=', now.team_no)
          .executeTakeFirst();
        if (kept)
          throw new HttpError(
            409,
            'kept',
            'A student of this team was erased, so the stores keep what it used as recorded: its sheets stay in it.',
          );
        await trx.deleteFrom('work_records').where('id', '=', record.id).execute();
        await writeAudit(trx, {
          actorId: user.id,
          action: 'record.removed',
          entityType: 'work_record',
          entityId: record.id,
          before: {
            sessionId: record.session_id,
            dishId: record.dish_id,
            studentId: record.student_id,
            teamNo: now.team_no,
            sheetNo: now.sheet_no,
          },
          requestId: req.id,
        });
      });
      return { ok: true as const };
    },
  });

  // My records: every record of the signed-in student, newest first (J4.9). A review shows only
  // once signed off, and its rating and marks only as far as the college shows them (J7.3, J7.4):
  // exactly what the record itself shows the student.
  // Every sheet of the student's in full, for their Word file (Phase 15i): one request, each sheet
  // exactly as GET /api/records/:id shows it to them (a review only once signed off).
  router.guarded({
    method: 'GET',
    url: '/api/records/mine/full',
    permission: 'records.write',
    // A few queries for every sheet: a Word file now and then needs no more (review, 14 Dec 2026).
    rateLimit: { max: 10, timeWindow: '1 hour', per: 'session' },
    response: z.array(RecordView),
    handler: async ({ user }) => {
      const ids = await db
        .selectFrom('work_records')
        .select('id')
        .where('student_id', '=', user.id)
        .orderBy('sheet_no')
        .execute();
      const out: z.input<typeof RecordView>[] = [];
      // Ten at a time: a long course has hundreds of sheets, each a few small queries.
      for (let at = 0; at < ids.length; at += 10)
        out.push(...(await Promise.all(ids.slice(at, at + 10).map((r) => view(db, user, r.id)))));
      return out;
    },
  });

  router.guarded({
    method: 'GET',
    url: '/api/records/mine',
    permission: 'records.write',
    response: z.array(
      z.object({
        id: z.string(),
        kind: z.string(),
        sheetNo: z.number(),
        dishName: z.string(),
        recordOn: z.string(),
        subject: z.string().nullable(),
        status: z.string(),
        late: z.boolean(),
        /** Sent back for correction and not yet submitted again. */
        returned: z.boolean(),
        review: z
          .object({
            // Absent, not empty, when the college hides them.
            rating: z.number().nullable().optional(),
            marksAwarded: z.number().nullable().optional(),
            marksMax: z.number().nullable().optional(),
          })
          .nullable(),
      }),
    ),
    handler: async ({ user }) => {
      const sees = await studentSees(db);
      const rows = await db
        .selectFrom('work_records as r')
        .innerJoin('activity_sessions as s', 's.id', 'r.session_id')
        .leftJoin('subjects as sub', 'sub.id', 's.subject_id')
        .leftJoin('assessments as a', (join) =>
          join.onRef('a.record_id', '=', 'r.id').on('a.status', '=', ASSESSMENT_STATUS.signedOff),
        )
        .select([
          'r.id',
          'r.kind',
          'r.sheet_no',
          'r.dish_name',
          'r.record_on',
          'r.status',
          'r.is_late',
          'r.returned_at',
          'sub.name as subject',
          'a.id as reviewId',
          'a.rating',
          'a.marks_awarded',
          'a.marks_max',
        ])
        .where('r.student_id', '=', user.id)
        .orderBy('r.record_on', 'desc')
        .orderBy('r.sheet_no', 'desc')
        .execute();
      return rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        sheetNo: r.sheet_no,
        dishName: r.dish_name,
        recordOn: r.record_on,
        subject: r.subject,
        status: r.status,
        late: r.is_late,
        returned: r.status === RECORD_STATUS.draft && r.returned_at !== null,
        review: r.reviewId
          ? {
              ...(sees.rating ? { rating: r.rating } : {}),
              ...(sees.marks
                ? { marksAwarded: number(r.marks_awarded), marksMax: number(r.marks_max) }
                : {}),
            }
          : null,
      }));
    },
  });

  // The signed-in student's records for a session: which dishes are started.
  router.guarded({
    method: 'GET',
    url: '/api/records',
    permission: 'records.read',
    query: z.object({ sessionId: z.uuid() }),
    response: z.array(
      z.object({ id: z.string(), dishId: z.string(), dishName: z.string(), status: z.string() }),
    ),
    handler: async ({ user, query }) => {
      const rows = await db
        .selectFrom('work_records')
        .select(['id', 'dish_id', 'dish_name', 'status', 'student_id'])
        .where('session_id', '=', query.sessionId)
        .where('student_id', '=', user.id)
        .orderBy('sheet_no')
        .execute();
      return rows
        .filter((r) => can(user, 'records.read', { studentId: r.student_id }))
        .map((r) => ({ id: r.id, dishId: r.dish_id, dishName: r.dish_name, status: r.status }));
    },
  });

  router.guarded({
    method: 'GET',
    url: '/api/records/:id',
    permission: 'records.read',
    params: IdParams,
    response: RecordView,
    handler: async ({ user, params }) => view(db, user, params.id),
  });
  // The header, method and notes. Changing pax rescales every line not changed by hand (J4.2).
  router.guarded({
    method: 'PATCH',
    url: '/api/records/:id',
    permission: 'records.write',
    params: IdParams,
    body: Header,
    response: RecordView,
    handler: async ({ user, params, body }) => {
      const { record } = await findRecord(db, user, params.id, 'records.write');
      const conflicts: ('method' | 'notes')[] = [];
      if (body.portionUnitId) {
        const unit = await db
          .selectFrom('units')
          .select('id')
          .where('id', '=', body.portionUnitId)
          .executeTakeFirst();
        if (!unit) throw invalid('portionUnitId', 'There is no such unit.');
      }
      await db.transaction().execute(async (trx) => {
        const current = await lockDraft(trx, record.id);
        const size = body.portionSize === undefined ? undefined : body.portionSize;
        const unitId = body.portionUnitId;
        const nextSize = size === undefined ? current.portion_size : size;
        const nextUnit = unitId === undefined ? current.portion_unit_id : unitId;
        if ((nextSize === null) !== (nextUnit === null))
          throw invalid('portionUnitId', 'Give the portion size and its unit together.');
        // Two devices changed the same text: the newest edit (this one) wins, and the text it
        // replaces is kept as a recoverable revision; the answer says which sections.
        for (const section of ['method', 'notes'] as const) {
          const incoming = body[section];
          const base = body.baseVersions?.[section];
          const stored = current[section];
          const version = section === 'method' ? current.method_version : current.notes_version;
          const own = body.sentBefore?.[section];
          if (
            incoming !== undefined &&
            base !== undefined &&
            base !== version &&
            stored !== incoming &&
            stored.trim() !== '' &&
            !(own && createHash('sha256').update(stored).digest('hex') === own)
          ) {
            await keepRevision(trx, record.id, section, stored, 'conflict');
            conflicts.push(section);
          }
        }
        const header = [
          'pax',
          'recordOn',
          'cookingTimeMin',
          'temperatureC',
          'yieldPortions',
          'portionSize',
          'portionUnitId',
        ].some((k) => k in body);
        await trx
          .updateTable('work_records')
          .set((eb) => ({
            ...(body.pax === undefined ? {} : { pax: body.pax }),
            ...(body.recordOn === undefined ? {} : { record_on: body.recordOn }),
            ...(body.cookingTimeMin === undefined ? {} : { cooking_time_min: body.cookingTimeMin }),
            ...(body.temperatureC === undefined ? {} : { temperature_c: body.temperatureC }),
            ...(body.yieldPortions === undefined ? {} : { yield_portions: body.yieldPortions }),
            ...(size === undefined ? {} : { portion_size: size }),
            ...(unitId === undefined ? {} : { portion_unit_id: unitId }),
            ...(body.method === undefined
              ? {}
              : { method: body.method, method_version: eb('method_version', '+', 1) }),
            ...(body.notes === undefined
              ? {}
              : { notes: body.notes, notes_version: eb('notes_version', '+', 1) }),
            ...(header ? { header_version: eb('header_version', '+', 1) } : {}),
          }))
          .where('id', '=', record.id)
          .execute();
        if (body.pax !== undefined && body.pax !== current.pax) {
          const scalable = await trx
            .selectFrom('record_ingredient_lines')
            .select(['id', 'base_quantity'])
            .where('record_id', '=', record.id)
            .where('removed_at', 'is', null)
            .where('is_manual', '=', false)
            .where('base_quantity', 'is not', null)
            .execute();
          for (const line of scalable) {
            await trx
              .updateTable('record_ingredient_lines')
              .set((eb) => ({
                quantity: scaleQuantity(
                  Number(line.base_quantity),
                  current.base_pax,
                  body.pax ?? current.pax,
                ),
                version: eb('version', '+', 1),
              }))
              .where('id', '=', line.id)
              .execute();
          }
          if (scalable.length > 0) {
            await trx
              .updateTable('work_records')
              .set((eb) => ({ lines_version: eb('lines_version', '+', 1) }))
              .where('id', '=', record.id)
              .execute();
            await recost(trx, record.id);
          }
        }
      });
      const saved = await view(db, user, record.id);
      return conflicts.length > 0 ? { ...saved, conflicts } : saved;
    },
  });

  // Text replaced on the sheet (ADR-0004 rule 4, audit A22): kept when two devices saved at once,
  // when the sheet was returned, or when an earlier one was put back. For whoever reads the sheet:
  // the student and the professors of the batch. Newest first; a section keeps at most
  // KEPT_REVISIONS besides one per return, so the list is never cut.
  router.guarded({
    method: 'GET',
    url: '/api/records/:id/revisions',
    permission: 'records.read',
    params: IdParams,
    response: z.array(
      z.object({
        id: z.string(),
        /** method or notes */
        section: z.string(),
        /** conflict, returned or restored */
        reason: z.string(),
        content: z.string(),
        createdAt: z.string(),
      }),
    ),
    handler: async ({ user, params }) => {
      const { record } = await findRecord(db, user, params.id, 'records.read');
      const rows = await db
        .selectFrom('record_revisions')
        .select(['id', 'section', 'reason', 'content', 'created_at'])
        .where('record_id', '=', record.id)
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .execute();
      return rows.map((r) => ({
        id: r.id,
        section: r.section,
        reason: r.reason,
        content: r.content,
        createdAt: r.created_at.toISOString(),
      }));
    },
  });

  // The student puts an earlier text back (audit A22), from the text they see now: the one it
  // replaces is kept in its turn, so nothing is lost either way.
  router.guarded({
    method: 'POST',
    url: '/api/records/:id/revisions/:revisionId/restore',
    permission: 'records.write',
    params: z.object({ id: z.uuid(), revisionId: z.uuid() }),
    body: z.object({ baseVersion: z.number().int().min(1) }),
    response: RecordView,
    handler: async ({ user, params, body }) => {
      const { record } = await findRecord(db, user, params.id, 'records.write');
      await db.transaction().execute(async (trx) => {
        const current = await lockDraft(trx, record.id);
        const revision = await trx
          .selectFrom('record_revisions')
          .select(['section', 'content'])
          .where('id', '=', params.revisionId)
          .where('record_id', '=', record.id)
          .executeTakeFirst();
        if (!revision) throw new HttpError(404, 'not_found', 'There is no such earlier version.');
        const section = revision.section === 'notes' ? 'notes' : 'method';
        const version = section === 'method' ? current.method_version : current.notes_version;
        if (body.baseVersion !== version)
          throw new HttpError(
            409,
            'stale',
            'The text changed since you opened it. Look at it again, then put the earlier one back.',
          );
        if (current[section] === revision.content) return;
        if (current[section].trim() !== '')
          await keepRevision(trx, record.id, section, current[section], 'restored');
        await trx
          .updateTable('work_records')
          .set((eb) =>
            section === 'method'
              ? { method: revision.content, method_version: eb('method_version', '+', 1) }
              : { notes: revision.content, notes_version: eb('notes_version', '+', 1) },
          )
          .where('id', '=', record.id)
          .execute();
      });
      return view(db, user, record.id);
    },
  });

  // The ingredient table as a whole, in order (J4.3). Lines keep their ids; a line left out is
  // removed (kept as a tombstone for the sync rules); a quantity changed by hand is marked.
  // Submit (J5.5): the required parts are checked, the student's sign-off (name and time) is
  // recorded, and the record is locked for them. Late work is accepted and flagged.
  router.guarded({
    method: 'POST',
    url: '/api/records/:id/submit',
    permission: 'records.write',
    params: IdParams,
    body: z
      .object({
        /** When the sheet the device submits from was last returned; null if never. Left out
         * (an app from before it), not checked. */
        returnedAt: z.iso.datetime({ offset: true }).nullable().optional(),
      })
      .optional(),
    response: RecordView,
    handler: async ({ user, params, body, req }) => {
      const { record } = await findRecord(db, user, params.id, 'records.write');
      await db.transaction().execute(async (trx) => {
        const current = await lockDraft(trx, record.id);
        // A submit made on the sheet before it was returned (an answer lost, the submit sent
        // again later) is not a submit of the corrected sheet (audit A21).
        const sent = body?.returnedAt;
        if (
          sent !== undefined &&
          (sent === null ? null : new Date(sent).getTime()) !==
            (current.returned_at?.getTime() ?? null)
        )
          throw new HttpError(
            409,
            'stale',
            'This sheet came back to you for correction since. Read the note, then submit it again.',
          );
        const lines = await linesOf(trx, record.id);
        const issues: { path: string; message: string }[] = [];
        // An activity needs its procedure; its materials are optional (ADR-0028).
        const activity = current.kind === 'activity';
        if (current.method.trim() === '')
          issues.push({
            path: 'method',
            message: activity
              ? 'Write the procedure you followed before submitting.'
              : 'Write the method before submitting.',
          });
        if (lines.length === 0 && !activity)
          issues.push({ path: 'lines', message: 'Add at least one ingredient.' });
        for (const [i, l] of lines.entries())
          if (l.quantity === null)
            issues.push({ path: `lines.${i}.quantity`, message: 'Give a quantity.' });
        if (issues.length > 0)
          throw new HttpError(400, 'incomplete', 'Some parts are missing.', issues);
        const { late: afterWindow } = await trx
          .selectFrom('activity_sessions as s')
          .select(sql<boolean>`now() > ${uploadClosesAt}`.as('late'))
          .where('s.id', '=', current.session_id)
          .executeTakeFirstOrThrow();
        // Lateness is about the first submission (ADR-0004): a correction the professor asked for
        // keeps the flag the work had.
        const late = current.returned_at ? current.is_late : afterWindow;
        // The practical's menu as it is now, for the printed sheet: a dish put on it later is not
        // on this sheet (audit A65).
        const menu = await trx
          .selectFrom('session_items as i')
          .innerJoin('dishes as d', 'd.id', 'i.dish_id')
          .select('d.name')
          .where('i.session_id', '=', current.session_id)
          .orderBy('i.position')
          .execute();
        await trx
          .updateTable('work_records')
          .set({
            status: RECORD_STATUS.submitted,
            submitted_at: new Date(),
            signoff_name: user.name.slice(0, 120),
            is_late: late,
            menu_names: menu.map((m) => m.name),
          })
          .where('id', '=', record.id)
          .execute();
        await recordStatus(trx, {
          entityType: 'work_record',
          entityId: record.id,
          from: RECORD_STATUS.draft,
          to: RECORD_STATUS.submitted,
          actorId: user.id,
        });
        await writeAudit(trx, {
          actorId: user.id,
          action: 'record.submitted',
          entityType: 'work_record',
          entityId: record.id,
          before: { status: RECORD_STATUS.draft },
          after: { status: RECORD_STATUS.submitted, isLate: late },
          requestId: req.id,
        });
      });
      // The stores count what this team used (Phase 21d), once the submission is saved.
      const saved = await db
        .selectFrom('work_records')
        .select(['session_id', 'dish_id', 'team_no'])
        .where('id', '=', record.id)
        .executeTakeFirstOrThrow();
      await syncAfter(db, [
        { sessionId: saved.session_id, dishId: saved.dish_id, teamNo: saved.team_no },
      ]);
      return view(db, user, record.id);
    },
  });

  router.guarded({
    method: 'PUT',
    url: '/api/records/:id/lines',
    permission: 'records.write',
    params: IdParams,
    body: z.object({
      lines: z.array(Line).max(MAX_LINES),
      /** The lines the device had: only these can it remove (ADR-0004 rule 5). */
      knownIds: z
        .array(z.uuid())
        .max(MAX_LINES * 2)
        .optional(),
    }),
    response: RecordView,
    handler: async ({ user, params, body }) => {
      const { record } = await findRecord(db, user, params.id, 'records.write');
      let capped: 'waiting' | 'today' | undefined;
      await db.transaction().execute(async (trx) => {
        const current = await lockDraft(trx, record.id);
        const existing = new Map((await linesOf(trx, record.id)).map((l) => [l.id, l]));
        // A line another device removed stays removed (ADR-0004 rule 5): it is left out here,
        // not refused, so the rest of this device's table still saves.
        const tombstones = new Set(
          (
            await trx
              .selectFrom('record_ingredient_lines')
              .select('id')
              .where('record_id', '=', record.id)
              .where('removed_at', 'is not', null)
              .execute()
          ).map((r) => r.id),
        );
        const lines = body.lines.filter((l) => !(l.id && tombstones.has(l.id)));
        const ids = lines.flatMap((l) => (l.id ? [l.id] : []));
        if (new Set(ids).size !== ids.length) throw invalid('lines', 'A line is listed twice.');
        const names = await checkRefs(trx, lines, existing);
        // The college's rates for an ingredient, looked up once each: those of ingredients the
        // phone names now, the rest (a name the server resolves) when first needed.
        type CollegeRate = { price_paise: number; pack_quantity: string; pack_unit_id: string };
        const collegeRates = new Map<string, CollegeRate[]>();
        const asCollege = [
          ...new Set(
            lines.flatMap((l) =>
              l.rate?.source === 'college' && l.ingredientId ? [l.ingredientId] : [],
            ),
          ),
        ];
        for (const id of asCollege) collegeRates.set(id, []);
        if (asCollege.length > 0)
          for (const r of await trx
            .selectFrom('ingredient_rates')
            .select(['ingredient_id', 'price_paise', 'pack_quantity', 'pack_unit_id'])
            .where('ingredient_id', 'in', asCollege)
            .execute())
            collegeRates.get(r.ingredient_id)?.push(r);
        const isCollegeRate = async (
          id: string | null,
          r: { pricePaise: number; quantity: number; unitId: string },
        ) => {
          if (!id) return false;
          let known = collegeRates.get(id);
          if (!known) {
            known = await trx
              .selectFrom('ingredient_rates')
              .select(['price_paise', 'pack_quantity', 'pack_unit_id'])
              .where('ingredient_id', '=', id)
              .execute();
            collegeRates.set(id, known);
          }
          return known.some(
            (c) =>
              c.price_paise === r.pricePaise &&
              Number(c.pack_quantity) === r.quantity &&
              c.pack_unit_id === r.unitId,
          );
        };
        let changed = false;
        for (const [position, l] of lines.entries()) {
          const old = l.id ? existing.get(l.id) : undefined;
          // Changed on another device since this one loaded it, and not changed here: the other
          // device's edit stands; only the order this device shows is taken.
          if (old && !l.edited && l.version !== undefined && l.version !== old.version) {
            if (old.position !== position) {
              await trx
                .updateTable('record_ingredient_lines')
                .set((eb) => ({ position, version: eb('version', '+', 1) }))
                .where('id', '=', old.id)
                .execute();
              changed = true;
            }
            continue;
          }
          const named = l.ingredientId
            ? {
                ingredientId: l.ingredientId,
                ingredientName: names.get(l.ingredientId) ?? l.ingredientName,
                requestId: null,
              }
            : old && sameWord(old, l.ingredientName)
              ? await keptLink(trx, user, old, l.ingredientName, l.requestIt)
              : await resolveName(trx, user, l.ingredientName, l.requestIt);
          if ('capped' in named && named.capped) capped = named.capped;
          const follows = old !== undefined && l.followPax && old.base_quantity !== null;
          // Left out (an app from before costing, a replay of a table kept on a phone): the stored
          // rate stays as it is, checked when it was written. A rate sent as "college" stays so
          // only if it is the line's own college rate unchanged (a store's price the sheet started
          // with is in no list, audit A53), or one of the college's rates for this ingredient;
          // else it is the student's.
          const keptAsStored = (r: { pricePaise: number; quantity: number; unitId: string }) =>
            old?.rate_source === 'college' &&
            old.ingredient_id === named.ingredientId &&
            old.rate_price_paise === r.pricePaise &&
            number(old.rate_quantity) === r.quantity &&
            old.rate_unit_id === r.unitId;
          const rate =
            l.rate === undefined
              ? old
                ? rateOf(old)
                : null
              : l.rate?.source === 'college' &&
                  !keptAsStored(l.rate) &&
                  !(await isCollegeRate(named.ingredientId, l.rate))
                ? { ...l.rate, source: 'other' as const }
                : l.rate;
          const manual = follows ? false : old ? old.is_manual || l.isManual : true;
          // A line not changed by hand follows the record's pax, whatever the screen sent: the
          // screen may not have rescaled yet when it saved.
          const quantity =
            old && !manual && old.base_quantity !== null
              ? scaleQuantity(Number(old.base_quantity), current.base_pax, current.pax)
              : l.quantity;
          const row = {
            ingredient_id: named.ingredientId,
            ingredient_name: named.ingredientName,
            request_id: named.requestId,
            quantity,
            unit_id: follows ? (old.base_unit_id ?? l.unitId) : l.unitId,
            mise_en_place: l.miseEnPlace || null,
            position,
            rate_price_paise: rate?.pricePaise ?? null,
            rate_quantity: rate?.quantity ?? null,
            rate_unit_id: rate?.unitId ?? null,
            rate_source: rate?.source ?? null,
            is_unpriced: l.unpriced ?? old?.is_unpriced ?? false,
          };
          if (!old) {
            // A new line, under the id the device gave it (ADR-0004 rule 1). An id already used
            // elsewhere is refused.
            const inserted = await trx
              .insertInto('record_ingredient_lines')
              .values({
                ...row,
                ...(l.id ? { id: l.id } : {}),
                record_id: record.id,
                is_manual: true,
              })
              .onConflict((oc) => oc.column('id').doNothing())
              .returning('id')
              .executeTakeFirst();
            if (!inserted) throw invalid(`lines.${position}.id`, 'This line is not on the record.');
            changed = true;
            continue;
          }
          const oldQuantity = old.quantity === null ? null : Number(old.quantity);
          const same =
            old.ingredient_id === row.ingredient_id &&
            old.ingredient_name === row.ingredient_name &&
            old.request_id === row.request_id &&
            oldQuantity === row.quantity &&
            old.unit_id === row.unit_id &&
            (old.mise_en_place ?? null) === row.mise_en_place &&
            old.position === position &&
            manual === old.is_manual &&
            old.rate_price_paise === row.rate_price_paise &&
            number(old.rate_quantity) === row.rate_quantity &&
            old.rate_unit_id === row.rate_unit_id &&
            old.rate_source === row.rate_source &&
            old.is_unpriced === row.is_unpriced;
          if (same) continue;
          await trx
            .updateTable('record_ingredient_lines')
            .set((eb) => ({
              ...row,
              is_manual: manual,
              version: eb('version', '+', 1),
            }))
            .where('id', '=', old.id)
            .execute();
          changed = true;
        }
        const kept = new Set(ids);
        // Only a line this device knew can it remove; one added on another device meanwhile is
        // kept, after this device's lines.
        const known = body.knownIds ? new Set(body.knownIds) : null;
        const removed = [...existing.keys()].filter(
          (id) => !kept.has(id) && (known === null || known.has(id)),
        );
        let after = lines.length;
        for (const [id, line] of existing) {
          if (kept.has(id) || removed.includes(id)) continue;
          if (line.position !== after)
            await trx
              .updateTable('record_ingredient_lines')
              .set({ position: after })
              .where('id', '=', id)
              .execute();
          after += 1;
        }
        // The cap is on the record, not on one request: lines kept from another device count.
        if (after > MAX_LINES)
          throw invalid('lines', `A record holds at most ${MAX_LINES} ingredient lines.`);
        if (removed.length > 0) {
          await trx
            .updateTable('record_ingredient_lines')
            .set((eb) => ({ removed_at: new Date(), version: eb('version', '+', 1) }))
            .where('id', 'in', removed)
            .execute();
          changed = true;
        }
        if (changed) {
          await trx
            .updateTable('work_records')
            .set((eb) => ({ lines_version: eb('lines_version', '+', 1) }))
            .where('id', '=', record.id)
            .execute();
          await recost(trx, record.id, true);
        }
      });
      const saved = await view(db, user, record.id);
      return capped
        ? {
            ...saved,
            notice:
              capped === 'today'
                ? `You asked for ${MAX_REQUESTS_A_DAY} new ingredients today, so a new name was kept as plain text. It can be requested tomorrow.`
                : `You have ${MAX_OPEN_REQUESTS} ingredient requests waiting, so a new name was kept as plain text. It can be requested once the catalogue catches up.`,
          }
        : saved;
    },
  });

  // The approval queue (J4.4): whoever may edit the catalogue resolves students' requests.
  router.guarded({
    method: 'GET',
    url: '/api/ingredient-requests',
    permission: 'catalogue.edit',
    response: z.object({
      requests: z.array(
        z.object({ id: z.string(), name: z.string(), lines: z.number(), createdAt: z.string() }),
      ),
      /** More are waiting than one answer holds: resolve these first. */
      more: z.boolean(),
    }),
    handler: async () => {
      const rows = await db
        .selectFrom('ingredient_requests as q')
        .select([
          'q.id',
          'q.name',
          'q.created_at',
          (eb) =>
            eb
              .selectFrom('record_ingredient_lines as l')
              .select(eb.fn.countAll<string>().as('n'))
              .whereRef('l.request_id', '=', 'q.id')
              .where('l.removed_at', 'is', null)
              .as('lines'),
        ])
        .where('q.status', '=', REQUEST_STATUS.open)
        // Only names some record still uses: a request left behind by retyping waits for nobody.
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom('record_ingredient_lines as l')
              .select('l.id')
              .whereRef('l.request_id', '=', 'q.id')
              .where('l.removed_at', 'is', null),
          ),
        )
        .orderBy('q.created_at')
        .limit(QUEUE + 1)
        .execute();
      return {
        requests: rows.slice(0, QUEUE).map((r) => ({
          id: r.id,
          name: r.name,
          lines: Number(r.lines ?? 0),
          createdAt: r.created_at.toISOString(),
        })),
        more: rows.length > QUEUE,
      };
    },
  });

  // Add it to the catalogue, point it at an item already there, or turn it down. Lines waiting on
  // it link to the item; in a draft they also take its name.
  router.guarded({
    method: 'POST',
    url: '/api/ingredient-requests/:id/resolve',
    permission: 'catalogue.edit',
    params: IdParams,
    body: z.discriminatedUnion('action', [
      z.object({ action: z.literal('add'), ingredient: IngredientInput }),
      z.object({ action: z.literal('merge'), ingredientId: z.uuid() }),
      z.object({ action: z.literal('reject'), note: z.string().trim().max(500).optional() }),
    ]),
    response: z.object({ ingredientId: z.string().nullable() }),
    handler: async ({ user, params, body, req }) => {
      let teams: Team[] = [];
      const done = await db.transaction().execute(async (trx) => {
        // The records first, then the request: the order a record save takes them in, so the
        // two never wait on each other in a circle.
        await sql`
          select r.id from work_records r
          where r.id in (select l.record_id from record_ingredient_lines l
                         where l.request_id = ${params.id})
          order by r.id
          for update`.execute(trx);
        const request = await trx
          .selectFrom('ingredient_requests')
          .select(['id', 'status', 'normalized_name'])
          .where('id', '=', params.id)
          .forUpdate()
          .executeTakeFirst();
        if (!request) throw new HttpError(404, 'not_found', 'There is no such request.');
        if (request.status !== REQUEST_STATUS.open)
          throw new HttpError(409, 'resolved', 'This request has already been dealt with.');
        let ingredient: { id: string; name: string } | null = null;
        let aliasAdded = false;
        teams = [];
        if (body.action === 'add') {
          const { id } = await createIngredient(
            trx,
            { actorId: user.id, requestId: req.id },
            body.ingredient,
          );
          ingredient = { id, name: body.ingredient.name };
        } else if (body.action === 'merge') {
          const found = await trx
            .selectFrom('ingredients')
            .select(['id', 'name'])
            .where('id', '=', body.ingredientId)
            .where('status', '=', ITEM_STATUS.active)
            .executeTakeFirst();
          if (!found) throw invalid('ingredientId', 'There is no such ingredient.');
          ingredient = found;
          // The student's word becomes another name for the item, so typing it again finds it.
          await lockNames(trx);
          if (!(await nameClash(trx, [request.normalized_name]))) {
            const added = await trx
              .updateTable('ingredients')
              .set({ aliases: sql<string[]>`array_append(aliases, ${request.normalized_name})` })
              .where('id', '=', found.id)
              .where(sql<boolean>`cardinality(aliases) < 20`)
              .returning('id')
              .executeTakeFirst();
            aliasAdded = added !== undefined;
          }
          // A catalogue change, audited like any other (J2.7).
          if (aliasAdded)
            await writeAudit(trx, {
              actorId: user.id,
              action: 'ingredient.updated',
              entityType: 'ingredient',
              entityId: found.id,
              after: { aliasAdded: request.normalized_name },
              requestId: req.id,
            });
        }
        const to =
          body.action === 'add'
            ? REQUEST_STATUS.approved
            : body.action === 'merge'
              ? REQUEST_STATUS.merged
              : REQUEST_STATUS.rejected;
        await trx
          .updateTable('ingredient_requests')
          .set({
            status: to,
            resolved_by: user.id,
            resolved_ingredient_id: ingredient?.id ?? null,
            resolved_at: new Date(),
            note: body.action === 'reject' ? (body.note ?? null) : null,
          })
          .where('id', '=', request.id)
          .execute();
        if (ingredient) {
          const linked = ingredient;
          await sql`
            update record_ingredient_lines l
            set ingredient_id = ${linked.id},
                ingredient_name = case when r.status = 'draft' then ${linked.name} else l.ingredient_name end,
                version = l.version + 1
            from work_records r
            where r.id = l.record_id and l.request_id = ${request.id}`.execute(trx);
          await sql`
            update work_records r set lines_version = lines_version + 1
            where exists (select 1 from record_ingredient_lines l
                          where l.record_id = r.id and l.request_id = ${request.id})`.execute(trx);
          // The submitted sheets whose line is now an ingredient: their teams are counted again
          // below, so the stores take what was used (audit A3).
          teams = await trx
            .selectFrom('work_records as r')
            .select(['r.session_id as sessionId', 'r.dish_id as dishId', 'r.team_no as teamNo'])
            .where('r.kind', '=', 'food_production')
            .where('r.submitted_at', 'is not', null)
            .where('r.dish_id', 'is not', null)
            .where((eb) =>
              eb.exists(
                eb
                  .selectFrom('record_ingredient_lines as l')
                  .select('l.id')
                  .whereRef('l.record_id', '=', 'r.id')
                  .where('l.request_id', '=', request.id),
              ),
            )
            .distinct()
            .execute();
        }
        await recordStatus(trx, {
          entityType: 'ingredient_request',
          entityId: request.id,
          from: REQUEST_STATUS.open,
          to,
          actorId: user.id,
        });
        await writeAudit(trx, {
          actorId: user.id,
          action: `ingredient_request.${to}`,
          entityType: 'ingredient_request',
          entityId: request.id,
          before: { status: REQUEST_STATUS.open },
          // The note is free text and may name someone: the audit says only that there is one.
          after: {
            status: to,
            ingredientId: ingredient?.id ?? null,
            hasNote: body.action === 'reject' && !!body.note,
            aliasAdded,
          },
          requestId: req.id,
        });
        return { ingredientId: ingredient?.id ?? null };
      });
      await syncAfter(db, teams);
      return done;
    },
  });
}
