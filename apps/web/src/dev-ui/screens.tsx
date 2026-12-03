// The four sample screens of the design preview (DESIGN_SYSTEM.md section 3), plus the states and
// a component sheet. They use only packages/ui, so what Kishan picks is what the app is made of.
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  cn,
  DishArt,
  EmptyState,
  ErrorState,
  IconButton,
  IngredientLine,
  LoadingList,
  NoPermissionState,
  OfflineBanner,
  PageHeader,
  PaxScaler,
  PhotoGrid,
  QrPreview,
  QuantityField,
  Rating,
  RosterRow,
  SessionTicket,
  Sheet,
  StatusPill,
  Switch,
  SyncChip,
  Tabs,
  TextField,
} from '@praxis/ui';
import {
  ArrowLeft,
  Bell,
  BookOpenText,
  ChevronRight,
  Home,
  Plus,
  ScanLine,
  Sparkles,
  Users,
} from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { useState, type ReactNode } from 'react';
import { CollegeMark } from '../brand.tsx';
import {
  LINES,
  METHOD,
  PROFESSOR,
  QUEUE,
  ROSTER,
  STATUS_LABELS,
  STUDENT,
  TODAY,
} from './sample.ts';

const STUDENT_NAV = [
  { key: 'today', label: 'Today', icon: <Home />, href: '#today' },
  { key: 'journal', label: 'Journal', icon: <BookOpenText />, href: '#journal' },
  { key: 'scan', label: 'Scan', icon: <ScanLine />, href: '#scan' },
  { key: 'inbox', label: 'Inbox', icon: <Bell />, href: '#inbox' },
];
const STAFF_NAV = [
  { key: 'today', label: 'Today', icon: <Home />, href: '#today' },
  { key: 'review', label: 'Review', icon: <BookOpenText />, href: '#review' },
  { key: 'attendance', label: 'Attendance', icon: <Users />, href: '#attendance' },
  { key: 'inbox', label: 'Inbox', icon: <Bell />, href: '#inbox' },
];

function Shell({
  college,
  staff,
  active,
  children,
  banner,
}: {
  college: string;
  staff?: boolean;
  active: string;
  children: ReactNode;
  banner?: ReactNode;
}) {
  return (
    <AppShell
      brand={{ name: college, mark: <CollegeMark name={college} /> }}
      nav={staff ? STAFF_NAV : STUDENT_NAV}
      active={active}
      user={staff ? PROFESSOR : STUDENT}
      banner={banner}
      onNavigate={() => undefined}
    >
      {children}
    </AppShell>
  );
}

export function StudentHome({ college }: { college: string }) {
  return (
    <Shell college={college} active="today">
      <PageHeader eyebrow="Thursday, 4 December" title="Good morning, Diya" />
      <div className="grid gap-5 @4xl:grid-cols-[1.4fr_1fr]">
        <SessionTicket
          number={TODAY.number}
          title={TODAY.title}
          when={TODAY.when}
          batch={TODAY.batch}
          dishes={TODAY.dishes}
          status="open"
          statusLabel={STATUS_LABELS.open ?? 'Open'}
          action={
            <div className="flex flex-wrap gap-2">
              <Button size="lg" className="flex-1">
                Open my sheet
                <ChevronRight aria-hidden className="size-4" />
              </Button>
              <Button size="lg" variant="secondary">
                <ScanLine aria-hidden className="size-4" />
                Attendance
              </Button>
            </div>
          }
        />
        <div className="flex flex-col gap-5">
          <Card className="p-5">
            <div className="flex items-baseline justify-between">
              <h2 className="font-display text-lg font-semibold">Your journal</h2>
              <span className="tabular text-sm text-text-muted">12 of 18</span>
            </div>
            <div className="mt-3 h-2.5 overflow-hidden rounded-pill bg-surface-sunken">
              <div className="h-full w-2/3 rounded-pill bg-accent" />
            </div>
            <p className="mt-3 text-sm text-text-muted">
              6 sheets to go this semester. You are on track.
            </p>
          </Card>
          <Card className="p-5">
            <div className="mb-3 flex items-center gap-3">
              <Avatar name={PROFESSOR.name} className="size-9" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">Feedback on Vegetable Biryani</p>
                <p className="text-sm text-text-muted">Prof. Anand Rao · 2 days ago</p>
              </div>
              <Badge tone="success">4 / 5</Badge>
            </div>
            <blockquote className="border-l-3 border-accent pl-3 font-display text-[17px] italic leading-snug">
              “Good knife work on the julienne. Season the stock earlier so the rice takes it in.”
            </blockquote>
          </Card>
        </div>
      </div>
      <h2 className="mb-3 mt-8 font-display text-xl font-semibold">Coming up</h2>
      <ul className="grid gap-3 @2xl:grid-cols-2">
        {[
          {
            day: 'Mon 8 Dec',
            title: 'Continental: Soups & Sauces',
            dishes: 'Minestrone · Béchamel',
          },
          { day: 'Thu 11 Dec', title: 'Bakery: Laminated Doughs', dishes: 'Croissant · Danish' },
        ].map((lab) => (
          <li key={lab.title}>
            <Card className="flex items-center gap-4 p-4">
              <DishArt name={lab.title} className="size-14" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-accent-ink">{lab.day}</p>
                <p className="truncate font-semibold">{lab.title}</p>
                <p className="truncate text-sm text-text-muted">{lab.dishes}</p>
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </Shell>
  );
}

export function RecordEditor({ college }: { college: string }) {
  const [pax, setPax] = useState(4);
  const [time, setTime] = useState(25);
  return (
    <Shell college={college} active="journal">
      <div className="mb-5 flex items-start gap-2">
        <IconButton label="Back to today">
          <ArrowLeft aria-hidden className="size-5" />
        </IconButton>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <p className="text-sm text-text-muted">Sheet 14 · 4 Dec · Semester 1</p>
            <SyncChip state="local" label="Saved on this phone" />
          </div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">Lemon Rice</h1>
        </div>
      </div>
      <div className="grid gap-5 @4xl:grid-cols-2">
        <div className="flex flex-col gap-5">
          <Card className="flex flex-wrap items-end gap-4 p-5">
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold">Pax</span>
              <PaxScaler label="Pax" value={pax} onChange={setPax} />
            </div>
            <div className="min-w-32 flex-1">
              <QuantityField label="Cooking time" value={time} unit="min" onChange={setTime} />
            </div>
          </Card>
          <Card className="p-5">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-display text-xl font-semibold">Ingredients</h2>
              <span className="text-sm text-text-muted">for {pax} pax</span>
            </div>
            <ul>
              {LINES.map((line) => (
                <IngredientLine
                  key={line.name}
                  name={line.name}
                  quantity={String(Math.round((Number(line.quantity) * pax) / 4))}
                  unit={line.unit}
                  {...(line.prep ? { prep: line.prep } : {})}
                  {...(line.manual ? { manual: true } : {})}
                />
              ))}
            </ul>
            <Button variant="ghost" className="mt-2">
              <Plus aria-hidden className="size-4" />
              Add ingredient
            </Button>
          </Card>
        </div>
        <div className="flex flex-col gap-5">
          <Card className="p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="font-display text-xl font-semibold">Method</h2>
              <Button size="sm" variant="secondary">
                <Sparkles aria-hidden className="size-4" />
                Improve my method
              </Button>
            </div>
            <p className="rounded-md bg-surface-sunken p-4 leading-relaxed">{METHOD}</p>
            <p className="mt-2 text-xs text-text-muted">
              5 improvements left today. Only the method text is sent, never your name.
            </p>
          </Card>
          <Card className="p-5">
            <h2 className="mb-3 font-display text-xl font-semibold">Photos</h2>
            <PhotoGrid
              photos={[
                { id: '1', name: 'Lemon Rice plated', credit: 'Diya K.' },
                { id: '2', name: 'Tempering spices' },
                { id: '3', name: 'Lemon rice close up' },
              ]}
              max={10}
              addLabel="Add photo"
              countLabel="3 of 10 photos"
            />
          </Card>
          <Button size="lg" wide>
            Submit for review
          </Button>
        </div>
      </div>
    </Shell>
  );
}

export function Attendance({ college, laptop }: { college: string; laptop: boolean }) {
  if (!laptop) {
    return (
      <Shell college={college} active="scan">
        <PageHeader eyebrow={TODAY.title} title="Mark attendance">
          Point your camera at the code on the professor’s screen.
        </PageHeader>
        <div className="relative mx-auto aspect-[3/4] w-full max-w-sm overflow-hidden rounded-lg bg-neutral-900">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_40%,#3a3a3a,#111)]" />
          <div className="absolute inset-[18%] rounded-md">
            {[
              'left-0 top-0 border-l-4 border-t-4',
              'right-0 top-0 border-r-4 border-t-4',
              'bottom-0 left-0 border-b-4 border-l-4',
              'bottom-0 right-0 border-b-4 border-r-4',
            ].map((corner) => (
              <span
                key={corner}
                className={cn('absolute size-10 rounded-sm border-accent', corner)}
              />
            ))}
            <m.span
              className="absolute inset-x-2 h-0.5 rounded-pill bg-accent shadow-[0_0_16px_var(--accent)]"
              animate={{ top: ['8%', '92%', '8%'] }}
              transition={{ duration: 2.6, repeat: Infinity, ease: 'easeInOut' }}
            />
          </div>
          <p className="absolute inset-x-0 bottom-5 text-center text-sm font-medium text-white/85">
            Hold steady · checking your device
          </p>
        </div>
        <Card className="mx-auto mt-5 flex max-w-sm items-center gap-3 p-4">
          <span className="inline-flex size-10 items-center justify-center rounded-full bg-success-soft text-success">
            <ScanLine aria-hidden className="size-5" />
          </span>
          <p className="text-sm">
            Your fingerprint or face confirms it is you. The code changes every 5 seconds.
          </p>
        </Card>
      </Shell>
    );
  }
  return (
    <Shell college={college} staff active="attendance">
      <PageHeader
        eyebrow={`${TODAY.title} · ${TODAY.batch}`}
        title="Attendance is open"
        action={<Button variant="secondary">Close window</Button>}
      />
      <div className="grid gap-6 @4xl:grid-cols-[1fr_1.1fr]">
        <Card className="p-6">
          <QrPreview label="Attendance code" />
          <p className="mt-4 text-center text-sm text-text-muted">
            A new code every 5 seconds. A photo of it stops working at once.
          </p>
        </Card>
        <Card className="p-5">
          <div className="mb-2 flex items-baseline justify-between">
            <h2 className="font-display text-xl font-semibold">Live roster</h2>
            <span className="tabular font-display text-3xl font-semibold">
              24<span className="text-lg text-text-muted"> / 30</span>
            </span>
          </div>
          <ul>
            {ROSTER.map((row) => (
              <RosterRow
                key={row.name}
                name={row.name}
                detail={row.detail}
                status={row.status}
                statusLabel={STATUS_LABELS[row.status] ?? row.status}
                {...(row.time ? { time: row.time } : {})}
                {...(row.flag ? { flag: row.flag } : {})}
              />
            ))}
          </ul>
        </Card>
      </div>
    </Shell>
  );
}

function SignedOffStamp() {
  return (
    <m.div
      initial={{ scale: 2.2, rotate: -24, opacity: 0 }}
      animate={{ scale: 1, rotate: -10, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 380, damping: 18 }}
      className="pointer-events-none absolute right-4 top-4 rounded-md border-4 border-success px-3 py-1 font-display text-xl font-bold uppercase tracking-[0.12em] text-success"
    >
      Signed off
    </m.div>
  );
}

export function Review({ college, laptop }: { college: string; laptop: boolean }) {
  const [rating, setRating] = useState(4);
  const [marks, setMarks] = useState(8);
  const [signed, setSigned] = useState(false);
  const record = (
    <Card className="relative overflow-hidden p-5">
      <div className="flex items-center gap-4">
        <DishArt name="Lemon Rice plated" className="size-20" />
        <div className="min-w-0">
          <p className="text-sm text-text-muted">Sheet 14 · 4 pax · 25 min</p>
          <h2 className="font-display text-2xl font-semibold">Lemon Rice</h2>
          <p className="text-sm font-semibold">{QUEUE[0]?.name}</p>
        </div>
      </div>
      <p className="mt-4 leading-relaxed text-text-muted">{METHOD}</p>
      <div className="mt-4 grid grid-cols-3 gap-2">
        {['Lemon Rice plated', 'Tempering spices', 'Lemon rice close up'].map((name) => (
          <DishArt
            key={name}
            name={name}
            className="aspect-square w-full rounded-md bg-surface-sunken"
          />
        ))}
      </div>
      <AnimatePresence>{signed ? <SignedOffStamp /> : null}</AnimatePresence>
    </Card>
  );
  const panel = (
    <Card className="flex flex-col gap-5 p-5">
      <Rating label="Rating" value={rating} onChange={setRating} />
      <QuantityField label="Marks out of 10" value={marks} unit="/ 10" onChange={setMarks} />
      <TextField
        label="Feedback"
        defaultValue="Even grains and bright lemon. Fry the peanuts a little less."
      />
      <Button size="lg" wide onClick={() => setSigned(true)} disabled={signed}>
        {signed ? 'Signed off' : 'Sign off'}
      </Button>
    </Card>
  );
  return (
    <Shell college={college} staff active="review">
      <PageHeader eyebrow="Review queue · 3 waiting" title="Lemon Rice" />
      {laptop ? (
        <div className="grid gap-5 @5xl:grid-cols-[16rem_1fr_20rem]">
          <Card className="p-2">
            <ul>
              {QUEUE.map((item, i) => (
                <li key={item.name}>
                  <button
                    type="button"
                    className={cn(
                      'flex w-full items-center gap-3 rounded-md p-3 text-left',
                      i === 0 && 'bg-accent-soft',
                    )}
                  >
                    <Avatar name={item.name} className="size-9" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{item.name}</span>
                      <span className="mt-0.5 flex items-center gap-2">
                        <span className="truncate text-sm text-text-muted">{item.dish}</span>
                        <StatusPill
                          status={item.status}
                          label={STATUS_LABELS[item.status] ?? item.status}
                        />
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          {record}
          {panel}
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {record}
          {panel}
        </div>
      )}
    </Shell>
  );
}

export function States({ college }: { college: string }) {
  return (
    <Shell
      college={college}
      active="journal"
      banner={
        <OfflineBanner
          message="You are offline. Your work is saved on this phone."
          waiting="3 changes waiting"
        />
      }
    >
      <PageHeader eyebrow="Every screen has these" title="The five states" />
      <div className="grid gap-5 @3xl:grid-cols-2">
        <Card className="p-5">
          <p className="mb-3 text-sm font-semibold text-text-muted">Loading</p>
          <LoadingList label="Loading your sheets" />
        </Card>
        <Card>
          <EmptyState title="No sheets yet" action={<Button>Open today’s lab</Button>}>
            Your sheets appear here after your first lab.
          </EmptyState>
        </Card>
        <Card>
          <ErrorState
            title="Your sheets could not load"
            requestId="9f2c1e7a"
            onRetry={() => undefined}
          >
            Check your connection and try again.
          </ErrorState>
        </Card>
        <Card>
          <NoPermissionState title="Only the principal can do this">
            Ask your principal if you need access to people and permissions.
          </NoPermissionState>
        </Card>
        <Card className="flex flex-wrap items-center gap-3 p-5 @3xl:col-span-2">
          <p className="mr-auto text-sm font-semibold text-text-muted">Where your work is</p>
          <SyncChip state="saved" label="Saved" />
          <SyncChip state="local" label="Saved on this phone" />
          <SyncChip state="waiting" label="3 photos waiting" />
        </Card>
      </div>
    </Shell>
  );
}

export function Components() {
  const [tab, setTab] = useState('ingredients');
  const [on, setOn] = useState(true);
  const [open, setOpen] = useState(false);
  return (
    <div className="min-h-dvh bg-backdrop p-6">
      <div className="mx-auto flex max-w-3xl flex-col gap-6">
        <Card className="flex flex-wrap gap-3 p-5">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Delete</Button>
          <Button loading>Saving</Button>
          <Button disabled>Disabled</Button>
        </Card>
        <Card className="flex flex-wrap gap-2 p-5">
          {Object.entries(STATUS_LABELS).map(([status, label]) => (
            <StatusPill key={status} status={status} label={label} />
          ))}
        </Card>
        <Card className="grid gap-4 p-5 sm:grid-cols-2">
          <TextField label="Dish name" placeholder="Lemon Rice" />
          <TextField
            label="URN"
            defaultValue="24HM0"
            error="A URN has 9 characters, like 24HM01701."
          />
          <Switch label="Show marks to students" checked={on} onCheckedChange={setOn} />
          <Button variant="secondary" onClick={() => setOpen(true)}>
            Open a sheet
          </Button>
        </Card>
        <Card className="p-5">
          <Tabs
            value={tab}
            onValueChange={setTab}
            items={[
              {
                value: 'ingredients',
                label: 'Ingredients',
                content: <p className="text-text-muted">Seven lines for 4 pax.</p>,
              },
              {
                value: 'method',
                label: 'Method',
                content: <p className="text-text-muted">{METHOD}</p>,
              },
              {
                value: 'photos',
                label: 'Photos',
                content: <p className="text-text-muted">3 of 10 photos.</p>,
              },
            ]}
          />
        </Card>
      </div>
      <Sheet
        open={open}
        onOpenChange={setOpen}
        title="Add an ingredient"
        description="Search by any name: jeera finds cumin seeds."
      >
        <TextField label="Ingredient" placeholder="Start typing" />
        <Button wide className="mt-4" onClick={() => setOpen(false)}>
          Add
        </Button>
      </Sheet>
    </div>
  );
}
