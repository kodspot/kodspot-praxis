// A function's team (Phase 23b; Kishan, 24 Dec 2026): the college's duties, who is put on a
// function with which duty (staff and students of any batch), what the menu needs and about what
// it costs, the updates that replace the WhatsApp thread, and who is told of what. Planned side by
// side with the booking: nothing here waits for the menu or the principal.
// A chef or a student reads only the functions they are on, and never the customer's details.
import { inTransaction, QUEUES, sql, writeAudit, type Db, type Queue } from '@praxis/db';
import {
  fromMilli,
  lineCost,
  milli,
  perPortionPaise,
  scale,
  showQuantity,
  toBase,
  type CostUnit,
  type RequestUser,
} from '@praxis/shared';
import { z } from 'zod';
import { alreadySaved, HttpError, uniqueOr409, type Router } from '../routes.ts';
import { currentRates } from './catalogue.ts';

const invalid = (path: string, message: string) =>
  new HttpError(400, 'invalid_request', message, [{ path, message }]);

/** What a college starts with; it renames, adds and archives its own in Functions → Setup. */
const DEFAULT_DUTIES: readonly (readonly [string, boolean])[] = [
  ['In charge', false],
  ['Chef', true],
  ['Kitchen', true],
  ['Service', false],
  ['Buffet counter', false],
  ['Table setup', false],
  ['Reception', false],
  ['Stewarding', false],
  ['Stores', false],
];

/** The college's duties, made the first time they are asked for. */
export async function dutiesOf(db: Db) {
  const read = () =>
    db
      .selectFrom('function_duties')
      .select(['id', 'name', 'is_kitchen', 'status'])
      .orderBy('position')
      .orderBy('name')
      .execute();
  const found = await read();
  if (found.length > 0) return found;
  await db.transaction().execute(async (trx) => {
    // One at a time per college, so two first readers do not make two lists.
    await sql`select pg_advisory_xact_lock(hashtext('functions:duties:' || current_tenant_id()::text))`.execute(
      trx,
    );
    const any = await trx.selectFrom('function_duties').select('id').limit(1).executeTakeFirst();
    if (!any)
      await trx
        .insertInto('function_duties')
        .values(
          DEFAULT_DUTIES.map(([name, isKitchen], position) => ({
            name,
            is_kitchen: isKitchen,
            position,
          })),
        )
        .execute();
  });
  return read();
}

export const TeamMember = z.object({
  userId: z.string(),
  name: z.string(),
  /** A student's URN and batch: for those who plan, never for the rest of the team. */
  urn: z.string().nullable(),
  batch: z.string().nullable(),
  student: z.boolean(),
  dutyId: z.string(),
  duty: z.string(),
  /** Has read the function since its date, time, venue or menu last changed. */
  seen: z.boolean(),
  outcome: z.string().nullable(),
  hours: z.number().nullable(),
});

export async function teamOf(db: Db, functionId: string, changedAt: Date) {
  const found = await db
    .selectFrom('function_assignments as a')
    .innerJoin('users as u', 'u.id', 'a.user_id')
    .innerJoin('function_duties as d', 'd.id', 'a.duty_id')
    .select([
      'a.user_id',
      'u.name',
      'u.urn',
      'a.duty_id',
      // The name kept when the work was confirmed, else today's (audit A65).
      sql<string>`coalesce(a.duty_name, d.name)`.as('duty'),
      'd.is_kitchen',
      'a.seen_at',
      'a.outcome',
      sql<string | null>`a.hours::text`.as('hours'),
      sql<string | null>`(select b.name from batch_members bm join batches b on b.id = bm.batch_id
        where bm.user_id = u.id and bm.member_kind = 'student' and bm.left_on is null limit 1)`.as(
        'batch',
      ),
      sql<boolean>`exists (select 1 from user_roles ur join roles r on r.id = ur.role_id
        where ur.user_id = u.id and r.key = 'student')`.as('is_student'),
    ])
    .where('a.function_id', '=', functionId)
    .orderBy('d.position')
    .orderBy('u.name')
    .execute();
  return found.map((m) => ({
    userId: m.user_id,
    name: m.name,
    urn: m.urn,
    batch: m.batch,
    student: m.is_student,
    dutyId: m.duty_id,
    duty: m.duty,
    kitchen: m.is_kitchen,
    seen: m.seen_at !== null && new Date(m.seen_at) >= changedAt,
    outcome: m.outcome,
    hours: m.hours === null ? null : Number(m.hours),
  }));
}

export const Needs = z.object({
  /** The guests the estimate is for: the most expected. */
  pax: z.number(),
  lines: z.array(
    z.object({
      name: z.string(),
      need: z.string(),
      ingredientId: z.string(),
      /** The same in the ingredient's base unit (g, ml or pieces), to 3 decimals, as text. */
      quantity: z.string(),
      dimension: z.string(),
    }),
  ),
  /** Menu lines that are not dishes of the Catalogue, dishes with no recipe, and ingredients a
   * recipe uses in a unit of another kind with no conversion: none of them is in the estimate. */
  notInCatalogue: z.array(z.string()),
  noRecipe: z.array(z.string()),
  notConverted: z.array(z.string()),
  /** About what the ingredients cost at the college's rates, and for one guest; with how many
   * recipe lines have no rate and so are not in it. For those who plan only. */
  costPaise: z.number().nullable(),
  perHeadPaise: z.number().nullable(),
  noRate: z.number(),
});

/**
 * About what a function's menu needs for its guests, from each dish's recipe (as the stores
 * estimate the coming practicals), and about what that costs at the college's rates. An estimate,
 * said as one. `withCost` false leaves the money out: the kitchen sees quantities only.
 */
export async function needsOf(
  db: Db,
  functionId: string,
  pax: number | null,
  withCost: boolean,
): Promise<z.infer<typeof Needs> | null> {
  if (!pax) return null;
  const items = await db
    .selectFrom('function_items as i')
    .leftJoin('dishes as d', 'd.id', 'i.dish_id')
    .select(['i.name', 'i.dish_id', 'i.pax', 'd.base_pax', 'd.kind'])
    .where('i.function_id', '=', functionId)
    .orderBy('i.position')
    .execute();
  const dishIds = [...new Set(items.flatMap((i) => (i.dish_id ? [i.dish_id] : [])))];
  const [lines, units, rates] = await Promise.all([
    dishIds.length === 0
      ? []
      : db
          .selectFrom('dish_ingredients as di')
          .innerJoin('ingredients as g', 'g.id', 'di.ingredient_id')
          .innerJoin('units as own', 'own.id', 'g.default_unit_id')
          .innerJoin('units as u', 'u.id', 'di.unit_id')
          .leftJoin('ingredient_conversions as c', (join) =>
            join
              .onRef('c.ingredient_id', '=', 'g.id')
              .onRef('c.from_dimension', '=', 'u.dimension'),
          )
          .select([
            'di.dish_id',
            'di.unit_id',
            'g.id as ingredient',
            'g.name',
            'own.dimension',
            'u.dimension as unit_dimension',
            sql<string>`di.quantity::text`.as('quantity'),
            sql<string>`u.to_base_factor::text`.as('factor'),
            sql<string | null>`c.factor::text`.as('conversion'),
          ])
          .where('di.dish_id', 'in', dishIds)
          .where('g.kind', '=', 'ingredient')
          .execute(),
    withCost ? db.selectFrom('units').select(['id', 'dimension', 'to_base_factor']).execute() : [],
    withCost ? currentRates(db) : new Map<string, never>(),
  ]);
  const costUnits = new Map<string, CostUnit>(
    units.map((u) => [u.id, { dimension: u.dimension, toBaseFactor: Number(u.to_base_factor) }]),
  );
  const need = new Map<string, { id: string; name: string; dimension: string; quantity: bigint }>();
  const notConverted = new Set<string>();
  let costPaise = 0;
  let noRate = 0;
  // A dish written twice on the menu is cooked twice.
  for (const item of items) {
    if (!item.dish_id || item.kind !== 'dish' || !item.base_pax) continue;
    for (const l of lines.filter((x) => x.dish_id === item.dish_id)) {
      // For the guests the line is cooked for, when it says so: otherwise all of them.
      const scaled = scale(milli(l.quantity), item.pax ?? pax, item.base_pax);
      if (withCost) {
        const cost = lineCost(
          {
            quantity: Number(scaled) / 1000,
            unitId: l.unit_id,
            rate: rates.get(l.ingredient) ?? null,
            unpriced: false,
          },
          costUnits,
        );
        if (cost.kind === 'costed') costPaise += cost.paise;
        else noRate += 1;
      }
      let base = toBase(scaled, l.factor);
      if (l.unit_dimension !== l.dimension) {
        // Said, not left out quietly: the estimate would be too low.
        if (l.conversion === null) {
          notConverted.add(l.name);
          continue;
        }
        base = toBase(base, l.conversion);
      }
      const one = need.get(l.ingredient) ?? {
        id: l.ingredient,
        name: l.name,
        dimension: l.dimension,
        quantity: 0n,
      };
      one.quantity += base;
      need.set(l.ingredient, one);
    }
  }
  const withRecipe = new Set(lines.map((l) => l.dish_id));
  return {
    pax,
    lines: [...need.values()]
      .toSorted((a, b) => a.name.localeCompare(b.name))
      .map((n) => ({
        name: n.name,
        need: showQuantity(n.quantity, n.dimension),
        ingredientId: n.id,
        quantity: fromMilli(n.quantity),
        dimension: n.dimension,
      })),
    notInCatalogue: items.filter((i) => !i.dish_id || i.kind !== 'dish').map((i) => i.name),
    noRecipe: [
      ...new Set(
        items
          .filter((i) => i.dish_id && i.kind === 'dish' && !withRecipe.has(i.dish_id))
          .map((i) => i.name),
      ),
    ],
    notConverted: [...notConverted],
    costPaise: withCost ? costPaise : null,
    perHeadPaise: withCost ? perPortionPaise(costPaise, pax) : null,
    noRate,
  };
}

export const Update = z.object({
  kind: z.string(),
  body: z.string(),
  by: z.string().nullable(),
  at: z.string(),
});

/** The most updates a function's page shows: the newest, and it says the rest are left out. */
const UPDATES_CAP = 200;

/**
 * A function's newest updates, oldest first, as far as this reader may see them, and whether
 * older ones were left out (audit A47).
 */
export async function updatesOf(
  db: Db,
  functionId: string,
  reader: 'planner' | 'kitchen' | 'team',
) {
  const found = await db
    .selectFrom('function_updates as e')
    .leftJoin('users as u', 'u.id', 'e.author_id')
    .select(['e.kind', 'e.body', 'u.name', 'e.created_at'])
    .where('e.function_id', '=', functionId)
    .$if(reader === 'kitchen', (q) => q.where('e.audience', 'in', ['kitchen', 'team']))
    .$if(reader === 'team', (q) => q.where('e.audience', '=', 'team'))
    .orderBy('e.created_at', 'desc')
    .orderBy('e.id', 'desc')
    .limit(UPDATES_CAP + 1)
    .execute();
  return {
    updates: found
      .slice(0, UPDATES_CAP)
      .toReversed()
      .map((e) => ({
        kind: e.kind,
        body: e.body,
        by: e.name,
        at: new Date(e.created_at).toISOString(),
      })),
    capped: found.length > UPDATES_CAP,
  };
}

export const addUpdate = (
  trx: Db,
  functionId: string,
  entry: { kind: 'terms' | 'menu' | 'team' | 'note'; body: string; audience: string },
  authorId: string | null,
  id?: string,
) =>
  trx
    .insertInto('function_updates')
    .values({ ...(id ? { id } : {}), function_id: functionId, author_id: authorId, ...entry })
    .execute();

type Notice = {
  type: 'function_awaiting' | 'function_decided' | 'function_assigned' | 'function_changed';
  title: string;
  body: string;
  link: string;
};

/** Inbox entries for these people, pushed by the same transaction's job. */
export async function notify(
  trx: Db,
  queue: Queue,
  tenantId: string,
  userIds: string[],
  entry: Notice,
): Promise<void> {
  const to = [...new Set(userIds)];
  if (to.length === 0) return;
  const made = await trx
    .insertInto('notifications')
    .values(to.map((userId) => ({ user_id: userId, ...entry })))
    .returning('id')
    .execute();
  await queue.send(
    QUEUES.push,
    { tenantId, notificationIds: made.map((m) => m.id) },
    { db: inTransaction(trx) },
  );
}

/** Who is on a function: everyone, or the kitchen duties only. */
export async function teamIds(trx: Db, functionId: string, kitchenOnly = false): Promise<string[]> {
  const found = await trx
    .selectFrom('function_assignments as a')
    .innerJoin('function_duties as d', 'd.id', 'a.duty_id')
    .select('a.user_id')
    .where('a.function_id', '=', functionId)
    .$if(kitchenOnly, (q) => q.where('d.is_kitchen', '=', true))
    .execute();
  return found.map((m) => m.user_id);
}

/** This person's place on a function, if they have one. */
export async function membership(db: Db, userId: string, functionId: string) {
  return db
    .selectFrom('function_assignments as a')
    .innerJoin('function_duties as d', 'd.id', 'a.duty_id')
    .select([
      sql<string>`coalesce(a.duty_name, d.name)`.as('duty'),
      'd.is_kitchen',
      'a.seen_at',
      sql<boolean>`exists (select 1 from user_roles ur join roles r on r.id = ur.role_id
        where ur.user_id = a.user_id and r.key = 'student')`.as('is_student'),
    ])
    .where('a.function_id', '=', functionId)
    .where('a.user_id', '=', userId)
    .executeTakeFirst();
}

/** What the rest of functions.ts lends this file: its switch, its row lock and its naming. */
export interface TeamDeps {
  requireOn: () => Promise<void>;
  sees: (user: RequestUser) => boolean;
  /** The function held for a change, for someone who plans; 404 otherwise. */
  held: (
    trx: Db,
    user: RequestUser,
    id: string,
  ) => Promise<{ id: string; status: string; label: string; standing: string; length: number }>;
}

const IdParams = z.object({ id: z.uuid() });
const DutyName = z.string().trim().min(1).max(60);
const DUTY_TAKEN = 'Another duty has this name.';
/** Who can be put on a function: students, professors, chefs and the principal. */
const TEAM_ROLES = ['student', 'professor', 'chef', 'principal'];
/** What a person put on a completed function did (audit A43): said with them, as at closing. */
const Outcome = z.object({
  outcome: z.enum(['worked', 'absent']),
  /** Left out: the function's own length. */
  hours: z.number().min(0).max(24).multipleOf(0.5).optional(),
});
/** The most people on one function: what one closing can say of them (function-records.ts). */
export const TEAM_CAP = 150;

export function registerFunctionTeam(router: Router, db: Db, queue: Queue, deps: TeamDeps): void {
  const DutyView = z.object({
    id: z.string(),
    name: z.string(),
    isKitchen: z.boolean(),
    status: z.string(),
  });
  const planning = async (user: RequestUser) => {
    await deps.requireOn();
    if (!deps.sees(user)) throw new HttpError(404, 'not_found', 'There is no such banquet order.');
  };

  // --- Duties: the college's own list, kept here and not in the college's Settings.
  router.guarded({
    method: 'GET',
    url: '/api/functions/duties',
    permission: 'functions.read',
    response: z.array(DutyView),
    handler: async ({ user }) => {
      await planning(user);
      return (await dutiesOf(db)).map((d) => ({
        id: d.id,
        name: d.name,
        isKitchen: d.is_kitchen,
        status: d.status,
      }));
    },
  });
  router.guarded({
    method: 'POST',
    url: '/api/functions/duties',
    permission: 'functions.manage',
    body: z.object({ name: DutyName, isKitchen: z.boolean().default(false) }),
    response: z.object({ id: z.string() }),
    handler: async ({ user, body, req }) => {
      await deps.requireOn();
      const existing = await dutiesOf(db);
      return uniqueOr409(
        db.transaction().execute(async (trx) => {
          const { id } = await trx
            .insertInto('function_duties')
            .values({ name: body.name, is_kitchen: body.isKitchen, position: existing.length })
            .returning('id')
            .executeTakeFirstOrThrow();
          await writeAudit(trx, {
            actorId: user.id,
            action: 'function_duty.created',
            entityType: 'function_duty',
            entityId: id,
            after: body,
            requestId: req.id,
          });
          return { id };
        }),
        DUTY_TAKEN,
        'name',
      );
    },
  });
  router.guarded({
    method: 'PATCH',
    url: '/api/functions/duties/:id',
    permission: 'functions.manage',
    params: IdParams,
    body: z.object({
      name: DutyName.optional(),
      isKitchen: z.boolean().optional(),
      archived: z.boolean().optional(),
    }),
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, body, req }) => {
      await deps.requireOn();
      return uniqueOr409(
        db.transaction().execute(async (trx) => {
          const duty = await trx
            .selectFrom('function_duties')
            .select(['id', 'name', 'is_kitchen', 'status'])
            .where('id', '=', params.id)
            .forUpdate()
            .executeTakeFirst();
          if (!duty) throw new HttpError(404, 'not_found', 'There is no such duty.');
          const after = {
            name: body.name ?? duty.name,
            is_kitchen: body.isKitchen ?? duty.is_kitchen,
            status:
              body.archived === undefined ? duty.status : body.archived ? 'archived' : 'active',
          };
          await trx.updateTable('function_duties').set(after).where('id', '=', duty.id).execute();
          await writeAudit(trx, {
            actorId: user.id,
            action: 'function_duty.changed',
            entityType: 'function_duty',
            entityId: duty.id,
            before: { name: duty.name, is_kitchen: duty.is_kitchen, status: duty.status },
            after,
            requestId: req.id,
          });
          return { ok: true as const };
        }),
        DUTY_TAKEN,
        'name',
      );
    },
  });

  // --- Finding people for a team. Whoever plans functions sees every student of the college by
  // name, URN and batch here: wider than a professor's own batches, and said where the principal
  // gives the right (SECURITY.md, Functions).
  router.guarded({
    method: 'GET',
    url: '/api/functions/people',
    permission: 'functions.manage',
    query: z.object({ q: z.string().trim().min(2).max(60) }),
    response: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        urn: z.string().nullable(),
        batch: z.string().nullable(),
        student: z.boolean(),
      }),
    ),
    handler: async ({ query }) => {
      await deps.requireOn();
      const needle = `%${query.q.replaceAll(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const found = await db
        .selectFrom('users as u')
        .select([
          'u.id',
          'u.name',
          'u.urn',
          sql<
            string | null
          >`(select b.name from batch_members bm join batches b on b.id = bm.batch_id
            where bm.user_id = u.id and bm.member_kind = 'student' and bm.left_on is null limit 1)`.as(
            'batch',
          ),
          sql<boolean>`exists (select 1 from user_roles ur join roles r on r.id = ur.role_id
            where ur.user_id = u.id and r.key = 'student')`.as('student'),
        ])
        .where('u.status', 'in', ['active', 'invited'])
        .where((eb) => eb.or([eb('u.name', 'ilike', needle), eb('u.urn', 'ilike', needle)]))
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom('user_roles as ur')
              .innerJoin('roles as r', 'r.id', 'ur.role_id')
              .select('ur.id')
              .whereRef('ur.user_id', '=', 'u.id')
              .where('r.key', 'in', TEAM_ROLES),
          ),
        )
        .orderBy('u.name')
        .limit(20)
        .execute();
      return found;
    },
  });

  // --- The team, one person at a time: put on with a duty (or given another), or taken off.
  // One change a request, so two planners at work on one team never undo each other (review,
  // 24 Dec 2026). The person is told at once. A completed function is corrected the same way
  // (audit A43): someone left off is put on with what they did, someone put on by mistake taken off.
  const changeTeam = async (
    user: RequestUser,
    requestId: string,
    functionId: string,
    personId: string,
    dutyId: string | null,
    did?: z.infer<typeof Outcome>,
  ) => {
    // The college's duties exist before the transaction: making them needs one of its own.
    await deps.requireOn();
    await dutiesOf(db);
    return db.transaction().execute(async (trx) => {
      const fn = await deps.held(trx, user, functionId);
      const completed = fn.status === 'completed';
      if (fn.status === 'cancelled')
        throw new HttpError(
          409,
          'conflict',
          'This banquet order is over: its team stays as it is.',
        );
      if (did && !completed)
        throw invalid('outcome', 'What someone did is said when the banquet order is completed.');
      const had = await trx
        .selectFrom('function_assignments')
        .select(['duty_id', 'outcome', 'hours'])
        .where('function_id', '=', fn.id)
        .where('user_id', '=', personId)
        .forUpdate()
        .executeTakeFirst();
      const link = `/functions/${fn.id}`;
      let change: 'added' | 'moved' | 'removed';
      let notice: { title: string; body: string; link: string };
      if (dutyId === null) {
        if (!had) return { ok: true as const };
        await trx
          .deleteFrom('function_assignments')
          .where('function_id', '=', fn.id)
          .where('user_id', '=', personId)
          .execute();
        change = 'removed';
        notice = {
          title: 'You are taken off a banquet order',
          body: completed ? `${fn.label}. It is not in your record of banquet orders.` : fn.label,
          link: '/functions',
        };
      } else {
        if (had?.duty_id === dutyId) return { ok: true as const };
        if (completed && had)
          throw new HttpError(
            409,
            'conflict',
            'This banquet order is over: its duties stay as they are.',
          );
        if (completed && !did) throw invalid('outcome', 'Say whether they worked or did not come.');
        // A new place needs a duty in use.
        const duty = await trx
          .selectFrom('function_duties')
          .select('name')
          .where('id', '=', dutyId)
          .where('status', '=', 'active')
          .executeTakeFirst();
        if (!duty) throw invalid('dutyId', 'Choose a duty in use.');
        if (had) {
          await trx
            .updateTable('function_assignments')
            .set({ duty_id: dutyId })
            .where('function_id', '=', fn.id)
            .where('user_id', '=', personId)
            .execute();
          change = 'moved';
          notice = {
            title: 'Your duty on a banquet order has changed',
            body: `${fn.label}: you are now on ${duty.name}.`,
            link,
          };
        } else {
          const person = await trx
            .selectFrom('users as u')
            .select('u.id')
            .where('u.id', '=', personId)
            .where('u.status', 'in', ['active', 'invited'])
            .where((eb) =>
              eb.exists(
                eb
                  .selectFrom('user_roles as ur')
                  .innerJoin('roles as r', 'r.id', 'ur.role_id')
                  .select('ur.id')
                  .whereRef('ur.user_id', '=', 'u.id')
                  .where('r.key', 'in', TEAM_ROLES),
              ),
            )
            .executeTakeFirst();
          if (!person)
            throw invalid(
              'userId',
              'Only students and staff of your college go on a banquet order.',
            );
          const { size } = await trx
            .selectFrom('function_assignments')
            .select(sql<number>`count(*)::int`.as('size'))
            .where('function_id', '=', fn.id)
            .executeTakeFirstOrThrow();
          if (size >= TEAM_CAP)
            throw invalid('userId', `A banquet order's team holds at most ${TEAM_CAP} people.`);
          await trx
            .insertInto('function_assignments')
            .values({
              function_id: fn.id,
              user_id: personId,
              duty_id: dutyId,
              added_by: user.id,
              // Whoever puts themselves on has read it.
              seen_at: personId === user.id ? new Date() : null,
              ...(did
                ? {
                    outcome: did.outcome,
                    hours: did.outcome === 'worked' ? String(did.hours ?? fn.length) : null,
                    confirmed_by: user.id,
                    confirmed_at: new Date(),
                    // Kept as named today, as at completion (audit A65).
                    duty_name: duty.name,
                  }
                : {}),
            })
            .execute();
          change = 'added';
          notice =
            did?.outcome === 'worked'
              ? {
                  title: 'Your work on a banquet order is confirmed',
                  body: `${fn.label}, as ${duty.name}. It is in your record of banquet orders.`,
                  link: '/functions',
                }
              : did
                ? {
                    title: 'You are put on a banquet order',
                    body: `${fn.label}, as ${duty.name}. It is completed, and you are marked as not having come.`,
                    link,
                  }
                : {
                    title: 'You are put on a banquet order',
                    body: `${fn.label}, as ${duty.name}. ${fn.standing}`,
                    link,
                  };
        }
      }
      // A correction moves the function on: a completion from a page read before it is refused.
      if (completed)
        await trx
          .updateTable('functions')
          .set({ updated_at: new Date() })
          .where('id', '=', fn.id)
          .execute();
      if (personId !== user.id)
        await notify(trx, queue, user.tenantId, [personId], {
          type: 'function_assigned',
          ...notice,
        });
      // No names: an update outlives the people in it.
      await addUpdate(
        trx,
        fn.id,
        {
          kind: 'team',
          body: `${completed ? 'Corrected' : 'Team'}: ${
            change === 'added'
              ? '1 put on.'
              : change === 'removed'
                ? '1 taken off.'
                : '1 given another duty.'
          }`,
          audience: 'planners',
        },
        user.id,
      );
      await writeAudit(trx, {
        actorId: user.id,
        action: completed ? 'function.team_corrected' : 'function.team_changed',
        entityType: 'function',
        entityId: fn.id,
        // What a correction takes away from someone's record is kept here.
        ...(completed && had
          ? { before: { dutyId: had.duty_id, outcome: had.outcome, hours: had.hours } }
          : {}),
        after: {
          [change]: personId,
          ...(dutyId ? { dutyId } : {}),
          ...(did ? { outcome: did.outcome } : {}),
        },
        requestId,
      });
      return { ok: true as const };
    });
  };
  // Ids in one letter case: Postgres compares them so, and so must we (review).
  const MemberParams = z.object({ id: z.uuid().toLowerCase(), userId: z.uuid().toLowerCase() });
  router.guarded({
    method: 'PUT',
    url: '/api/functions/:id/team/:userId',
    permission: 'functions.manage',
    params: MemberParams,
    body: z.object({
      dutyId: z.uuid().toLowerCase(),
      /** Only for a completed function, and then needed: what the person did. */
      outcome: Outcome.shape.outcome.optional(),
      hours: Outcome.shape.hours,
    }),
    response: z.object({ ok: z.literal(true) }),
    handler: ({ user, params, body, req }) =>
      changeTeam(
        user,
        req.id,
        params.id,
        params.userId,
        body.dutyId,
        body.outcome
          ? { outcome: body.outcome, ...(body.hours === undefined ? {} : { hours: body.hours }) }
          : undefined,
      ),
  });
  router.guarded({
    method: 'DELETE',
    url: '/api/functions/:id/team/:userId',
    permission: 'functions.manage',
    params: MemberParams,
    response: z.object({ ok: z.literal(true) }),
    handler: ({ user, params, req }) => changeTeam(user, req.id, params.id, params.userId, null),
  });

  // --- A note in the function's updates, and who it is for: the planners only, the kitchen, or
  // the whole team (who are then told).
  router.guarded({
    method: 'POST',
    url: '/api/functions/:id/updates',
    permission: 'functions.manage',
    params: IdParams,
    body: z.object({
      body: z.string().trim().min(1).max(500),
      audience: z.enum(['planners', 'kitchen', 'team']).default('planners'),
      /** Made when the note is begun: sent again after a lost answer, it is added once (A77). */
      clientId: z.uuid().optional(),
    }),
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, body: { clientId, ...body } }) =>
      db.transaction().execute(async (trx) => {
        const fn = await deps.held(trx, user, params.id);
        // The function's row is held, so the same note sent twice at once is seen here.
        if (clientId) {
          const sent = await trx
            .selectFrom('function_updates')
            .select(['function_id', 'author_id', 'body', 'audience'])
            .where('id', '=', clientId)
            .executeTakeFirst();
          if (sent) {
            if (
              sent.function_id !== fn.id ||
              sent.author_id !== user.id ||
              sent.body !== body.body ||
              sent.audience !== body.audience
            )
              throw alreadySaved();
            return { ok: true as const };
          }
        }
        await addUpdate(trx, fn.id, { kind: 'note', ...body }, user.id, clientId);
        if (body.audience !== 'planners')
          await notify(
            trx,
            queue,
            user.tenantId,
            (await teamIds(trx, fn.id, body.audience === 'kitchen')).filter((x) => x !== user.id),
            {
              type: 'function_changed',
              title: 'A note on your banquet order',
              // The note itself is read on the function: it is free text.
              body: fn.label,
              link: `/functions/${fn.id}`,
            },
          );
        return { ok: true as const };
      }),
  });

  // --- "I have read it": a person on the team says so, and the planner sees it until the date,
  // time, venue or menu changes again. `changedAt` is the change the person was shown: a later
  // one is never marked read unseen (audit A68).
  router.guarded({
    method: 'POST',
    url: '/api/functions/:id/seen',
    permission: 'functions.read',
    params: IdParams,
    body: z.object({ changedAt: z.iso.datetime() }),
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, body }) => {
      await deps.requireOn();
      return db.transaction().execute(async (trx) => {
        // Shared with a save's lock: a change being saved now is either seen here or waited for.
        const fn = await trx
          .selectFrom('functions')
          .select('changed_at')
          .where('id', '=', params.id)
          .forShare()
          .executeTakeFirst();
        const done = await trx
          .updateTable('function_assignments')
          .set({ seen_at: new Date() })
          .where('function_id', '=', params.id)
          .where('user_id', '=', user.id)
          .returning('id')
          .executeTakeFirst();
        if (!fn || !done) throw new HttpError(404, 'not_found', 'There is no such banquet order.');
        if (new Date(fn.changed_at).toISOString() !== body.changedAt)
          throw new HttpError(
            409,
            'stale',
            'This banquet order has changed since you opened it. Read it again, then say so.',
          );
        return { ok: true as const };
      });
    },
  });
}
