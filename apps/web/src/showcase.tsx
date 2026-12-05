// The showcase (J11): the professor's card on a reviewed record (pick, caption, remove), and the
// strip on a student's record of the same dish, showing earlier batches' picks.
import { Button, Card, ErrorState, LoadingList, TextField } from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Notice, Problem, useAction } from './action.tsx';
import { ApiError, apiJson } from './api.ts';
import { sc } from './messages-showcase.ts';
import { t } from './messages.ts';

interface PickState {
  eligible: boolean;
  picked: boolean;
  caption: string | null;
  count: number;
  max: number;
}

/** On the review screen: shown only to someone who may pick from this record's batch. */
export function ShowcaseCard({ recordId }: { recordId: string }) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [notice, setNotice] = useState<string>();
  const state = useQuery({
    queryKey: ['showcase', 'record', recordId],
    queryFn: () => apiJson<PickState>(`/api/records/${recordId}/showcase`),
    retry: false,
  });
  const [caption, setCaption] = useState<string>();
  // No right to pick from this batch: the card is not there at all.
  if (state.error instanceof ApiError && (state.error.status === 403 || state.error.status === 404))
    return null;
  let body;
  if (state.error)
    body = (
      <ErrorState
        title={navigator.onLine ? sc.card.unreachable : t.app.offlineAction}
        onRetry={() => void state.refetch()}
        retryLabel={t.app.retry}
      />
    );
  else if (!state.data) body = <LoadingList rows={1} label={sc.card.loading} />;
  else if (!state.data.eligible)
    body = <p className="text-sm text-text-muted">{sc.card.notReviewed}</p>;
  else {
    const data = state.data;
    const value = caption ?? data.caption ?? '';
    const done = async (message: string) => {
      setNotice(message);
      setCaption(undefined);
      await queryClient.invalidateQueries({ queryKey: ['showcase'] });
    };
    body = (
      <>
        <p className="text-sm text-text-muted">{sc.card.count(data.count, data.max)}</p>
        <TextField
          label={sc.card.caption}
          description={sc.card.captionHint}
          value={value}
          maxLength={200}
          error={action.issues.caption}
          onChange={(e) => setCaption(e.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            loading={action.busy}
            disabled={!data.picked && data.count >= data.max}
            onClick={() =>
              void action.run(async () => {
                await apiJson(`/api/records/${recordId}/showcase`, 'POST', {
                  caption: value,
                });
                await done(sc.card.added);
              })
            }
          >
            {data.picked ? sc.card.save : sc.card.add}
          </Button>
          {data.picked ? (
            <Button
              variant="secondary"
              loading={action.busy}
              onClick={() =>
                void action.run(async () => {
                  await apiJson(`/api/records/${recordId}/showcase/remove`, 'POST', {});
                  await done(sc.card.removed);
                })
              }
            >
              {sc.card.remove}
            </Button>
          ) : null}
        </div>
        {!data.picked && data.count >= data.max ? (
          <p className="text-sm text-text-muted">{sc.card.full}</p>
        ) : null}
      </>
    );
  }
  return (
    <Card className="flex flex-col gap-3 p-5">
      <h2 className="font-display text-lg font-semibold">{sc.card.title}</h2>
      <p className="text-sm text-text-muted">{sc.card.lead}</p>
      <Notice>{notice}</Notice>
      <Problem>{action.error}</Problem>
      {body}
    </Card>
  );
}

interface Showcase {
  picks: {
    id: string;
    caption: string | null;
    name: string | null;
    batch: string;
    photos: string[];
  }[];
}

/**
 * On a student's record: earlier batches' best of the same dish (J11.2). Nothing while it loads,
 * when there is nothing to show, or offline: the record comes first.
 */
export function ShowcaseStrip({ dishId }: { dishId: string }) {
  const showcase = useQuery({
    queryKey: ['showcase', 'dish', dishId],
    queryFn: () => apiJson<Showcase>(`/api/dishes/${dishId}/showcase`),
    staleTime: 300_000,
    retry: false,
  });
  const picks = showcase.data?.picks ?? [];
  if (picks.length === 0) return null;
  return (
    <Card className="flex flex-col gap-3 p-5" data-testid="showcase-strip">
      <div>
        <h2 className="font-display text-lg font-semibold">{sc.strip.title}</h2>
        <p className="text-sm text-text-muted">{sc.strip.lead}</p>
      </div>
      {/* Scrolls sideways on a phone: focusable, so a keyboard can scroll it too. */}
      <ul
        tabIndex={0}
        aria-label={sc.strip.title}
        className="flex snap-x gap-3 overflow-x-auto rounded-md pb-1 focus-visible:outline-2 focus-visible:outline-focus-ring"
      >
        {picks.map((pick) => (
          <li key={pick.id} className="flex w-56 shrink-0 snap-start flex-col gap-1">
            {/* The first photo large, any others small beneath it. */}
            <div className="grid grid-cols-3 gap-1">
              {pick.photos.map((photo, i) => (
                <img
                  key={photo}
                  src={`/api/showcase/${pick.id}/photos/${photo}`}
                  alt={sc.strip.photo(i + 1)}
                  loading="lazy"
                  className={
                    i === 0
                      ? 'col-span-3 aspect-[4/3] w-full rounded-md object-cover'
                      : 'aspect-square w-full rounded-sm object-cover'
                  }
                />
              ))}
            </div>
            {pick.caption ? <p className="text-sm font-medium">{pick.caption}</p> : null}
            <p className="text-xs text-text-muted">
              {pick.name ? `${sc.strip.by(pick.name)} · ` : ''}
              {sc.strip.from(pick.batch)}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}
