// The share composer (J9.1, J9.2): a student makes a picture of their own dish (photo, design,
// platform, name or not), sees exactly what will be shared, writes their words, and shares. The
// picture is made before the tap, so the phone's share sheet can open inside it, as browsers
// require. Where the browser cannot share files, the picture is saved and the caption copied.
import {
  buildCaption,
  SHARE_PLATFORM_KEYS,
  SHARE_PLATFORMS,
  SHARE_TEMPLATES,
  type SharePlatform,
  type ShareTemplate,
} from '@praxis/shared';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingList,
  NoPermissionState,
  PageHeader,
  SelectField,
  Switch,
  TextAreaField,
} from '@praxis/ui';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { Notice, Problem, useAction } from '../action.tsx';
import { ApiError, apiJson, type Bootstrap, type Me } from '../api.ts';
import { sh } from '../messages-sharing.ts';
import { t } from '../messages.ts';
import { useOnline } from '../online.ts';
import { BackLink } from '../back-link.tsx';
import { Shell } from '../shell.tsx';

interface ShareFacts {
  record: { id: string; dish: string; date: string };
  block: string | null;
  message: string | null;
  photos: { id: string }[];
  collegeShown: boolean;
  nameAllowed: boolean;
  hashtags: string[];
  available: boolean;
}
interface Choice {
  photoId: string;
  template: ShareTemplate;
  platform: SharePlatform;
  withName: boolean;
}

export default function ShareScreen({ data, me, id }: { data: Bootstrap; me: Me; id: string }) {
  const online = useOnline();
  const facts = useQuery({
    queryKey: ['share', id],
    queryFn: () => apiJson<ShareFacts>(`/api/records/${id}/share`),
  });
  let body;
  if (facts.error instanceof ApiError && facts.error.status === 403)
    body = <NoPermissionState title={sh.noPermission} />;
  else if (facts.error instanceof ApiError && facts.error.status === 404)
    body = <EmptyState title={sh.notFound} />;
  else if (!online) body = <ErrorState title={sh.offline} />;
  else if (facts.error)
    body = (
      <ErrorState
        title={sh.unreachable}
        onRetry={() => void facts.refetch()}
        retryLabel={t.app.retry}
      />
    );
  else if (!facts.data) body = <LoadingList rows={3} label={sh.loading} />;
  else if (!facts.data.available) body = <EmptyState title={sh.unavailable} />;
  else if (facts.data.block) body = <Locked facts={facts.data} />;
  else body = <Composer facts={facts.data} />;
  return (
    <Shell data={data} me={me} active="home">
      <BackLink to={`/records/${id}`} label={sh.back} />
      <PageHeader eyebrow={facts.data?.record.dish} title={sh.title}>
        {sh.lead}
      </PageHeader>
      {body}
    </Shell>
  );
}

/** Why it cannot be shared yet (J9.3, J9.4), and the way forward where there is one. */
function Locked({ facts }: { facts: ShareFacts }) {
  const navigate = useNavigate();
  return (
    <EmptyState title={sh.lockedTitle}>
      <p>{facts.message}</p>
      {facts.block === 'consent' ? (
        <Button className="mt-3" onClick={() => void navigate({ to: '/privacy' })}>
          {sh.privacy}
        </Button>
      ) : null}
    </EmptyState>
  );
}

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'dish';

function Composer({ facts }: { facts: ShareFacts }) {
  const action = useAction();
  const [choice, setChoice] = useState<Choice>({
    photoId: facts.photos[0]?.id ?? '',
    template: 'mise',
    platform: 'instagram_feed',
    withName: false,
  });
  const [text, setText] = useState('');
  const [done, setDone] = useState<string>();
  const rules = SHARE_PLATFORMS[choice.platform];
  const caption = buildCaption(choice.platform, text, facts.hashtags);
  // The picture for the current choice, made by the server: exactly what will be shared.
  const card = useQuery({
    queryKey: ['share-card', facts.record.id, choice],
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/records/${facts.record.id}/share/card`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(choice),
        signal,
      });
      if (!response.ok) throw new ApiError(response.status, 'card', sh.previewFailed);
      return response.blob();
    },
    staleTime: Infinity,
    gcTime: 60_000,
    // A whole class opening the composer at once fills the server's short line (503): wait and
    // try again a couple of times before showing the error. Anything else is shown at once.
    retry: (count, error) => error instanceof ApiError && error.status === 503 && count < 3,
    retryDelay: (count) => 1500 * (count + 1),
  });
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!card.data) return undefined;
    const made = URL.createObjectURL(card.data);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [card.data]);
  const set = (change: Partial<Choice>) => {
    setDone(undefined);
    setChoice((c) => ({ ...c, ...change }));
  };

  async function share(blob: Blob) {
    const file = new File([blob], `${slug(facts.record.dish)}-${choice.platform}.jpg`, {
      type: 'image/jpeg',
    });
    // The caption first, inside the tap: many apps drop text that comes with a picture.
    await navigator.clipboard?.writeText(caption.caption).catch(() => undefined);
    let method: 'native' | 'download';
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], text: caption.caption });
      } catch (error) {
        // Closed without sharing: nothing to log.
        if (error instanceof DOMException && error.name === 'AbortError') return;
        throw error;
      }
      method = 'native';
    } else {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
      method = 'download';
    }
    await apiJson(`/api/records/${facts.record.id}/share/log`, 'POST', {
      platform: choice.platform,
      template: choice.template,
      method,
      withName: choice.withName,
    });
    setDone(method === 'native' ? sh.shared : `${sh.saved} ${rules.tip}`);
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-start">
      <Card className="flex flex-col gap-4 p-5">
        <fieldset className="flex flex-col gap-2">
          <legend className="font-medium">{sh.photo}</legend>
          <div className="flex flex-wrap gap-2">
            {facts.photos.map((p, i) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={choice.photoId === p.id}
                className="size-20 overflow-hidden rounded-md border-2 border-transparent aria-pressed:border-accent"
                onClick={() => set({ photoId: p.id })}
              >
                <img
                  src={`/api/media/${p.id}`}
                  alt={sh.photoAlt(i + 1)}
                  className="size-full object-cover"
                />
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset className="flex flex-col gap-2">
          <legend className="font-medium">{sh.design}</legend>
          <div className="flex flex-wrap gap-2">
            {SHARE_TEMPLATES.map((key) => (
              <Button
                key={key}
                variant={choice.template === key ? 'primary' : 'secondary'}
                aria-pressed={choice.template === key}
                onClick={() => set({ template: key })}
              >
                {sh.designs[key] ?? key}
              </Button>
            ))}
          </div>
        </fieldset>
        <SelectField
          label={sh.platform}
          value={choice.platform}
          onChange={(e) => {
            const next = SHARE_PLATFORM_KEYS.find((k) => k === e.target.value);
            if (next) set({ platform: next });
          }}
          options={SHARE_PLATFORM_KEYS.map((key) => ({
            value: key,
            label: SHARE_PLATFORMS[key].name,
          }))}
        />
        {facts.nameAllowed ? (
          <Switch
            label={sh.withName}
            checked={choice.withName}
            onCheckedChange={(withName) => set({ withName })}
          />
        ) : (
          <p className="text-sm text-text-muted">{sh.nameNotAllowed}</p>
        )}
        <p className="text-sm text-text-muted">
          {facts.collegeShown ? sh.collegeNamed : sh.collegeNotNamed}
        </p>
        <TextAreaField
          mono={false}
          label={sh.text}
          description={sh.textHint}
          value={text}
          rows={3}
          maxLength={rules.maxChars}
          onChange={(e) => {
            setDone(undefined);
            setText(e.target.value);
          }}
        />
        <div className="flex flex-col gap-1">
          <p className="font-medium">{sh.caption}</p>
          <p
            className="whitespace-pre-wrap rounded-md bg-surface-sunken p-3 text-sm"
            data-testid="caption"
          >
            {caption.caption}
          </p>
          <p className="text-sm text-text-muted" aria-live="polite">
            {sh.counts(caption.length, rules.maxChars, caption.hashtags, rules.maxHashtags)}
          </p>
          {caption.trimmed ? <p className="text-sm text-warning">{sh.trimmed}</p> : null}
          {caption.tooManyHashtags ? (
            <p className="text-sm text-danger">{sh.tooManyHashtags(rules.maxHashtags)}</p>
          ) : null}
        </div>
      </Card>
      <Card className="flex flex-col items-center gap-3 p-5 lg:sticky lg:top-4">
        <p className="self-start font-medium">{sh.preview}</p>
        {card.error ? (
          <ErrorState
            title={sh.previewFailed}
            onRetry={() => void card.refetch()}
            retryLabel={sh.tryAgain}
          />
        ) : !url || card.isFetching ? (
          <LoadingList rows={3} label={sh.previewing} />
        ) : (
          <img
            src={url}
            alt={sh.preview}
            className="w-full max-w-sm rounded-md shadow-sm"
            data-testid="share-preview"
          />
        )}
        <Problem>{action.error}</Problem>
        <Notice>{done}</Notice>
        <p className="text-sm text-text-muted">{rules.tip}</p>
        <Button
          wide
          size="lg"
          disabled={!card.data || card.isFetching || caption.tooManyHashtags}
          loading={action.busy}
          onClick={() => {
            if (card.data) {
              const blob = card.data;
              void action.run(() => share(blob));
            }
          }}
        >
          {sh.share}
        </Button>
      </Card>
    </div>
  );
}
