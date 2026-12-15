// Getting started (Kishan, 15 Dec 2026: setting up was hard even for its builder). The principal
// sees the college's setup as steps in order, each ticked as soon as it is done and one tap from its
// screen; a professor sees how a practical runs. Hidden once done, or when its owner hides it.
import { Button, Card } from '@praxis/ui';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { CheckCircle2, Circle, Compass } from 'lucide-react';
import { useState } from 'react';
import { apiJson, can, type Me } from '../api.ts';
import { g } from '../messages-guide.ts';
import { academicQuery, peopleQuery, type Structure } from './people.tsx';

interface Step {
  key: string;
  title: string;
  what: string;
  to: string;
  done?: boolean;
}

const HIDDEN = 'praxis.guide.hidden';
const hiddenFor = (who: string) => localStorage.getItem(`${HIDDEN}.${who}`) === '1';

export function Guide({ me }: { me: Me }) {
  const principal = can(me, 'academic.manage') && can(me, 'people.manage');
  const [hidden, setHidden] = useState(() => hiddenFor(me.id));
  if (hidden) return null;
  const hide = () => {
    localStorage.setItem(`${HIDDEN}.${me.id}`, '1');
    setHidden(true);
  };
  if (principal) return <SetupSteps onHide={hide} />;
  if (can(me, 'sessions.manage'))
    return (
      <Steps
        title={g.professor.title}
        lead={g.professor.lead}
        steps={g.professor.steps}
        onHide={hide}
      />
    );
  return null;
}

/** The principal's setup, ticked from what the college already has. */
function SetupSteps({ onHide }: { onHide: () => void }) {
  const academic = useQuery(academicQuery);
  const students = useQuery(peopleQuery({ role: 'student' }));
  const labs = useQuery({
    queryKey: ['labs', 'all'],
    queryFn: () => apiJson<unknown[]>('/api/labs?archived=include'),
  });
  const dishes = useQuery({
    queryKey: ['catalogue', 'dishes', '', false],
    queryFn: () => apiJson<unknown[]>('/api/catalogue/dishes'),
  });
  const steps = setupSteps({
    academic: academic.data,
    students: students.data?.items.length,
    labs: labs.data?.length,
    dishes: dishes.data?.length,
  });
  if (!steps) return null;
  return <Steps title={g.setup.title} lead={g.setup.lead} steps={steps} onHide={onHide} />;
}

/** Some of a count, or not known when it could not be read. */
const known = (value: number | undefined) => (value === undefined ? undefined : value > 0);

/**
 * The setup steps, each ticked from what the college has; undefined where it could not be read
 * (not counted). Null once everything that can be ticked is: the guide has done its work.
 */
export function setupSteps(have: {
  academic: Structure | undefined;
  students: number | undefined;
  labs: number | undefined;
  dishes: number | undefined;
}): Step[] | null {
  const { academic } = have;
  const programmes = academic?.programmes ?? [];
  const batches = programmes.flatMap((x) => x.batches);
  const done: Record<string, boolean | undefined> = {
    programme: academic ? programmes.length > 0 : undefined,
    batch: academic ? batches.length > 0 : undefined,
    semester: academic ? batches.some((b) => b.terms.length > 0) : undefined,
    subject: academic ? programmes.some((x) => x.subjects.length > 0) : undefined,
    teacher: academic ? batches.some((b) => b.faculty.length > 0) : undefined,
    lab: known(have.labs),
    students: known(have.students),
    catalogue: known(have.dishes),
  };
  const steps = g.setup.steps.map((x) => ({ ...x, done: done[x.key] }));
  return steps.every((x) => x.done !== false) ? null : steps;
}

function Steps({
  title,
  lead,
  steps,
  onHide,
}: {
  title: string;
  lead: string;
  steps: readonly Step[];
  onHide: () => void;
}) {
  const navigate = useNavigate();
  const counted = steps.filter((x) => x.done !== undefined);
  const finished = counted.filter((x) => x.done).length;
  // The first step not done yet is the one to do next.
  const next = steps.find((x) => x.done === false)?.key;
  return (
    <Card className="mb-6 flex flex-col gap-4 p-6" role="region" aria-labelledby="guide-title">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-3">
          <Compass aria-hidden className="size-6 text-accent" />
          <div>
            <h2 id="guide-title" className="font-display text-xl font-semibold">
              {title}
            </h2>
            {counted.length > 0 ? (
              <p className="text-sm text-text-muted">{g.progress(finished, counted.length)}</p>
            ) : null}
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={onHide}>
          {g.hide}
        </Button>
      </div>
      <p className="text-text-muted">{lead}</p>
      <ol className="flex flex-col divide-y divide-border">
        {steps.map((x, i) => (
          <li key={x.key} className="flex items-start gap-3 py-3">
            {x.done ? (
              <CheckCircle2 aria-hidden className="mt-0.5 size-5 shrink-0 text-success" />
            ) : (
              <Circle aria-hidden className="mt-0.5 size-5 shrink-0 text-text-muted" />
            )}
            <div className="min-w-0 flex-1">
              <p
                className={x.done ? 'font-semibold text-text-muted line-through' : 'font-semibold'}
              >
                {`${i + 1}. ${x.title}`}
                {x.done ? <span className="sr-only"> {g.doneWord}</span> : null}
              </p>
              <p className="text-sm text-text-muted">{x.what}</p>
            </div>
            <Button
              variant={x.key === next ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => void navigate({ to: x.to })}
            >
              {g.go}
              <span className="sr-only"> {x.title}</span>
            </Button>
          </li>
        ))}
      </ol>
    </Card>
  );
}
