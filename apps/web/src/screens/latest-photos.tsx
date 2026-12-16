// "Latest from the kitchens" on the staff dashboard (Kishan, 16 Dec 2026): the newest dish photos
// of the batches this person may see, today's first. A photo opens the student's sheet.
import { Card, ErrorState, LoadingList } from '@praxis/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { apiJson } from '../api.ts';
import { dateLabel } from '../dates.ts';
import { t } from '../messages.ts';

interface LatestPhoto {
  id: string;
  recordId: string;
  dish: string;
  student: string;
  urn: string | null;
  batch: string;
  takenAt: string;
}

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
/** "Today 10:42", or the day for an older photo. */
const when = (iso: string) =>
  sameDay(new Date(iso), new Date())
    ? `${t.photos.today} ${time(iso)}`
    : dateLabel(new Date(iso).toLocaleDateString('en-CA'));

export function LatestPhotos() {
  const query = useQuery({
    queryKey: ['photos', 'latest'],
    queryFn: () => apiJson<{ photos: LatestPhoto[] }>('/api/photos/latest'),
    staleTime: 60_000,
  });
  let body;
  if (query.isPending) body = <LoadingList rows={1} label={t.photos.loading} />;
  else if (query.error)
    body = (
      <ErrorState
        title={navigator.onLine ? t.photos.unreachable : t.app.offlineAction}
        onRetry={() => void query.refetch()}
        retryLabel={t.app.retry}
      />
    );
  else if (query.data.photos.length === 0)
    body = <p className="text-sm text-text-muted">{t.photos.empty}</p>;
  else
    body = (
      <ul className="grid grid-cols-3 gap-3 md:grid-cols-4 xl:grid-cols-8">
        {query.data.photos.map((photo, i) => (
          // Six on a phone (two rows of three), eight on a wide screen.
          <li key={photo.id} className={i >= 6 ? 'hidden md:block' : undefined}>
            <Link
              to="/records/$id"
              params={{ id: photo.recordId }}
              className="group flex flex-col gap-1 rounded-md focus-visible:outline-2 focus-visible:outline-accent"
            >
              <img
                src={`/api/media/${photo.id}?size=thumb`}
                alt=""
                loading="lazy"
                className="aspect-square w-full rounded-md border border-border bg-surface-sunken object-cover transition-transform group-hover:scale-[1.02]"
              />
              <span className="truncate text-sm font-semibold">{photo.dish}</span>
              <span className="truncate text-xs text-text-muted">
                {photo.student}
                {photo.urn ? ` · ${photo.urn}` : ''}
              </span>
              <span className="truncate text-xs text-text-muted">
                {photo.batch} · {when(photo.takenAt)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    );
  return (
    <Card className="mb-6 flex flex-col gap-3 p-5" role="region" aria-labelledby="latest-photos">
      <h2 id="latest-photos" className="font-display text-xl font-semibold">
        {t.photos.title}
      </h2>
      {body}
    </Card>
  );
}
