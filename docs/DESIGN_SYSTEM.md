# Design system

The rules for how KodSpot Praxis looks, moves and behaves. Components live in `packages/ui` and are the only UI building blocks the app may use. The default look is Mise; a person can switch theme for their own device (section 3). Each component gets its own section here when it is built. Last updated 10 Dec 2026.

## 1. Principles

1. **Faster than paper.** Defaults from the catalogue, pax scaling, unit pickers, autosave. Never make the student type what the system knows.
2. **One hand, one thumb.** Students hold a phone in a kitchen. Primary actions sit in the bottom third of the screen.
3. **Calm while working, delight at moments.** Data entry is quiet. Motion and colour are spent on submit, attendance marked, review received.
4. **Honest states.** The screen always says whether work is saved on the server, saved on this device, or waiting.
5. **The college first.** The college's logo and name lead. KodSpot appears only in the footer.

## 2. Tokens

Tokens are CSS variables defined in Tailwind 4's `@theme`, with a light and a dark set. Components read tokens only, never raw values.

| Group | Tokens |
|---|---|
| Colour roles | `surface`, `surface-raised`, `surface-sunken`, `text`, `text-muted`, `border`, `accent`, `on-accent`, `success`, `warning`, `danger`, `focus-ring` |
| Type | `display`, `title`, `heading`, `body`, `label`, `numeric` (tabular figures for quantities and marks) |
| Space | 4 px base: 4, 8, 12, 16, 24, 32, 48, 64 |
| Radius | `sm`, `md`, `lg`, `pill` |
| Elevation | `flat`, `raised`, `overlay` |
| Motion | Durations 80, 150, 220, 320 ms times the theme's `--tempo`; one standard easing, which a theme may replace through `--ease` (a CSS `linear()` spring where the browser reads it); two Motion presets, `gentle` and `snappy` |
| Theme | Per theme and mode: the colours, `--font-display` and `--font-body`, the corners, the shadows, `--backdrop`, `--glass-blur`, `--glass-saturate`, `--sheen`, and `--base` (what a translucent surface is measured over). What a theme may leave out, its easing, durations, glass and header line, is reset on every theme root, so a theme drawn inside another (the Appearance cards) inherits none of it. Two things follow any theme around them, not the nearest one: the floating tab bar and Pass's oversized titles. So a whole screen in a theme is shown by putting the theme on the page, as the preview does |
| Layout | Breakpoints: phone below 640 px, tablet 640 to 1023, laptop 1024 and up. Minimum touch target 44 px. |

- Fonts are self-hosted variable fonts: at most two families, subset to Latin.
- A tenant may set an accent colour. It is accepted only if text on it passes 4.5:1 and UI parts pass 3:1; the `on-accent` colour is computed.

## 3. Visual direction

The kickoff built three directions on the same components (Mise, Pass, Glasshouse) for Kishan to pick one. **Mise is the default for every college.** On 10 Dec 2026 Kishan asked to keep it and add many more looks that a person can switch to (ADR-0024), so none is deleted.

### Themes (10 Dec 2026)

Mise stays the college's look. Kishan asked for many more, researched from the best interfaces of the day and some of our own, which anyone can switch to on their own device (Appearance in the account menu) and compare on sample screens at `/dev/ui`, on dev and on a demo college.

| Theme | After | Feel | Motion |
|---|---|---|---|
| Mise (default) | Praxis | Warm paper, ink and paprika, serif headlines | Soft |
| Liquid | Apple's Liquid Glass (iOS 26) | Translucent layered glass with a bright edge, the system typeface, large soft corners; glass only on the bars and sheets | Gentle spring; screens come into focus |
| Expressive | Google's Material 3 Expressive | Vivid tonal colour, big rounded shapes, bold variable type | Lively spring; screens rise in |
| Midnight | Linear, Raycast | Near-black, hairline borders, one indigo accent with a glow | Quick, restrained |
| Mono | Vercel's Geist | Black and white, sharp small corners, hairlines instead of shadows | Short and plain |
| Aurora | Stripe | A soft colour mesh behind frosted cards, deep navy type | Calm; screens come into focus |
| Saffron | Our own, an Indian kitchen | Frosted glass over a saffron, marigold and curry-leaf glow, a bright edge on every card, serif headlines (glass since 10 Dec 2026, at Kishan's wish) | Unhurried spring; screens rise in, and its three colours draw themselves across the top once |
| Bento | Our own, playful | Cream, black outlines, hard offset shadows, hot orange | Bouncy spring; screens rise in |
| Nordic | Our own, calm | Sage and sand, airy cards, quiet shadows | Slow, never bounces |
| Pass | Praxis | Dark first, one electric accent | Snappy |
| Glasshouse | Praxis | Translucent sheets over food colour, floating tab bar | Soft |

How a theme is made: one block in `packages/ui/src/styles.css` per theme and mode, setting the same variables (colours, fonts, corners, shadows, `--backdrop`, and for motion `--ease` and `--tempo`). Springs use CSS `linear()` inside `@supports`, so a browser that cannot read it keeps the plain curve. A screen arrives by `.page-in`, which a theme may restyle (rise in, come into focus). Every spring stops under reduced motion. Glass (blur) stays on the bars and sheets, never on scrolling cards, for mid-range Android. **Not measured:** the cost of the glass on a real mid-range phone, above all Liquid's, the strongest (26 px); it ships only in themes a person chooses, and the real-phone checklist covers it. The default keeps the 18 px blur behind its phone header that it had before. Aurora's mesh is still, because a moving one repaints the whole page on every frame.

The rules every theme keeps, checked by `scripts/themes.test.ts`: each theme has light and dark; every text sits on its surfaces at 4.5:1 or more (text, muted text, accent text, status colours, text on accent and danger buttons) and on its page background at every colour point of its gradients, which axe cannot judge; controls and focus rings stand out at 3:1 on every surface and on the page; translucent surfaces are measured over the theme's `--base`. `e2e/appearance.spec.ts` runs axe on Today in all 22 looks, and on Appearance, with every theme's card drawn in it, once in light and once in dark.

A person's choice: Appearance keeps a theme and light, dark or the phone's own setting in this browser only (`praxis.direction`, `praxis.mode`); `apps/web/public/theme.js` applies it before the first paint, online and offline (the service worker keeps it), and the app applies it again as it starts and follows the phone from then on. With nothing chosen, Mise follows the phone's setting, as before. A new theme needs its key in `apps/web/src/themes.ts` and in `theme.js`; the tests fail otherwise.

### The default look

The first polish pass (6 Dec 2026, `docs/qa/ui-1.md`): a warm light and a faint paper grain behind light Mise, an ember glow behind dark; each screen arrives with a short rise and cards one after another (`.page-in`, `.stagger`, both off under reduced motion); a thin warm line under the phone header; a solid tab bar; icon tiles on the home cards; the date on the home page.

### The design preview

`/dev/ui` shows student home, record editor, attendance, professor review, the five states and a component sheet in any theme, light or dark, in a phone frame or at laptop width, with made-up content only. The theme being looked at is put on the whole page, and leaving the preview puts this device's own look back. It shows on dev and on a demo college (its slug ends in `demo`), on prod too, signed in or not. "Use this look on this device" keeps the choice, as Appearance does. Dish pictures are original plates drawn as SVG from the dish name until real photos exist.

## 4. Components

Every component supports: default, hover, focus-visible, active, disabled, and where it applies loading and error.

| Group | Components |
|---|---|
| Basics | Button, IconButton, Link, Text, Heading, Icon, Badge, Avatar (initials only), Divider, Skeleton, Spinner |
| Inputs | TextField, TextArea, NumberField, QuantityField (number with unit), UnitPicker, Select, Combobox (ingredient search with aliases), Checkbox, Switch, RadioGroup, DatePicker, PasswordField, OtpField, Rating, CameraButton |
| Layout | AppShell (bottom tabs on phone, side rail on laptop), PageHeader, Card, List, DataTable, Tabs, Accordion, Sheet, Dialog, Popover, Tooltip, Toast, Banner |
| States | EmptyState, ErrorState, NoPermissionState, OfflineState, SyncChip |
| Product | SessionCard, DishCard, IngredientLineRow, PaxScaler, PhotoGrid, StatusPill, QrDisplay, QrScanner, RosterList, ReviewPanel, MarksField, TemplatePicker, SharePreview, ConsentGate, InstallCoach, NotificationItem, AuditRow |

**Select** (`SelectField`, Kishan, 22 Dec 2026): a styled list in the app's own glass popup on every device, not the phone's or the browser's built-in picker, so every dropdown looks the same. It is Base UI Select: arrow keys, typing to jump, Escape and screen readers work as before. A list with nothing to choose from is shown disabled with a placeholder that says why (Stores' Unit says "Pick the item first"). Tests pick with `choose()` in `e2e/support.ts`.

**Date and time** (`PickerField`, Kishan, 28 Dec 2026): every date, time, and date with time uses our own calendar and clock popup, which follow the theme. The field itself stays the platform's input, so it can be typed into, is read by a screen reader and sends the same values; `type` is `date`, `time` or `datetime-local`. A tap on a touch screen opens our popup, not the phone's. In the calendar: arrow keys, Home, End, Page Up and Page Down (with Shift, a year), and the month's name opens the years. The clock gives minutes by fives; any other minute is typed. Do not use `TextField` with these types.

**Suggestions** (`SuggestField`, 28 Dec 2026): a text field with things to choose from, where anything may still be typed. For a fixed list use `SelectField`.

**Text areas** (`TextAreaField`): as tall as its `rows` and grows with the text. Without `rows` it starts tall, for long writing.

**Words on a screen** never say where another part is ("below", "beside"): it moves with the screen's width. Name the part.

Each component's section, written when it is built, has: purpose, props, states, accessibility notes, do and don't, and a link to its example at `/dev/ui`.

## 5. The five screen states

Every screen implements all five. A test opens each state.

| State | Pattern |
|---|---|
| Loading | Skeletons shaped like the content. No spinner on a blank page. |
| Empty | One sentence on what belongs here and one action to add it. |
| Error | What went wrong in plain words, a retry button, and the request id for support. |
| No permission | What the person cannot do and who can grant it. Never a blank screen. |
| Offline | A banner, the cached content if any, and a count of changes waiting to sync. |

## 6. Motion

- A screen arrives by a short CSS animation on its content (`.page-in`). The browser's view transitions are not used: while one plays, a tap on the page is lost (tested 10 Dec 2026). Gestures and layout changes use Motion; a theme's spring is CSS `linear()`.
- Animate `transform` and `opacity` only. Nothing above 320 ms in the default look; a theme's `--tempo` may stretch its own by up to a third (Nordic, 416 ms).
- Motion never delays input: a field is editable the moment it is on screen, and a tap while a screen is still arriving counts (`e2e/appearance.spec.ts`).
- `prefers-reduced-motion` switches every transition to a short fade through one token.
- Blur and parallax in the default look are tested on a throttled mid-range profile before they ship. A theme a person chooses may use blur on the bars and sheets without it (section 3 says what is not measured).

## 7. Accessibility

- WCAG 2.2 AA. Text contrast 4.5:1, UI parts 3:1.
- Every control works by keyboard and has a visible focus ring.
- Touch targets are 44 px or more, with 8 px between them.
- Every input has a visible label. Errors are text next to the field, not colour alone.
- Status changes (saved, offline, synced) are announced through a live region.
- The QR scanner has a manual fallback: the professor can mark attendance by hand.
- Every screen has one h1, its title, in every state: loading, empty, error, refused, not found and offline. A refused or missing screen keeps its title above the state.
- axe runs on every screen state in CI: every address, for every role, as it opens, while it loads, when the server fails, and offline (`e2e/accessibility.spec.ts`, `e2e/offline-states.spec.ts`). The check waits for fades and moves to end.

## 8. Performance budget

| Measure | Budget |
|---|---|
| LCP, mid-range Android on 4G | Under 2.5 s |
| First-load JavaScript, compressed | 170 KB or less |
| Interaction to next paint | Under 200 ms |
| Grammar checker | Loaded only when an editor opens |
| Images | Thumbnails in lists, full size only on open |

`e2e/performance.spec.ts` enforces the first three on the production build, in every test run (ADR-0022). The server sends build files as brotli or gzip copies made at build time.

## 9. Phone and laptop

Both are first-class for professors and the principal. The same components adapt:

| Screen | Phone | Laptop |
|---|---|---|
| Navigation | Bottom tab bar: five at most, each 44 px or wider; past five, the fifth is "More", a sheet with the rest. The order of the entries is the order of importance for the role (today, then the role's daily work, then the inbox) | Side rail, same order |
| Record editor | One column, sticky save state, camera button in thumb reach | Two columns: lines on the left, method and photos on the right |
| Review queue | One record at a time, swipe to the next | List on the left, record in the middle, review panel on the right |
| People, catalogue, audit | Cards with a search bar | Data tables with sort and filters |
| Attendance window | Full-screen QR | QR beside the live roster |
| Account | The avatar in the top bar opens the account menu: name, role, email, Profile, Security, Privacy, Appearance, Sign out | The person's card at the foot of the rail opens the same menu |
| A page below a module (one record, an import, one session's attendance, the audit log) | A "Back to …" link above the title, to the place it belongs to (not history, so it works from a new tab or a notification) | The same |

Every signed-in page sits inside the shell, so the navigation is always there; only the forced first steps (new password, second factor, privacy notice) stand alone. The shell follows the space it is given, not the device: resizing a window, or DevTools switching to a phone, changes it at once. Nothing may be wider than a phone, even with the browser set to very large text: a phone browser widens the whole page to its widest box, cutting off the right side. So a grid states its phone column (`grid-cols-1`, which cannot grow past the screen), long unbroken text such as an email may wrap anywhere, and a row of fixed-width items shrinks or scrolls.

## 10. Words

- Sentence case. Plain words. Say what happened and what to do next.
- Every user-facing string lives in `apps/web/src/messages.ts`, a typed catalogue, so a wrong key is a compile error. A message-catalogue library (Paraglide JS was proposed) comes when a second language is needed; the keys stay. (Decided 4 Dec 2026: one language does not need the extra compiler step.)
- Dates, times and numbers are formatted with `Intl` in the tenant's time zone.

## 11. PDF and share templates

- Three PDF journal designs that match the chosen direction: college logo and header, student details, index, one section per dish, photos, sign-offs and blank signature spaces. A4, fonts embedded.
- Three share-card designs, each in 1080×1350 and 1080×1920.
- Both are Typst templates in `packages/render-templates`, with PNG snapshot tests.

## 12. Changing the system

- A screen may not use a raw HTML control or a one-off colour, size or shadow. If something is missing, add it to `packages/ui` first.
- A new theme is one block per mode in `packages/ui/src/styles.css`, its entry in `apps/web/src/themes.ts` and its key in `apps/web/public/theme.js`; `scripts/themes.test.ts` fails if one is missing or a text is hard to read.
- A new component ships with its states, its `/dev/ui` example, its axe check and its section in this file.
