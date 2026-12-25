// A store's register (Phase 21c; Kishan, 21 Dec 2026): the stock of each ingredient, what came
// in (a bill of many lines, with what was paid), wastage, counts, and corrections. Entries are
// only added: a mistake is undone by a correction, so the history always adds up. Every change of
// one store's stock is made one at a time (an advisory lock on the store), so each sees the stock
// as the one before left it and the weighted average stays exact.
import { sql, type Db } from '@praxis/db';
import {
  can,
  countChange,
  divRound,
  fromMilli,
  FUNCTION_STATUS,
  ITEM_STATUS,
  milli,
  showQuantity,
  toBase,
  valueOut,
  type RequestUser,
  type StockLevel,
} from '@praxis/shared';
import { z } from 'zod';
import { HttpError, type Router } from '../routes.ts';
import { setting } from '../settings.ts';
import { todayIn } from './sessions.ts';
import { managesStore } from './stores.ts';

const StoreParams = z.object({ id: z.uuid() });
const Quantity = z.number().min(0.001).max(999_999);
const Reason = z.string().trim().min(1).max(300);
/** The id a sheet makes when it opens: the same sheet sent again records nothing more (audit A6). */
const ClientId = z.uuid().optional();
/** The same sheet sent again with other values: what it first recorded stands (review). */
const savedOtherwise = () =>
  new HttpError(
    409,
    'already_saved',
    'This sheet was already saved, with other values. Close it, check the register, and record any difference as a new entry.',
  );
/** One line as a sheet sent it and as it was recorded, for comparing the two. */
const lineKey = (
  ingredientId: string,
  quantity: string | number,
  unitId: string | null,
  price?: string | number | null,
  // A number is rounded to thousandths as the entry was (milli), never refused for its decimals.
) => `${ingredientId}|${fromMilli(milli(quantity))}|${unitId ?? ''}|${price ?? ''}`;
/** What was recorded under a sheet's id, as keys, sorted. */
const recordedUnder = async (trx: Db, clientId: string) =>
  (
    await trx
      .selectFrom('stock_entries')
      .select([
        'id',
        'store_id',
        'kind',
        'ingredient_id',
        'function_id',
        'entered_unit_id',
        'price_paise',
        sql<string>`entered_quantity::text`.as('entered'),
      ])
      .where('client_id', '=', clientId)
      .execute()
  ).map((r) => ({
    ...r,
    key: lineKey(r.ingredient_id, r.entered ?? '0', r.entered_unit_id, r.price_paise),
  }));
const invalid = (path: string, message: string) =>
  new HttpError(400, 'invalid_request', message, [{ path, message }]);
const notFound = () => new HttpError(404, 'not_found', 'There is no such store.');
const DIMENSION_WORD: Record<string, string> = {
  mass: 'weight (g or kg)',
  volume: 'volume (ml or l)',
  count: 'pieces',
  bunch: 'the bunch',
  sprig: 'the sprig',
  pinch: 'the pinch',
};

/** The store, when the stores are on, it is in use, and this person may see it. */
async function readableStore(db: Db, id: string) {
  if (!(await setting(db, 'stores.enabled')))
    throw new HttpError(409, 'stores_off', 'Stores are turned off for your college.');
  const store = await db
    .selectFrom('stores')
    .select(['id', 'name', 'status'])
    .where('id', '=', id)
    .executeTakeFirst();
  if (!store) throw notFound();
  return store;
}

/** The same, for a change: the store is in use and this person keeps it. */
async function keptStore(db: Db, user: RequestUser, id: string) {
  const store = await readableStore(db, id);
  if (store.status !== ITEM_STATUS.active)
    throw new HttpError(409, 'store_archived', 'This store is archived. Bring it back first.');
  if (!(await managesStore(db, user, store.id)))
    throw new HttpError(403, 'forbidden', 'You do not keep this store.');
  return store;
}

/** An ingredient that can be stocked, and its unit kind (its default unit's dimension). */
async function stockable(db: Db, ingredientId: string, path: string) {
  const row = await db
    .selectFrom('ingredients as i')
    .innerJoin('units as u', 'u.id', 'i.default_unit_id')
    .select(['i.id', 'i.name', 'i.kind', 'i.status', 'u.dimension'])
    .where('i.id', '=', ingredientId)
    .executeTakeFirst();
  if (!row || row.kind !== 'ingredient')
    throw invalid(path, 'Choose an ingredient from your catalogue.');
  return row;
}

/** A typed quantity in the ingredient's base unit, refused in a unit of another kind. */
async function inBase(
  db: Db,
  item: { name: string; dimension: string },
  quantity: number,
  unitId: string,
  path: string,
): Promise<bigint> {
  const unit = await db
    .selectFrom('units')
    .select(['dimension', 'to_base_factor'])
    .where('id', '=', unitId)
    .executeTakeFirst();
  if (!unit) throw invalid(path, 'Choose a unit.');
  if (unit.dimension !== item.dimension)
    throw invalid(
      path,
      `${item.name} is kept by ${DIMENSION_WORD[item.dimension] ?? item.dimension}: use one of those units.`,
    );
  return toBase(milli(quantity), unit.to_base_factor);
}

/** The stock of one ingredient in one store, read under the store's lock. */
async function levelOf(trx: Db, storeId: string, ingredientId: string): Promise<StockLevel> {
  const [sums, last] = await Promise.all([
    trx
      .selectFrom('stock_entries')
      .select([
        sql<string>`coalesce(sum(quantity), 0)::text`.as('quantity'),
        sql<string>`coalesce(sum(value_paise), 0)::text`.as('value'),
      ])
      .where('store_id', '=', storeId)
      .where('ingredient_id', '=', ingredientId)
      .executeTakeFirstOrThrow(),
    // The newest delivery not undone: its cost is the average when the store is empty.
    trx
      .selectFrom('stock_entries as e')
      .select([sql<string>`e.quantity::text`.as('quantity'), 'e.price_paise'])
      .where('e.store_id', '=', storeId)
      .where('e.ingredient_id', '=', ingredientId)
      .where('e.kind', '=', 'received')
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('stock_entries as c')
              .select('c.id')
              .whereRef('c.corrects_id', '=', 'e.id'),
          ),
        ),
      )
      .orderBy('e.created_at', 'desc')
      .orderBy('e.id', 'desc')
      .limit(1)
      .executeTakeFirst(),
  ]);
  return {
    quantity: milli(sums.quantity),
    valuePaise: BigInt(sums.value),
    ...(last && last.price_paise !== null
      ? { lastReceipt: { quantity: milli(last.quantity), pricePaise: BigInt(last.price_paise) } }
      : {}),
  };
}

/**
 * Takes the store's lock, then checks again, under it, that the store is in use and this person
 * still keeps it: an archive or a change of keepers at the same moment wins (review, 21 Dec 2026).
 */
async function lockStore(trx: Db, user: RequestUser, storeId: string): Promise<void> {
  await sql`select pg_advisory_xact_lock(hashtext(${`stock:${storeId}`}))`.execute(trx);
  const store = await trx
    .selectFrom('stores')
    .select('status')
    .where('id', '=', storeId)
    .forShare()
    .executeTakeFirst();
  if (store?.status !== ITEM_STATUS.active)
    throw new HttpError(409, 'store_archived', 'This store is archived. Bring it back first.');
  if (!(await managesStore(trx, user, storeId)))
    throw new HttpError(403, 'forbidden', 'You do not keep this store.');
}

/**
 * Under the store's lock, the ingredient's unit kind is read again and held: a change of it to
 * another kind at the same moment either waits for this entry, or this entry sees it and stops
 * (review, 21 Dec 2026).
 */
async function sameKind(trx: Db, ingredientId: string, dimension: string, path: string) {
  const now = await trx
    .selectFrom('ingredients as i')
    .innerJoin('units as u', 'u.id', 'i.default_unit_id')
    .select(['i.name', 'i.kind', 'u.dimension'])
    .where('i.id', '=', ingredientId)
    // Key share: it clashes only with the catalogue's change of unit kind (for update), never with
    // an import's ordinary updates, so it neither waits on an import nor deadlocks with one (review).
    .forKeyShare('i')
    .executeTakeFirst();
  if (!now || now.kind !== 'ingredient' || now.dimension !== dimension)
    throw invalid(
      path,
      `${now?.name ?? 'This ingredient'} has just changed in the catalogue. Check it and try again.`,
    );
}

const StockRow = z.object({
  ingredientId: z.string(),
  name: z.string(),
  category: z.string().nullable(),
  /** mass, volume or count: the base unit is g, ml or a piece. */
  dimension: z.string(),
  archived: z.boolean(),
  /** In the base unit, to 3 decimals, as text: exact. */
  quantity: z.string(),
  valuePaise: z.number(),
  /** Anything recorded for it in this store yet. */
  recorded: z.boolean(),
  /** The least to keep (Phase 21e), in the base unit; null when none is set. */
  minQuantity: z.string().nullable(),
  /** Below its minimum. */
  low: z.boolean(),
});

const EntryView = z.object({
  id: z.string(),
  kind: z.string(),
  quantity: z.string(),
  valuePaise: z.number(),
  enteredQuantity: z.string().nullable(),
  enteredUnit: z.string().nullable(),
  pricePaise: z.number().nullable(),
  bill: z
    .object({
      receivedOn: z.string(),
      supplier: z.string().nullable(),
      billNo: z.string().nullable(),
    })
    .nullable(),
  reason: z.string().nullable(),
  /** Who recorded it; null for what a practical used (Phase 21d), which names no person. */
  by: z.string().nullable(),
  /** For what a practical used: its day, the dish and the team (a number, never who). */
  practical: z.object({ on: z.string(), dish: z.string(), team: z.number() }).nullable(),
  /** For what was given out for a function or came back from one: its kind and day, never the customer. */
  function: z.object({ nature: z.string(), on: z.string().nullable() }).nullable(),
  at: z.string(),
  correctsId: z.string().nullable(),
  /** Undone by a later correction. */
  corrected: z.boolean(),
});

export function registerStock(router: Router, db: Db): void {
  // The stock of every ingredient in a store: the catalogue's ingredients in use, and any other
  // with something recorded here. Compact rows; one opens its history.
  router.guarded({
    method: 'GET',
    url: '/api/stores/:id/stock',
    permission: 'stores.read',
    params: StoreParams,
    response: z.object({
      storeId: z.string(),
      name: z.string(),
      mine: z.boolean(),
      items: z.array(StockRow),
    }),
    handler: async ({ user, params }) => {
      const store = await readableStore(db, params.id);
      // An archived store is the principal's to look back at.
      if (store.status !== ITEM_STATUS.active && !can(user, 'settings.manage')) throw notFound();
      const rows = await db
        .selectFrom('ingredients as i')
        .innerJoin('units as u', 'u.id', 'i.default_unit_id')
        .leftJoin(
          (eb) =>
            eb
              .selectFrom('stock_entries')
              .select([
                'ingredient_id',
                sql<string>`sum(quantity)::text`.as('quantity'),
                sql<string>`sum(value_paise)::text`.as('value'),
              ])
              .where('store_id', '=', store.id)
              .groupBy('ingredient_id')
              .as('s'),
          (join) => join.onRef('s.ingredient_id', '=', 'i.id'),
        )
        .leftJoin('store_items as m', (join) =>
          join.onRef('m.ingredient_id', '=', 'i.id').on('m.store_id', '=', store.id),
        )
        .select([
          sql<string | null>`m.min_quantity::text`.as('min'),
          'i.id',
          'i.name',
          'i.category',
          'i.status',
          'u.dimension',
          's.quantity',
          's.value',
        ])
        .where('i.kind', '=', 'ingredient')
        .where((eb) =>
          eb.or([eb('i.status', '=', ITEM_STATUS.active), eb('s.ingredient_id', 'is not', null)]),
        )
        .orderBy('i.name')
        .execute();
      return {
        storeId: store.id,
        name: store.name,
        mine: await managesStore(db, user, store.id),
        items: rows.map((r) => ({
          ingredientId: r.id,
          name: r.name,
          category: r.category,
          dimension: r.dimension,
          archived: r.status !== ITEM_STATUS.active,
          quantity: fromMilli(milli(r.quantity ?? '0')),
          valuePaise: Number(r.value ?? 0),
          recorded: r.quantity !== null,
          minQuantity: r.min === null ? null : fromMilli(milli(r.min)),
          low: r.min !== null && milli(r.quantity ?? '0') < milli(r.min),
        })),
      };
    },
  });

  // One ingredient's register in a store, newest first.
  router.guarded({
    method: 'GET',
    url: '/api/stores/:id/stock/:ingredientId',
    permission: 'stores.read',
    params: z.object({ id: z.uuid(), ingredientId: z.uuid() }),
    query: z.object({ limit: z.coerce.number().int().min(1).max(500).default(100) }),
    response: z.array(EntryView),
    handler: async ({ user, params, query }) => {
      const store = await readableStore(db, params.id);
      if (store.status !== ITEM_STATUS.active && !can(user, 'settings.manage')) throw notFound();
      const rows = await db
        .selectFrom('stock_entries as e')
        .leftJoin('users as u', 'u.id', 'e.created_by')
        .leftJoin('activity_sessions as p', 'p.id', 'e.session_id')
        .leftJoin('dishes as d', 'd.id', 'e.dish_id')
        .leftJoin('functions as f', 'f.id', 'e.function_id')
        .leftJoin('units as n', 'n.id', 'e.entered_unit_id')
        .leftJoin('stock_bills as b', 'b.id', 'e.bill_id')
        .select((eb) => [
          'e.id',
          'e.kind',
          sql<string>`e.quantity::text`.as('quantity'),
          sql<string>`e.value_paise::text`.as('value'),
          sql<string | null>`e.entered_quantity::text`.as('entered'),
          'n.code as unit',
          'e.price_paise',
          'b.received_on',
          'b.supplier',
          'b.bill_no',
          'e.reason',
          'u.name as by',
          'p.scheduled_on',
          'd.name as dish',
          'e.team_no',
          'f.nature',
          sql<string | null>`f.held_on::text`.as('held_on'),
          'e.created_at',
          'e.corrects_id',
          eb
            .exists(
              eb
                .selectFrom('stock_entries as c')
                .select('c.id')
                .whereRef('c.corrects_id', '=', 'e.id'),
            )
            .as('corrected'),
        ])
        .where('e.store_id', '=', store.id)
        .where('e.ingredient_id', '=', params.ingredientId)
        .orderBy('e.created_at', 'desc')
        .orderBy('e.id', 'desc')
        .limit(query.limit)
        .execute();
      return rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        quantity: fromMilli(milli(r.quantity)),
        valuePaise: Number(r.value),
        enteredQuantity: r.entered === null ? null : fromMilli(milli(r.entered)),
        enteredUnit: r.unit,
        pricePaise: r.price_paise === null ? null : Number(r.price_paise),
        bill:
          r.received_on === null
            ? null
            : { receivedOn: r.received_on, supplier: r.supplier, billNo: r.bill_no },
        reason: r.reason,
        by: r.by,
        practical:
          r.scheduled_on === null || r.dish === null || r.team_no === null
            ? null
            : { on: r.scheduled_on, dish: r.dish, team: r.team_no },
        function: r.nature === null ? null : { nature: r.nature, on: r.held_on },
        at: r.created_at.toISOString(),
        correctsId: r.corrects_id,
        corrected: Boolean(r.corrected),
      }));
    },
  });

  // A delivery: one bill, many lines, each with what was paid for it.
  router.guarded({
    method: 'POST',
    url: '/api/stores/:id/receipts',
    permission: 'stores.manage',
    params: StoreParams,
    body: z.object({
      receivedOn: z.iso.date(),
      supplier: z.string().trim().min(1).max(120).optional(),
      billNo: z.string().trim().min(1).max(60).optional(),
      clientId: ClientId,
      lines: z
        .array(
          z.object({
            ingredientId: z.uuid(),
            quantity: Quantity,
            unitId: z.uuid(),
            /** What was paid for this line, in paise. */
            pricePaise: z.number().int().min(0).max(1_000_000_000),
          }),
        )
        .min(1)
        .max(100),
    }),
    response: z.object({ billId: z.string() }),
    handler: async ({ user, params, body }) => {
      const store = await keptStore(db, user, params.id);
      // A delivery is today or in the last 60 days, by the college's own day.
      const zone = (await db.selectFrom('tenants').select('timezone').executeTakeFirstOrThrow())
        .timezone;
      const today = todayIn(zone);
      const earliest = todayIn(zone, new Date(Date.now() - 60 * 86_400_000));
      if (body.receivedOn > today)
        throw invalid('receivedOn', 'A delivery cannot be in the future.');
      if (body.receivedOn < earliest)
        throw invalid('receivedOn', 'Record a delivery within 60 days of its date.');
      const lines: ((typeof body.lines)[number] & { base: bigint; dimension: string })[] = [];
      for (const [i, line] of body.lines.entries()) {
        const item = await stockable(db, line.ingredientId, `lines.${i}.ingredientId`);
        if (item.status !== ITEM_STATUS.active)
          throw invalid(`lines.${i}.ingredientId`, `${item.name} is archived in the catalogue.`);
        const base = await inBase(db, item, line.quantity, line.unitId, `lines.${i}.unitId`);
        if (base <= 0n) throw invalid(`lines.${i}.quantity`, 'Too small to record.');
        lines.push({ ...line, base, dimension: item.dimension });
      }
      return db.transaction().execute(async (trx) => {
        await lockStore(trx, user, store.id);
        if (body.clientId) {
          const sent = await trx
            .selectFrom('stock_bills')
            .select([
              'id',
              'store_id',
              sql<string>`received_on::text`.as('on'),
              'supplier',
              'bill_no',
            ])
            .where('client_id', '=', body.clientId)
            .executeTakeFirst();
          if (sent) {
            // A bill may list an item twice: its lines are read by the bill, not the sheet's id.
            const before = (
              await trx
                .selectFrom('stock_entries')
                .select([
                  'ingredient_id',
                  'entered_unit_id',
                  'price_paise',
                  sql<string>`entered_quantity::text`.as('entered'),
                ])
                .where('bill_id', '=', sent.id)
                .where('kind', '=', 'received')
                .execute()
            )
              .map((r) =>
                lineKey(r.ingredient_id, r.entered ?? '0', r.entered_unit_id, r.price_paise),
              )
              .toSorted();
            const now = body.lines
              .map((l) => lineKey(l.ingredientId, l.quantity, l.unitId, l.pricePaise))
              .toSorted();
            if (
              sent.store_id !== store.id ||
              sent.on !== body.receivedOn ||
              (sent.supplier ?? '') !== (body.supplier ?? '') ||
              (sent.bill_no ?? '') !== (body.billNo ?? '') ||
              before.join() !== now.join()
            )
              throw savedOtherwise();
            return { billId: sent.id };
          }
        }
        // In one order, so two deliveries of the same items never wait on each other in a circle.
        for (const [i, line] of [...lines.entries()].toSorted(([, x], [, y]) =>
          x.ingredientId.localeCompare(y.ingredientId),
        ))
          await sameKind(trx, line.ingredientId, line.dimension, `lines.${i}.ingredientId`);
        const bill = await trx
          .insertInto('stock_bills')
          .values({
            store_id: store.id,
            received_on: body.receivedOn,
            supplier: body.supplier ?? null,
            bill_no: body.billNo ?? null,
            client_id: body.clientId ?? null,
            created_by: user.id,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        // Stock at or below nothing has no average left to keep: what comes in sets it, at its own
        // price, so the value never stays below nothing or wrong (audit A5).
        const values = new Map<number, bigint>();
        // A bill may list an item twice: each line sees the stock as the line before left it.
        const running = new Map<string, { quantity: bigint; valuePaise: bigint }>();
        for (const [i, line] of lines.entries()) {
          const level =
            running.get(line.ingredientId) ?? (await levelOf(trx, store.id, line.ingredientId));
          const after = level.quantity + line.base;
          const value =
            level.quantity > 0n
              ? BigInt(line.pricePaise)
              : (after > 0n ? divRound(BigInt(line.pricePaise) * after, line.base) : 0n) -
                level.valuePaise;
          values.set(i, value);
          running.set(line.ingredientId, { quantity: after, valuePaise: level.valuePaise + value });
        }
        await trx
          .insertInto('stock_entries')
          .values(
            lines.map((line, i) => ({
              store_id: store.id,
              ingredient_id: line.ingredientId,
              kind: 'received',
              quantity: fromMilli(line.base),
              value_paise: String(values.get(i) ?? BigInt(line.pricePaise)),
              entered_quantity: fromMilli(milli(line.quantity)),
              entered_unit_id: line.unitId,
              price_paise: String(line.pricePaise),
              bill_id: bill.id,
              created_by: user.id,
            })),
          )
          .execute();
        return { billId: bill.id };
      });
    },
  });

  // Wastage (spoiled, spilt, expired) and a count of what is on the shelf.
  router.guarded({
    method: 'POST',
    url: '/api/stores/:id/adjustments',
    permission: 'stores.manage',
    params: StoreParams,
    body: z.discriminatedUnion('kind', [
      z.object({
        kind: z.literal('wastage'),
        ingredientId: z.uuid(),
        quantity: Quantity,
        unitId: z.uuid(),
        reason: Reason,
        clientId: ClientId,
      }),
      z.object({
        kind: z.literal('count'),
        clientId: ClientId,
        ingredientId: z.uuid(),
        /** What is on the shelf now; 0 for none. */
        quantity: z.number().min(0).max(999_999),
        unitId: z.uuid(),
        reason: Reason.optional(),
        /** What all of it is worth, in paise: the keeper's word. Asked when the store cannot value
         * stock it finds (nothing ever delivered), and may set the worth again (audit A5). */
        worthPaise: z.number().int().min(0).max(1_000_000_000).optional(),
      }),
    ]),
    response: z.object({ entryId: z.string(), quantity: z.string(), valuePaise: z.number() }),
    handler: async ({ user, params, body }) => {
      const store = await keptStore(db, user, params.id);
      const item = await stockable(db, body.ingredientId, 'ingredientId');
      const typed = await inBase(db, item, body.quantity, body.unitId, 'unitId');
      return db.transaction().execute(async (trx) => {
        await lockStore(trx, user, store.id);
        await sameKind(trx, item.id, item.dimension, 'ingredientId');
        const level = await levelOf(trx, store.id, item.id);
        if (body.clientId) {
          const [sent] = await recordedUnder(trx, body.clientId);
          if (sent) {
            if (
              sent.store_id !== store.id ||
              sent.kind !== body.kind ||
              sent.key !== lineKey(item.id, body.quantity, body.unitId, null)
            )
              throw savedOtherwise();
            return {
              entryId: sent.id,
              quantity: fromMilli(level.quantity),
              valuePaise: Number(level.valuePaise),
            };
          }
        }
        if (body.kind === 'wastage' && typed === 0n)
          throw invalid('quantity', 'Too small to record.');
        const counted = body.kind === 'count' ? countChange(level, typed) : null;
        if (
          body.kind === 'count' &&
          body.worthPaise !== undefined &&
          typed === 0n &&
          body.worthPaise > 0
        )
          throw invalid(
            'worthPaise',
            'Nothing on the shelf is worth nothing: leave the worth empty.',
          );
        // Stock found with nothing to value it by would come in at ₹0 and halve every later
        // average (audit A5): its worth is asked.
        if (
          body.kind === 'count' &&
          body.worthPaise === undefined &&
          counted !== null &&
          counted.quantity > 0n &&
          level.quantity <= 0n &&
          !level.lastReceipt
        )
          throw invalid(
            'worthPaise',
            'Nothing of it was ever received here, so the store cannot tell what it is worth. Say what all of it is worth.',
          );
        const change =
          body.kind === 'wastage'
            ? { quantity: -typed, valuePaise: -valueOut(level, typed) }
            : body.worthPaise !== undefined
              ? {
                  quantity: typed - level.quantity,
                  valuePaise: BigInt(body.worthPaise) - level.valuePaise,
                }
              : (counted ?? { quantity: 0n, valuePaise: 0n });
        const entry = await trx
          .insertInto('stock_entries')
          .values({
            store_id: store.id,
            ingredient_id: item.id,
            kind: body.kind,
            quantity: fromMilli(change.quantity),
            value_paise: String(change.valuePaise),
            entered_quantity: fromMilli(milli(body.quantity)),
            entered_unit_id: body.unitId,
            reason: body.reason ?? null,
            client_id: body.clientId ?? null,
            created_by: user.id,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        return {
          entryId: entry.id,
          quantity: fromMilli(level.quantity + change.quantity),
          valuePaise: Number(level.valuePaise + change.valuePaise),
        };
      });
    },
  });

  // What a store gives out for a function, and what comes back from it (Phase 24): many lines at
  // once, as a delivery. Going out, each is valued at the store's weighted average; coming back,
  // at what this function's issues of it cost, and never more than is still out. A mistake is
  // undone like any entry, by a correction.
  router.guarded({
    method: 'POST',
    url: '/api/stores/:id/issues',
    permission: 'stores.manage',
    params: StoreParams,
    body: z.object({
      functionId: z.uuid(),
      kind: z.enum(['issued', 'returned']),
      clientId: ClientId,
      lines: z
        .array(z.object({ ingredientId: z.uuid(), quantity: Quantity, unitId: z.uuid() }))
        .min(1)
        .max(100),
    }),
    response: z.object({ entries: z.number() }),
    handler: async ({ user, params, body }) => {
      const store = await keptStore(db, user, params.id);
      if (!(await setting(db, 'functions.enabled')))
        throw new HttpError(404, 'not_found', 'There is no such function.');
      if (new Set(body.lines.map((l) => l.ingredientId)).size !== body.lines.length)
        throw invalid('lines', 'Each ingredient goes on one line.');
      const lines: ((typeof body.lines)[number] & {
        base: bigint;
        name: string;
        dimension: string;
      })[] = [];
      for (const [i, line] of body.lines.entries()) {
        const item = await stockable(db, line.ingredientId, `lines.${i}.ingredientId`);
        const base = await inBase(db, item, line.quantity, line.unitId, `lines.${i}.unitId`);
        if (base <= 0n) throw invalid(`lines.${i}.quantity`, 'Too small to record.');
        lines.push({ ...line, base, name: item.name, dimension: item.dimension });
      }
      return db.transaction().execute(async (trx) => {
        await lockStore(trx, user, store.id);
        if (body.clientId) {
          const sent = await recordedUnder(trx, body.clientId);
          if (sent.length > 0) {
            const before = sent.map((r) => r.key).toSorted();
            const now = lines
              .map((l) => lineKey(l.ingredientId, l.quantity, l.unitId, null))
              .toSorted();
            if (
              sent.some(
                (r) =>
                  r.store_id !== store.id ||
                  r.kind !== body.kind ||
                  r.function_id !== body.functionId,
              ) ||
              before.join() !== now.join()
            )
              throw savedOtherwise();
            return { entries: lines.length };
          }
        }
        // Held, so a withdrawal or a cancellation at the same moment waits or is seen.
        const fn = await trx
          .selectFrom('functions')
          .select(['id', 'status', 'permitted'])
          .where('id', '=', body.functionId)
          .forShare()
          .executeTakeFirst();
        if (!fn) throw new HttpError(404, 'not_found', 'There is no such function.');
        const S = FUNCTION_STATUS;
        // Given out only while the principal's permission stands, or after it was held (entered
        // late); what comes back is taken whatever became of the function.
        if (
          body.kind === 'issued' &&
          !(
            fn.status === S.permitted ||
            fn.status === S.completed ||
            (fn.status === S.awaiting && fn.permitted !== null)
          )
        )
          throw new HttpError(
            409,
            'conflict',
            'This function is not permitted: nothing is given out for it.',
          );
        for (const [i, line] of [...lines.entries()].toSorted(([, x], [, y]) =>
          x.ingredientId.localeCompare(y.ingredientId),
        ))
          await sameKind(trx, line.ingredientId, line.dimension, `lines.${i}.ingredientId`);
        for (const [i, line] of lines.entries()) {
          let change: { quantity: bigint; valuePaise: bigint };
          if (body.kind === 'issued') {
            const level = await levelOf(trx, store.id, line.ingredientId);
            change = { quantity: -line.base, valuePaise: -valueOut(level, line.base) };
          } else {
            const out = await trx
              .selectFrom('stock_entries as e')
              .select([
                sql<string>`coalesce(-sum(e.quantity), 0)::text`.as('quantity'),
                sql<string>`coalesce(-sum(e.value_paise), 0)::text`.as('value'),
              ])
              .where('e.store_id', '=', store.id)
              .where('e.function_id', '=', fn.id)
              .where('e.ingredient_id', '=', line.ingredientId)
              .where((eb) =>
                eb.not(
                  eb.exists(
                    eb
                      .selectFrom('stock_entries as c')
                      .select('c.id')
                      .whereRef('c.corrects_id', '=', 'e.id'),
                  ),
                ),
              )
              .executeTakeFirstOrThrow();
            const still = milli(out.quantity);
            if (line.base > still)
              throw invalid(
                `lines.${i}.quantity`,
                still > 0n
                  ? `Only ${showQuantity(still, line.dimension)} of ${line.name} is out for this function from this store.`
                  : `No ${line.name} is out for this function from this store.`,
              );
            // All of it back takes back all it cost, so no paisa is left on the function.
            change = {
              quantity: line.base,
              valuePaise: valueOut({ quantity: still, valuePaise: BigInt(out.value) }, line.base),
            };
          }
          await trx
            .insertInto('stock_entries')
            .values({
              store_id: store.id,
              ingredient_id: line.ingredientId,
              kind: body.kind,
              quantity: fromMilli(change.quantity),
              value_paise: String(change.valuePaise),
              entered_quantity: fromMilli(milli(line.quantity)),
              entered_unit_id: line.unitId,
              function_id: fn.id,
              client_id: body.clientId ?? null,
              created_by: user.id,
            })
            .execute();
        }
        return { entries: lines.length };
      });
    },
  });

  // Undo a mistaken entry: a correction with the opposite change, once, with the reason.
  router.guarded({
    method: 'POST',
    url: '/api/stores/:id/entries/:entryId/correct',
    permission: 'stores.manage',
    params: z.object({ id: z.uuid(), entryId: z.uuid() }),
    body: z.object({ reason: Reason }),
    response: z.object({ entryId: z.string() }),
    handler: async ({ user, params, body }) => {
      const store = await keptStore(db, user, params.id);
      return db.transaction().execute(async (trx) => {
        await lockStore(trx, user, store.id);
        const entry = await trx
          .selectFrom('stock_entries as e')
          .select((eb) => [
            'e.id',
            'e.kind',
            'e.ingredient_id',
            'e.session_id',
            sql<string>`e.quantity::text`.as('quantity'),
            sql<string>`e.value_paise::text`.as('value'),
            eb
              .exists(
                eb
                  .selectFrom('stock_entries as c')
                  .select('c.id')
                  .whereRef('c.corrects_id', '=', 'e.id'),
              )
              .as('corrected'),
          ])
          .where('e.id', '=', params.entryId)
          .where('e.store_id', '=', store.id)
          .executeTakeFirst();
        if (!entry) throw new HttpError(404, 'not_found', 'There is no such entry.');
        // What a practical used, and a count's share of it (audit A7), follow its sheets.
        if (entry.kind === 'used' || entry.session_id !== null)
          throw invalid(
            'entryId',
            'What a practical used follows its sheets. Count the stock to put it right instead.',
          );
        if (entry.kind === 'correction')
          throw invalid(
            'entryId',
            'A correction cannot be undone. Record the right amount instead.',
          );
        if (entry.corrected)
          throw new HttpError(409, 'already_corrected', 'This entry is already undone.');
        // Undone exactly while nothing has left the store since: after that, what went out was
        // valued with this entry in the average, and taking it back alone would leave the value
        // wrong (review, 21 Dec 2026). A count puts the stock right instead.
        const since = await trx
          .selectFrom('stock_entries')
          .select('id')
          .where('store_id', '=', store.id)
          .where('ingredient_id', '=', entry.ingredient_id)
          .where('kind', '!=', 'received')
          .where('id', '>', entry.id)
          .executeTakeFirst();
        if (since)
          throw new HttpError(
            409,
            'moved_since',
            'Stock of it has gone out or been counted since this entry. Count the stock to put it right instead.',
          );
        const made = await trx
          .insertInto('stock_entries')
          .values({
            store_id: store.id,
            ingredient_id: entry.ingredient_id,
            kind: 'correction',
            quantity: fromMilli(-milli(entry.quantity)),
            value_paise: String(-BigInt(entry.value)),
            corrects_id: entry.id,
            reason: body.reason,
            created_by: user.id,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        return { entryId: made.id };
      });
    },
  });

  // The least to keep of an ingredient in a store (Phase 21e); null takes it away.
  router.guarded({
    method: 'PUT',
    url: '/api/stores/:id/stock/:ingredientId/minimum',
    permission: 'stores.manage',
    params: z.object({ id: z.uuid(), ingredientId: z.uuid() }),
    body: z.object({ quantity: Quantity.nullable(), unitId: z.uuid().nullable() }),
    response: z.object({ minQuantity: z.string().nullable() }),
    handler: async ({ user, params, body }) => {
      const store = await keptStore(db, user, params.id);
      const item = await stockable(db, params.ingredientId, 'ingredientId');
      const base =
        body.quantity === null
          ? null
          : await inBase(db, item, body.quantity, body.unitId ?? '', 'unitId');
      if (base !== null && base <= 0n) throw invalid('quantity', 'Too small to keep.');
      await db.transaction().execute(async (trx) => {
        await lockStore(trx, user, store.id);
        if (base === null)
          await trx
            .deleteFrom('store_items')
            .where('store_id', '=', store.id)
            .where('ingredient_id', '=', item.id)
            .execute();
        else
          await trx
            .insertInto('store_items')
            .values({
              store_id: store.id,
              ingredient_id: item.id,
              min_quantity: fromMilli(base),
              set_by: user.id,
            })
            .onConflict((oc) =>
              oc.columns(['tenant_id', 'store_id', 'ingredient_id']).doUpdateSet({
                min_quantity: fromMilli(base),
                set_by: user.id,
              }),
            )
            .execute();
      });
      return { minQuantity: base === null ? null : fromMilli(base) };
    },
  });
}
