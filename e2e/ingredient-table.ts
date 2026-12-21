// The record's ingredient table (Kishan, 13 Dec 2026): a row per ingredient, named in full, and an
// editor that opens on a tap and changes nothing until Save.
import { expect, type Locator, type Page } from '@playwright/test';
import { choose } from './support.ts';

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "Ingredient n: " at the start of a row's name, then the ingredient's name if given. */
function rowName(n: number, name?: string): RegExp {
  const tail = name === undefined ? '' : `${escape(name)}(\\s|$)`;
  // Not a ReDoS risk: the pattern is anchored, its only parts are a whole number and an escaped
  // literal, and both come from the test itself.
  // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
  return new RegExp(`^Ingredient ${Math.trunc(n)}: ${tail}`);
}

/** Row n (from 1): its name is its text, "Ingredient n: name, mise en place, quantity, state". */
export const ingredientRow = (page: Page, n: number): Locator =>
  page.getByRole('button', { name: rowName(n) });

/** Row n is this ingredient. */
export async function expectLineName(page: Page, n: number, name: string) {
  await expect(ingredientRow(page, n)).toHaveAccessibleName(rowName(n, name));
}

/** Row n is this ingredient, with exactly this quantity ("250 g", or "No quantity"). */
export async function expectLine(page: Page, n: number, name: string, quantity: string) {
  await expectLineName(page, n, name);
  await expect(ingredientRow(page, n).getByText(quantity, { exact: true })).toBeVisible();
}

export interface LineChange {
  name?: string;
  quantity?: string;
  unit?: string;
  mise?: string;
}

async function fill(dialog: Locator, change: LineChange) {
  if (change.name !== undefined)
    await dialog.getByLabel('Ingredient', { exact: true }).fill(change.name);
  if (change.quantity !== undefined) await dialog.getByLabel('Quantity').fill(change.quantity);
  if (change.unit !== undefined)
    await choose(dialog.getByLabel('Unit', { exact: true }), { label: change.unit });
  if (change.mise !== undefined) await dialog.getByLabel('Mise en place').fill(change.mise);
}

/** Opens row n, changes what is given, and saves; the editor closes. */
export async function editLine(page: Page, n: number, change: LineChange) {
  await ingredientRow(page, n).click();
  const dialog = page.getByRole('dialog');
  await fill(dialog, change);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toBeHidden();
}

/** Adds a line through the editor and saves it. */
export async function addLine(page: Page, change: LineChange) {
  await page.getByRole('button', { name: 'Add an ingredient' }).click();
  const dialog = page.getByRole('dialog');
  await fill(dialog, change);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toBeHidden();
}
