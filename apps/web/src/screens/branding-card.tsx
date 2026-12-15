// The principal names the college and adds, replaces or removes its logo (ADR-0030), and sees
// how the installed app's icon looks on an iPhone, on Android and in a browser tab.
import { Button, Card, ErrorState, LoadingList, TextField } from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ImagePlus } from 'lucide-react';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Notice, Problem, useAction, useRecheck } from '../action.tsx';
import { apiJson, field } from '../api.ts';
import { b } from '../messages-branding.ts';
import { t } from '../messages.ts';

interface Branding {
  name: string;
  shortName: string;
  appName: string;
  logo: string | null;
}

const MAX_BYTES = 20 * 1024 * 1024;
/** Under the server's 1 MB request limit, with room for the JSON around it. */
const MAX_UPLOAD_CHARS = 990_000;
const queryKey = ['settings', 'branding'];

/**
 * The logo made small on the device (at most 1024 px) before it is sent, keeping a clear
 * background where the browser can (WebP, else PNG); if that is still too large, as JPEG on
 * white. The server checks and cleans it again either way.
 */
async function logoForUpload(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const draw = canvas.getContext('2d');
  if (!draw) throw new Error('No canvas');
  draw.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const clear = canvas.toDataURL('image/webp', 0.92);
  if (clear.length <= MAX_UPLOAD_CHARS) return clear;
  draw.globalCompositeOperation = 'destination-over';
  draw.fillStyle = '#ffffff';
  draw.fillRect(0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.9);
}

export function BrandingCard() {
  const queryClient = useQueryClient();
  const recheck = useRecheck();
  const names = useAction(recheck);
  const logo = useAction(recheck);
  const [notice, setNotice] = useState<string>();
  const file = useRef<HTMLInputElement>(null);
  const query = useQuery({ queryKey, queryFn: () => apiJson<Branding>('/api/branding') });
  const saved = async (next: Branding, message: string) => {
    queryClient.setQueryData(queryKey, next);
    // The header, the sign-in page and the icons follow at once.
    await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
    setNotice(message);
  };

  function saveNames(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setNotice(undefined);
    void names.run(async () =>
      saved(
        await apiJson<Branding>('/api/branding', 'PUT', {
          name: field(form, 'name'),
          shortName: field(form, 'shortName'),
          appName: field(form, 'appName'),
        }),
        b.saved,
      ),
    );
  }

  function upload(chosen: File) {
    setNotice(undefined);
    if (chosen.size > MAX_BYTES) return logo.setError(b.tooBig);
    void logo.run(async () => {
      const image = await logoForUpload(chosen).catch(() => undefined);
      if (!image) return logo.setError(b.unreadable);
      await saved(await apiJson<Branding>('/api/branding/logo', 'PUT', { image }), b.uploaded);
    });
  }

  const data = query.data;
  // The icons' own version, so a new logo shows here at once.
  const v = data?.logo ?? data?.name ?? '';
  return (
    <Card
      className="flex max-w-xl flex-col gap-4 p-5"
      role="region"
      aria-labelledby="branding-title"
    >
      <div>
        <h2 id="branding-title" className="font-display text-lg font-semibold">
          {b.title}
        </h2>
        <p className="text-sm text-text-muted">{b.lead}</p>
      </div>
      <Notice>{notice}</Notice>
      {query.error ? (
        <ErrorState
          title={navigator.onLine ? b.unreachable : t.app.offlineAction}
          onRetry={() => void query.refetch()}
          retryLabel={t.app.retry}
        />
      ) : !data ? (
        <LoadingList rows={3} label={b.loading} />
      ) : (
        <>
          <form onSubmit={saveNames} className="flex flex-col gap-4" noValidate>
            <TextField
              label={b.name}
              name="name"
              defaultValue={data.name}
              description={b.nameHint}
              error={names.issues.name}
            />
            <TextField
              label={b.shortName}
              name="shortName"
              defaultValue={data.shortName}
              description={b.shortNameHint}
              error={names.issues.shortName}
            />
            <TextField
              label={b.appName}
              name="appName"
              defaultValue={data.appName}
              description={b.appNameHint}
              error={names.issues.appName}
            />
            <Problem>{names.error}</Problem>
            <Button type="submit" variant="secondary" loading={names.busy} className="w-fit">
              {b.save}
            </Button>
          </form>

          <section className="flex flex-col gap-3 border-t border-border pt-4">
            <h3 className="font-semibold">{b.logo}</h3>
            <p className="text-sm text-text-muted">{b.logoHint}</p>
            {data.logo ? (
              <img
                src={`/api/brand/logo?v=${data.logo}`}
                alt={b.logo}
                className="h-24 w-fit max-w-full rounded-md border border-border bg-white object-contain p-2"
              />
            ) : (
              <p className="text-sm text-text-muted">{b.noLogo}</p>
            )}
            <input
              ref={file}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(event) => {
                const chosen = event.target.files?.[0];
                event.target.value = '';
                if (chosen) upload(chosen);
              }}
            />
            <Problem>{logo.error ?? logo.issues.image}</Problem>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" loading={logo.busy} onClick={() => file.current?.click()}>
                <ImagePlus aria-hidden className="size-4" />
                {data.logo ? b.replace : b.upload}
              </Button>
              {data.logo ? (
                <Button
                  variant="ghost"
                  disabled={logo.busy}
                  onClick={() =>
                    void logo.run(async () =>
                      saved(
                        await apiJson<Branding>('/api/branding/logo/remove', 'POST'),
                        b.removed,
                      ),
                    )
                  }
                >
                  {b.remove}
                </Button>
              ) : null}
            </div>
          </section>

          <section className="flex flex-col gap-3 border-t border-border pt-4">
            <h3 className="font-semibold">{b.previews}</h3>
            <div className="flex flex-wrap items-end gap-6">
              <Preview label={b.iphone} name={data.shortName}>
                {/* iOS rounds the full-bleed icon itself. */}
                <img
                  src={`/api/icon/apple-180.png?v=${v}`}
                  alt=""
                  className="size-16 rounded-[22%]"
                />
              </Preview>
              <Preview label={b.android} name={data.shortName}>
                {/* Android launchers cut the maskable icon to their own shape, often a circle. */}
                <img
                  src={`/api/icon/maskable-512.png?v=${v}`}
                  alt=""
                  className="size-16 rounded-full"
                />
              </Preview>
              <Preview label={b.browser} name={data.appName}>
                <span className="flex h-9 items-center gap-2 rounded-t-md border border-b-0 border-border bg-surface-sunken px-3">
                  <img src={`/api/icon/favicon-32.png?v=${v}`} alt="" className="size-4" />
                  <span className="max-w-28 truncate text-xs">{data.appName}</span>
                </span>
              </Preview>
            </div>
          </section>
        </>
      )}
      {recheck.sheet}
    </Card>
  );
}

function Preview({ label, name, children }: { label: string; name: string; children: ReactNode }) {
  return (
    <figure className="flex flex-col items-center gap-1">
      {children}
      <span className="max-w-20 truncate text-center text-xs">{name}</span>
      <figcaption className="text-xs text-text-muted">{label}</figcaption>
    </figure>
  );
}
