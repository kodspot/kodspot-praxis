// The principal's set-up of the stores (Phase 21b; Kishan, 21 Dec 2026): on or off, the stores,
// who manages each, and which labs take their ingredients from it. Turning it on makes the main
// store, so a college with one store sets up nothing else.
import {
  Badge,
  Button,
  Card,
  ErrorState,
  LoadingList,
  SelectField,
  Sheet,
  Switch,
  TextField,
} from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Notice, Problem, useAction, useRecheck } from '../action.tsx';
import { ApiError, apiJson } from '../api.ts';
import { st } from '../messages-stores.ts';
import { t } from '../messages.ts';

interface Store {
  id: string;
  name: string;
  isDefault: boolean;
  status: string;
  labs: { id: string; name: string }[];
  managers?: { id: string; name: string }[];
}
interface Named {
  id: string;
  name: string;
}
const c = st.card;

export function StoresCard() {
  const queryClient = useQueryClient();
  const action = useAction();
  const [name, setName] = useState('');
  const [open, setOpen] = useState<Store>();
  const [notice, setNotice] = useState<string>();
  const stores = useQuery({
    queryKey: ['stores'],
    queryFn: () => apiJson<{ enabled: boolean; stores: Store[] }>('/api/stores'),
  });
  const settings = useQuery({
    queryKey: ['settings', 'stores'],
    queryFn: () => apiJson<{ enabled: boolean; defaultRate: string }>('/api/settings/stores'),
  });
  const saveSettings = (change: { enabled?: boolean; defaultRate?: string }) =>
    void action.run(async () => {
      // Only what was changed: the rate choice is never sent on a guess.
      await apiJson('/api/settings/stores', 'PUT', {
        enabled: change.enabled ?? stores.data?.enabled ?? false,
        ...(change.defaultRate === undefined ? {} : { defaultRate: change.defaultRate }),
      });
      await Promise.all([
        refresh(),
        queryClient.invalidateQueries({ queryKey: ['settings', 'stores'] }),
      ]);
    });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['stores'] });
  return (
    <Card className="flex max-w-xl flex-col gap-4 p-5">
      <h2 className="font-display text-xl font-semibold">{c.title}</h2>
      <p className="text-sm text-text-muted">{c.lead}</p>
      <Notice>{notice}</Notice>
      <Problem>{action.error}</Problem>
      {stores.error ? (
        <ErrorState
          title={navigator.onLine ? c.unreachable : t.app.offlineAction}
          onRetry={() => void stores.refetch()}
          retryLabel={t.app.retry}
        />
      ) : !stores.data ? (
        <LoadingList rows={2} label={c.loading} />
      ) : (
        <>
          <div>
            <Switch
              label={c.enabled}
              checked={stores.data.enabled}
              onCheckedChange={(enabled) => saveSettings({ enabled })}
            />
            <p className="text-sm text-text-muted">{c.enabledHint}</p>
          </div>
          {stores.data.enabled && settings.data ? (
            <div>
              <SelectField
                label={c.defaultRate}
                value={settings.data.defaultRate}
                onChange={(e) => saveSettings({ defaultRate: e.target.value })}
                options={['catalogue', 'store', 'none'].map((value) => ({
                  value,
                  label: c.rates[value] ?? value,
                }))}
              />
              <p className="mt-1 text-sm text-text-muted">{c.defaultRateHint}</p>
            </div>
          ) : null}
          {stores.data.enabled ? (
            <>
              <ul className="flex flex-col divide-y divide-border">
                {stores.data.stores.map((store) => (
                  <li
                    key={store.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="flex flex-wrap items-center gap-2 font-semibold">
                        {store.name}
                        {store.isDefault ? <Badge tone="neutral">{c.main}</Badge> : null}
                        {store.status === 'archived' ? (
                          <Badge tone="neutral">{c.archived}</Badge>
                        ) : null}
                      </span>
                      <span className="text-sm text-text-muted">
                        {[
                          c.managedBy((store.managers ?? []).map((m) => m.name)),
                          store.isDefault ? c.mainHint : c.labsOf(store.labs.map((l) => l.name)),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    <Button
                      variant="secondary"
                      aria-label={c.setUpOf(store.name)}
                      onClick={() => setOpen(store)}
                    >
                      {c.setUp}
                    </Button>
                  </li>
                ))}
              </ul>
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void action.run(async () => {
                    await apiJson('/api/stores', 'POST', { name });
                    setName('');
                    await refresh();
                  });
                }}
              >
                <TextField
                  className="min-w-48 flex-1"
                  label={c.newName}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  error={action.issues.name}
                />
                <Button
                  type="submit"
                  variant="secondary"
                  loading={action.busy}
                  disabled={!name.trim()}
                >
                  {c.add}
                </Button>
              </form>
            </>
          ) : null}
        </>
      )}
      {open && stores.data ? (
        <StoreSheet
          // The latest copy: after a refused save, the next one is made over what is there now.
          store={stores.data.stores.find((s) => s.id === open.id) ?? open}
          all={stores.data.stores}
          onClose={() => setOpen(undefined)}
          onSaved={async (text) => {
            setOpen(undefined);
            setNotice(text);
            await refresh();
          }}
        />
      ) : null}
    </Card>
  );
}

const toggle = (set: Set<string>, id: string, on: boolean) => {
  const next = new Set(set);
  if (on) next.add(id);
  else next.delete(id);
  return next;
};

/** One store: its name, its managers and its labs, saved together. */
function StoreSheet({
  store,
  all,
  onClose,
  onSaved,
}: {
  store: Store;
  all: Store[];
  onClose: () => void;
  onSaved: (notice: string) => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const recheck = useRecheck();
  const action = useAction(recheck);
  const [name, setName] = useState(store.name);
  const [managers, setManagers] = useState(() => new Set((store.managers ?? []).map((m) => m.id)));
  const [labs, setLabs] = useState(() => new Set(store.labs.map((l) => l.id)));
  // The managers and labs as this sheet read them (audit A64): a refetch of the list while it is
  // open does not move them, so a change someone made meanwhile is refused, never undone unseen.
  const [base, setBase] = useState(() => ({
    managers: (store.managers ?? []).map((m) => m.id),
    labs: store.labs.map((l) => l.id),
  }));
  const candidates = useQuery({
    queryKey: ['stores', 'candidates'],
    queryFn: () => apiJson<(Named & { email: string })[]>('/api/stores/candidates'),
  });
  const allLabs = useQuery({
    queryKey: ['labs', 'active'],
    queryFn: () => apiJson<Named[]>('/api/labs'),
    enabled: !store.isDefault,
  });
  const active = store.status === 'active';
  // Which other store a lab uses now, so moving it here is a choice made knowingly.
  const elsewhere = new Map(
    all.filter((s) => s.id !== store.id).flatMap((s) => s.labs.map((l) => [l.id, s.name] as const)),
  );
  const save = () =>
    void action.run(async () => {
      if (name.trim() !== store.name)
        await apiJson(`/api/stores/${store.id}`, 'PATCH', { name: name.trim() });
      const before = new Set(base.managers);
      if (before.size !== managers.size || [...managers].some((id) => !before.has(id)))
        try {
          // The list as read: one changed meanwhile is refused, never undone unseen (audit A64).
          await apiJson(`/api/stores/${store.id}/managers`, 'PUT', {
            userIds: [...managers],
            was: [...before],
          });
        } catch (failure) {
          if (failure instanceof ApiError && failure.code === 'stale') {
            await queryClient.invalidateQueries({ queryKey: ['stores'] });
            // Told, the next save is made over what is there now.
            const now = queryClient
              .getQueryData<{ stores: Store[] }>(['stores'])
              ?.stores.find((s) => s.id === store.id);
            if (now)
              setBase({
                managers: (now.managers ?? []).map((m) => m.id),
                labs: now.labs.map((l) => l.id),
              });
          }
          throw failure;
        }
      const had = new Set(base.labs);
      for (const id of labs)
        if (!had.has(id)) await apiJson(`/api/labs/${id}/store`, 'PUT', { storeId: store.id });
      for (const id of had)
        if (!labs.has(id)) await apiJson(`/api/labs/${id}/store`, 'PUT', { storeId: null });
      await onSaved(c.saved(name.trim()));
    });
  const archive = (archived: boolean) =>
    void action.run(async () => {
      await apiJson(`/api/stores/${store.id}`, 'PATCH', { archived });
      await onSaved(c.saved(store.name));
    });
  return (
    <Sheet
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={c.setUpOf(store.name)}
      description={c.sheetLead}
    >
      <div className="flex flex-col gap-5">
        <Problem>{action.error}</Problem>
        {active ? (
          <>
            <TextField
              label={c.name}
              value={name}
              onChange={(e) => setName(e.target.value)}
              error={action.issues.name}
            />
            <section className="flex flex-col gap-1">
              <h3 className="font-semibold">{c.managers}</h3>
              <p className="text-sm text-text-muted">{c.managersLead}</p>
              {candidates.error ? (
                <ErrorState
                  title={c.unreachable}
                  onRetry={() => void candidates.refetch()}
                  retryLabel={t.app.retry}
                />
              ) : !candidates.data ? (
                <LoadingList rows={1} label={c.loading} />
              ) : candidates.data.length === 0 && (store.managers ?? []).length === 0 ? (
                <p className="text-sm text-text-muted">{c.noCandidates}</p>
              ) : (
                <>
                  {candidates.data.map((x) => (
                    <Switch
                      key={x.id}
                      label={`${x.name} · ${x.email}`}
                      checked={managers.has(x.id)}
                      onCheckedChange={(on) => setManagers((set) => toggle(set, x.id, on))}
                    />
                  ))}
                  {/* Still on the store but no longer allowed to keep stores (blocked, or their
                      permission ended): shown so they can be taken off (review, 21 Dec 2026). */}
                  {(store.managers ?? [])
                    .filter((m) => !candidates.data.some((x) => x.id === m.id))
                    .map((m) => (
                      <Switch
                        key={m.id}
                        label={c.noLonger(m.name)}
                        checked={managers.has(m.id)}
                        onCheckedChange={(on) => setManagers((set) => toggle(set, m.id, on))}
                      />
                    ))}
                </>
              )}
            </section>
            {store.isDefault ? null : (
              <section className="flex flex-col gap-1">
                <h3 className="font-semibold">{c.labs}</h3>
                <p className="text-sm text-text-muted">{c.labsLead}</p>
                {allLabs.error ? (
                  <ErrorState
                    title={c.unreachable}
                    onRetry={() => void allLabs.refetch()}
                    retryLabel={t.app.retry}
                  />
                ) : !allLabs.data ? (
                  <LoadingList rows={1} label={c.loading} />
                ) : allLabs.data.length === 0 ? (
                  <p className="text-sm text-text-muted">{c.noLabs}</p>
                ) : (
                  allLabs.data.map((lab) => (
                    <Switch
                      key={lab.id}
                      label={
                        elsewhere.has(lab.id) && !labs.has(lab.id)
                          ? `${lab.name} (${c.usesOther(elsewhere.get(lab.id) ?? '')})`
                          : lab.name
                      }
                      checked={labs.has(lab.id)}
                      onCheckedChange={(on) => setLabs((set) => toggle(set, lab.id, on))}
                    />
                  ))
                )}
              </section>
            )}
            <div className="flex flex-wrap gap-2">
              <Button loading={action.busy} disabled={!name.trim()} onClick={save}>
                {c.save}
              </Button>
              <Button variant="ghost" onClick={onClose}>
                {c.cancel}
              </Button>
            </div>
            {store.isDefault ? null : (
              <div className="flex flex-col gap-1 border-t border-border pt-4">
                <p className="text-sm text-text-muted">{c.archiveNote}</p>
                <div>
                  <Button variant="ghost" disabled={action.busy} onClick={() => archive(true)}>
                    {c.archive}
                  </Button>
                </div>
              </div>
            )}
          </>
        ) : (
          <div>
            <Button loading={action.busy} onClick={() => archive(false)}>
              {c.restore}
            </Button>
          </div>
        )}
      </div>
      {recheck.sheet}
    </Sheet>
  );
}
