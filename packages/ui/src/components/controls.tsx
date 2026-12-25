import { Dialog } from '@base-ui/react/dialog';
import { Switch as BaseSwitch } from '@base-ui/react/switch';
import { Tabs as BaseTabs } from '@base-ui/react/tabs';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn, IconButton } from './basics.tsx';

/** A bottom sheet on a phone, a centred dialog on a laptop. */
export function Sheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  closeLabel = 'Close',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  closeLabel?: string;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/40 transition-opacity duration-(--duration-3) data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Dialog.Popup className="glass fixed inset-x-0 bottom-0 z-50 flex max-h-[88dvh] flex-col overflow-hidden rounded-t-lg border border-border bg-surface-raised shadow-overlay transition-transform duration-(--duration-4) ease-(--ease-standard) data-ending-style:translate-y-full data-starting-style:translate-y-full sm:inset-auto sm:left-1/2 sm:top-1/2 sm:w-[min(32rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-lg sm:data-ending-style:translate-y-[-45%] sm:data-ending-style:opacity-0 sm:data-starting-style:translate-y-[-45%] sm:data-starting-style:opacity-0">
          {/* The title and close button stay put; only the content below scrolls (Kishan, 9 Dec 2026). */}
          <div className="flex shrink-0 items-start gap-3 px-6 pb-2 pt-6">
            <div className="flex-1">
              <Dialog.Title className="font-display text-xl font-semibold">{title}</Dialog.Title>
              {description ? (
                <Dialog.Description className="mt-1 text-text-muted">
                  {description}
                </Dialog.Description>
              ) : null}
            </div>
            <Dialog.Close render={<IconButton label={closeLabel} />}>
              <X aria-hidden className="size-5" />
            </Dialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 pt-2">{children}</div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Tabs({
  items,
  value,
  onValueChange,
  className,
}: {
  /** keepMounted: a hidden panel keeps what was typed in it (a form left unsaved). */
  items: { value: string; label: string; content: ReactNode; keepMounted?: boolean }[];
  value: string;
  onValueChange: (value: string) => void;
  className?: string;
}) {
  return (
    <BaseTabs.Root
      value={value}
      onValueChange={(v) => onValueChange(String(v))}
      className={className}
    >
      <BaseTabs.List className="relative inline-flex max-w-full overflow-x-auto rounded-pill border border-border bg-surface-sunken p-1">
        {items.map((item) => (
          <BaseTabs.Tab
            key={item.value}
            value={item.value}
            className="relative z-10 min-h-10 shrink-0 whitespace-nowrap rounded-pill px-4 text-sm font-semibold text-text-muted transition-colors data-active:text-text"
          >
            {item.label}
          </BaseTabs.Tab>
        ))}
        <BaseTabs.Indicator className="absolute left-(--active-tab-left) top-1 h-[calc(100%-0.5rem)] w-(--active-tab-width) rounded-pill bg-surface-raised shadow-raised transition-[left,width] duration-(--duration-3) ease-(--ease-standard)" />
      </BaseTabs.List>
      {items.map((item) => (
        <BaseTabs.Panel
          key={item.value}
          value={item.value}
          keepMounted={item.keepMounted ?? false}
          className="mt-5"
        >
          {item.content}
        </BaseTabs.Panel>
      ))}
    </BaseTabs.Root>
  );
}

export function Switch({
  label,
  checked,
  onCheckedChange,
}: {
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4">
      <span className="font-medium">{label}</span>
      <BaseSwitch.Root
        checked={checked}
        onCheckedChange={onCheckedChange}
        className={cn(
          'relative inline-flex h-7 w-12 shrink-0 items-center rounded-pill border border-border bg-surface-sunken p-0.5 transition-colors data-checked:border-accent data-checked:bg-accent',
        )}
      >
        <BaseSwitch.Thumb className="size-5.5 rounded-full bg-surface-raised shadow-raised transition-transform duration-(--duration-2) data-checked:translate-x-5" />
      </BaseSwitch.Root>
    </label>
  );
}
