// A college's settings (DATA_MODEL.md: tenant_settings): one row per key that differs from the
// default here. A stored value of the wrong type counts as not set.
import type { Db } from '@praxis/db';

export const SETTING_DEFAULTS = {
  'ai.enabled': true,
  'ai.daily_limit': 5,
  // ₹1,000 a month for the college, then the feature stops until the next month.
  'ai.monthly_stop_paise': 100_000,
  // J7.4: off, a review is feedback and sign-off only.
  'marking.enabled': true,
  // J7.3: what students see of their own reviews.
  'marking.show_rating': true,
  'marking.show_marks': true,
  'marking.marks_max': 10,
} as const;
export type SettingKey = keyof typeof SETTING_DEFAULTS;
type Value<K extends SettingKey> = (typeof SETTING_DEFAULTS)[K] extends boolean ? boolean : number;

export async function setting<K extends SettingKey>(db: Db, key: K): Promise<Value<K>> {
  const row = await db
    .selectFrom('tenant_settings')
    .select('value')
    .where('key', '=', key)
    .executeTakeFirst();
  const value: unknown = row?.value;
  const fallback = SETTING_DEFAULTS[key];
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- checked against the default's type
  return (typeof value === typeof fallback ? value : fallback) as Value<K>;
}

/** Stores settings for the college in context, keeping the default's type. */
export async function setSettings(
  db: Db,
  userId: string,
  values: Partial<{ [K in SettingKey]: Value<K> }>,
): Promise<void> {
  for (const [key, value] of Object.entries(values))
    await db
      .insertInto('tenant_settings')
      .values({ key, value: JSON.stringify(value), updated_by: userId })
      .onConflict((oc) =>
        oc.columns(['tenant_id', 'key']).doUpdateSet({
          value: (eb) => eb.ref('excluded.value'),
          updated_by: (eb) => eb.ref('excluded.updated_by'),
        }),
      )
      .execute();
}
