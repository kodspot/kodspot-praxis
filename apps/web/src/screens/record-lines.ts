// The ingredient table on the phone and the server's answer to a save (ADR-0004 rule 5). Kept apart
// from the editor so the merge has its own tests.
import { uuidv7 } from '@praxis/shared';

/** A line's own rate (Phase 15b): a price for a pack, and where the student found it. */
export interface LineRate {
  pricePaise: number;
  quantity: number;
  unitId: string;
  source: string;
}

export interface ServerLine {
  id: string;
  ingredientId: string | null;
  ingredientName: string;
  request: { id: string; status: string } | null;
  quantity: number | null;
  baseQuantity: number | null;
  /** The unit the recipe quantity is in. */
  baseUnitId: string | null;
  unitId: string | null;
  miseEnPlace: string | null;
  isManual: boolean;
  version: number;
  rate: LineRate | null;
  /** To taste, or needs no price of its own. */
  unpriced: boolean;
  /** As the server last worked it out. */
  amountPaise: number | null;
}
export interface Line extends Omit<ServerLine, 'version'> {
  key: number;
  /** The server's version this copy started from, and whether it changed since (rule 5). */
  version?: number;
  edited?: boolean;
  /** The name and item as last saved: sent while the field is being retyped. */
  savedName?: string;
  savedIngredientId?: string | null;
  /** Ask the catalogue for this free-text name: set when the student leaves the field. */
  requestIt?: boolean;
  /** The student took the suggested quantity back: the line follows the pax again (sent once). */
  followPax?: boolean;
  /** Moved here and not answered by the server yet: its row is not "Saved". */
  touched?: boolean;
}

export const fromServer = (l: ServerLine, key: number): Line => ({
  ...l,
  // A record kept on the phone by an app from before costing has none of these.
  rate: l.rate ?? null,
  unpriced: l.unpriced ?? false,
  amountPaise: l.amountPaise ?? null,
  key,
  savedName: l.ingredientName,
  savedIngredientId: l.ingredientId,
  edited: false,
});

export function sameRate(a: LineRate | null, b: LineRate | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.pricePaise === b.pricePaise &&
    a.quantity === b.quantity &&
    a.unitId === b.unitId &&
    a.source === b.source
  );
}

/** Whether a save left a line as it was on the screen. */
export function sameLine(a: Line, b: Line): boolean {
  return (
    a.id === b.id &&
    a.savedName === b.savedName &&
    a.savedIngredientId === b.savedIngredientId &&
    a.baseQuantity === b.baseQuantity &&
    a.quantity === b.quantity &&
    a.unitId === b.unitId &&
    a.miseEnPlace === b.miseEnPlace &&
    a.isManual === b.isManual &&
    sameRate(a.rate, b.rate) &&
    a.unpriced === b.unpriced &&
    a.amountPaise === b.amountPaise &&
    a.ingredientId === b.ingredientId &&
    a.ingredientName === b.ingredientName &&
    a.request?.id === b.request?.id &&
    a.request?.status === b.request?.status &&
    a.requestIt === b.requestIt &&
    (a.followPax ?? false) === (b.followPax ?? false) &&
    (a.touched ?? false) === (b.touched ?? false) &&
    a.baseUnitId === b.baseUnitId &&
    a.version === b.version &&
    a.edited === b.edited
  );
}

/**
 * The lines on the screen after the server answered a save of `sent`, matched by id. A line sent
 * and missing from the answer was removed on another device, so it goes. A line not changed here
 * since it was sent becomes the server's line, which may hold another device's edit; one changed
 * meanwhile keeps its changes for the next save. A name left alone learns whether it matched the
 * catalogue. Lines added elsewhere are not here: the caller appends them.
 */
export function mergeAnswer(all: Line[], sent: Line[], answer: ServerLine[]): Line[] {
  const byId = new Map(answer.map((s) => [s.id, s]));
  const sentById = new Map(sent.map((l) => [l.id, l]));
  return all.flatMap((l) => {
    const server = byId.get(l.id);
    const was = sentById.get(l.id);
    if (!server) return was ? [] : [l];
    if (!was) return [l];
    const mine = l !== was;
    const nameKept = was.ingredientName.trim() !== '' && l.ingredientName === was.ingredientName;
    const next: Line = {
      ...l,
      savedName: server.ingredientName,
      savedIngredientId: server.ingredientId,
      baseQuantity: server.baseQuantity,
      baseUnitId: server.baseUnitId,
      // Moved or rescaled here but not edited: the version it was sent with stays, so the next
      // save takes only its order and another phone's edit carried by this answer is not
      // overwritten by this phone's older copy (ADR-0004 rule 5).
      version: mine && l.edited === false ? was.version : server.version,
      // The server decides once it has the line: "Use suggested" may have made it follow the pax.
      isManual: mine ? l.isManual : server.isManual,
      followPax: mine ? l.followPax : false,
      touched: mine ? l.touched : false,
      edited: mine ? l.edited : false,
      amountPaise: server.amountPaise,
      ...(mine
        ? {}
        : {
            quantity: server.quantity,
            unitId: server.unitId,
            miseEnPlace: server.miseEnPlace,
            rate: server.rate,
            unpriced: server.unpriced,
          }),
      ...(nameKept
        ? {
            ingredientId: server.ingredientId,
            ingredientName: server.ingredientName,
            request: server.request,
            // Answered only if this save asked; one asked for meanwhile still goes.
            requestIt: was.requestIt ? false : l.requestIt,
          }
        : {}),
    };
    // The same object when nothing changed, so a save does not redraw every row.
    return [sameLine(l, next) ? l : next];
  });
}

/**
 * What the server would refuse a submit for (J5.5): the method, an ingredient (not for an activity,
 * ADR-0028) and every ingredient's quantity. Checked before a submit waits offline, so the student
 * hears it now and not after the phone has said it is queued (audit A20).
 */
export function missingForSubmit(
  kind: string | undefined,
  method: string,
  lines: Line[],
): ('method' | 'lines' | 'quantity')[] {
  const named = lines.filter((l) => l.ingredientName.trim() || l.savedName);
  return [
    ...(method.trim() === '' ? (['method'] as const) : []),
    ...(named.length === 0 && kind !== 'activity' ? (['lines'] as const) : []),
    ...(named.some((l) => l.quantity === null) ? (['quantity'] as const) : []),
  ];
}

export type SaveState = 'saved' | 'saving' | 'waiting' | 'offline' | 'failed';
export type RowStatus = SaveState | 'problem';

/** A row's own state: saved once the server has answered for it, else the sheet's save state. */
export function rowStatus(
  line: Pick<Line, 'edited' | 'touched'> & Partial<Pick<Line, 'isManual' | 'baseQuantity'>>,
  sheet: SaveState,
  problem: boolean,
  /** A pax change waits for the server: the lines that follow the pax wait with it. */
  paxWaiting = false,
): RowStatus {
  if (problem) return 'problem';
  const follows =
    paxWaiting &&
    line.isManual === false &&
    line.baseQuantity !== null &&
    line.baseQuantity !== undefined;
  if (line.edited === false && line.touched !== true && !follows) return 'saved';
  return sheet === 'saved' ? 'waiting' : sheet;
}

/** A rate kept on the device, if it is one. */
export function rateFrom(raw: unknown): LineRate | null {
  if (!raw || typeof raw !== 'object') return null;
  const get = (name: string): unknown => Reflect.get(raw, name);
  const [pricePaise, quantity, unitId, source] = [
    get('pricePaise'),
    get('quantity'),
    get('unitId'),
    get('source'),
  ];
  return typeof pricePaise === 'number' &&
    typeof quantity === 'number' &&
    typeof unitId === 'string' &&
    typeof source === 'string'
    ? { pricePaise, quantity, unitId, source }
    : null;
}

/** The ingredient table waiting on the device, matched to the server's lines by id. */
export function linesFrom(sent: unknown[], server: ServerLine[]): Line[] {
  return sent.map((raw, key) => {
    const get = (name: string): unknown =>
      raw && typeof raw === 'object' ? Reflect.get(raw, name) : undefined;
    // Every line has an id made where it was added; one kept by an older version gets one now.
    const id = typeof get('id') === 'string' ? String(get('id')) : uuidv7();
    const base = server.find((l) => l.id === id);
    const text = (name: string) => (typeof get(name) === 'string' ? String(get(name)) : null);
    const quantity = get('quantity');
    return {
      key,
      id,
      ingredientId: text('ingredientId'),
      ingredientName: text('ingredientName') ?? '',
      savedName: base?.ingredientName ?? text('ingredientName') ?? '',
      savedIngredientId: base?.ingredientId ?? null,
      request: base?.request ?? null,
      quantity: typeof quantity === 'number' ? quantity : null,
      baseQuantity: base?.baseQuantity ?? null,
      baseUnitId: base?.baseUnitId ?? null,
      unitId: text('unitId'),
      miseEnPlace: text('miseEnPlace'),
      isManual: get('isManual') === true,
      requestIt: get('requestIt') === true,
      followPax: get('followPax') === true,
      // An app from before costing kept no rate here: the server's stays (an explicit null
      // would wipe it on the next save).
      rate: get('rate') === undefined ? (base?.rate ?? null) : rateFrom(get('rate')),
      unpriced:
        get('unpriced') === undefined ? (base?.unpriced ?? false) : get('unpriced') === true,
      amountPaise: base?.amountPaise ?? null,
      ...(typeof get('version') === 'number' ? { version: Number(get('version')) } : {}),
      edited: get('edited') !== false,
    };
  });
}
