// One sheet of the student's Word file (Phase 15i): a dish's ingredients and cost, or an
// activity's materials, procedure and observations, never costed (ADR-0028).
import { formatRupees, type WordBlock } from '@praxis/shared';
import { dateLabel } from './dates.ts';
import { mr } from './messages-my-records.ts';
import type { RecordData } from './screens/record.tsx';

/** The day of an instant on this device, as YYYY-MM-DD (as the record list shows it). */
export const localDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA');

/** What a sheet's page needs: the record's own fields, nothing else. */
export type WordSheet = Pick<
  RecordData,
  | 'kind'
  | 'sheetNo'
  | 'dishName'
  | 'recordOn'
  | 'pax'
  | 'cookingTimeMin'
  | 'temperatureC'
  | 'status'
  | 'method'
  | 'notes'
  | 'signoffName'
  | 'submittedAt'
> & {
  lines: Pick<
    RecordData['lines'][number],
    'ingredientName' | 'quantity' | 'unitId' | 'miseEnPlace' | 'amountPaise'
  >[];
  review: { feedback: string | null } | null;
};

export function sheetBlocks(r: WordSheet, code: ReadonlyMap<string, string>): WordBlock[] {
  const blocks: WordBlock[] = [];
  const total = r.lines.reduce((sum, l) => sum + (l.amountPaise ?? 0), 0);
  // An activity (ADR-0028): covers and materials, its procedure and observations; never
  // costed, never cooked.
  const activity = r.kind === 'activity';
  blocks.push(
    { kind: 'heading', text: mr.word.sheet(r.sheetNo, r.dishName), level: 2 },
    {
      kind: 'para',
      text: [
        activity
          ? mr.word.covers(dateLabel(r.recordOn), r.pax)
          : mr.word.meta(dateLabel(r.recordOn), r.pax),
        !activity && r.cookingTimeMin ? mr.word.cooking(r.cookingTimeMin) : '',
        !activity && r.temperatureC ? mr.word.temperature(r.temperatureC) : '',
        mr.word.status[r.status] ?? r.status,
      ]
        .filter(Boolean)
        .join(' · '),
      muted: true,
    },
  );
  if (activity) {
    if (r.lines.length > 0)
      blocks.push({
        kind: 'table',
        header: mr.word.materialColumns,
        rows: r.lines.map((l) => [
          l.ingredientName,
          l.quantity === null ? '' : String(l.quantity),
          l.unitId ? (code.get(l.unitId) ?? '') : '',
        ]),
      });
    blocks.push(
      { kind: 'heading', text: mr.word.procedure, level: 3 },
      { kind: 'para', text: r.method },
    );
    if (r.notes)
      blocks.push(
        { kind: 'heading', text: mr.word.observations, level: 3 },
        { kind: 'para', text: r.notes },
      );
  } else {
    blocks.push(
      {
        kind: 'table',
        header: mr.word.columns,
        rows: r.lines.map((l) => [
          l.ingredientName,
          l.quantity === null ? '' : String(l.quantity),
          l.unitId ? (code.get(l.unitId) ?? '') : '',
          l.miseEnPlace ?? '',
          l.amountPaise === null ? '' : formatRupees(l.amountPaise),
        ]),
      },
      { kind: 'para', text: mr.word.total(formatRupees(total)) },
      { kind: 'heading', text: mr.word.method, level: 3 },
      { kind: 'para', text: r.method },
    );
    if (r.notes)
      blocks.push(
        { kind: 'heading', text: mr.word.notes, level: 3 },
        { kind: 'para', text: r.notes },
      );
  }
  if (r.review?.feedback)
    blocks.push(
      { kind: 'heading', text: mr.word.feedback, level: 3 },
      { kind: 'para', text: r.review.feedback },
    );
  if (r.signoffName && r.submittedAt)
    blocks.push({
      kind: 'para',
      text: mr.word.signed(r.signoffName, dateLabel(localDay(r.submittedAt))),
      muted: true,
    });
  return blocks;
}
