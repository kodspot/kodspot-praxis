// A college's settings (DATA_MODEL.md: tenant_settings): one row per key that differs from the
// default here. A stored value of the wrong type counts as not set.
import type { Db } from './index.ts';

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
  // Attendance (J6, SPEC D15). A window stays open this long unless closed sooner.
  'attendance.window_minutes': 10,
  // Phase 15g (Kishan, 14 Dec 2026, adjustable): attendance opens by itself this many minutes
  // before a practical starts, on the professor's or the lab's screen, and closes this many after
  // it starts. 0: opened and closed by hand only, for window_minutes.
  'attendance.auto_minutes': 15,
  // A recent fingerprint, face or screen-lock check (the student's passkey) at the scan; without
  // one the student is still marked, with a flag. D15 suggests on: it stops shared logins.
  'attendance.user_verification': true,
  // Inside or outside the college, from the phone's position (J6.8); off by default.
  'attendance.location': false,
  'attendance.latitude': 0,
  'attendance.longitude': 0,
  'attendance.radius_m': 0,
  // A selfie at the scan, for students who consent (J6.7); off by default.
  'attendance.selfie': false,
  // J9.4: only records a professor has reviewed can be shared. Off: submitted ones too, but the
  // card names the college only on reviewed work.
  'sharing.reviewed_only': true,
  // How many journals a student may ask for in an hour, new or made again (a render is the
  // heaviest thing the worker does).
  'journal.per_hour': 10,
  // J11.1: how many records of a dish a batch may have in the showcase.
  'showcase.picks_per_dish': 3,
  // The college's look for anyone who has not chosen their own (Kishan, 13 Dec 2026): the
  // principal chooses it; each person may still pick a look for their own device.
  'appearance.default_theme': 'mise',
  // Phase 15e (Kishan, 14 Dec 2026, adjustable): students pick their dishes from when a practical
  // is published until this many minutes after its start; then their professor puts them on one.
  // 0: picking never closes.
  'practical.picking_minutes': 30,
  // PRIVACY.md section 7, Rule 8(3): days an erased person's data waits in the locked archive
  // before it is erased for good. 365 (Kishan, 10 Dec 2026) is the cautious reading; 0 erases at once.
  'erasure.statutory_hold_days': 365,
  // Phase 21: the stores are a module the principal turns on; off, nothing of them shows.
  'stores.enabled': false,
  // Phase 21d: the college's day the stores were last turned on ('YYYY-MM-DD'). Practicals before
  // it are never counted: they were cooked before the stores held any stock.
  'stores.counted_from': '',
  // Phase 21e: the price a student's new sheet starts with for each line. 'catalogue': the
  // college's rate in the Catalogue (as before the stores); 'store': what the practical's store
  // last paid; 'none': no price, the students find their own. The principal's choice.
  'costing.default_rate': 'catalogue',
  // Phase 23: Functions is a module the principal turns on; off, nothing of it shows.
  'functions.enabled': false,
  // What a prospectus number starts with ("KLEGSHMCT"), set in Functions → Setup; the year and a
  // running number follow.
  'functions.number_prefix': '',
  // The lines at the foot of every printed prospectus, one a line: the college's own words, as on
  // its paper form (Phase 23c).
  'functions.print_notes':
    'Note: These types of events are organized by the students for training purposes only.\nFor office use only: not to consider booking if the rules and regulations copy is not accepted and signed.',
  // PRIVACY.md section 7: a student's records are kept this many days after their course ends,
  // then erased after two warnings (30 days and 48 hours before).
  'retention.after_course_days': 365,
  // A student under 18 uses every optional feature with their own consent alone, unless the
  // college asks for a parent's letter first (Kishan, 15 Dec 2026, after being told of the DPDP Act
  // section 9 risk; ADR-0029). On: J1.8 as before, each optional feature waits for the letter.
  'privacy.minor_parent_letter': false,
  // Profiles (Kishan, 9 Dec 2026): each field required, optional or hidden; optional to start.
  // The guardian's contact is asked of students only.
  'profile.gender': 'optional',
  'profile.phone': 'optional',
  'profile.guardian': 'optional',
  'profile.blood_group': 'optional',
  // Pictures: 'avatars', 'avatars_and_photo' or 'photo'; a photo always needs its own consent.
  'profile.picture': 'avatars_and_photo',
} as const;
export type SettingKey = keyof typeof SETTING_DEFAULTS;
type Value<K extends SettingKey> = (typeof SETTING_DEFAULTS)[K] extends boolean
  ? boolean
  : (typeof SETTING_DEFAULTS)[K] extends number
    ? number
    : string;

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
