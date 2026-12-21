import { Field } from '@base-ui/react/field';
import { Select } from '@base-ui/react/select';
import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cn } from './basics.tsx';
import { control, type FieldProps } from './fields.tsx';

// Its own module, so the popup and its positioning load only with the screens that have a list.
export function SelectField({
  label,
  description,
  error,
  className,
  options,
  value,
  defaultValue,
  onChange,
  name,
  disabled,
  required,
  placeholder,
}: FieldProps & {
  options: { value: string; label: string }[];
  value?: string | undefined;
  defaultValue?: string | undefined;
  onChange?: ((event: { target: { value: string; name: string } }) => void) | undefined;
  name?: string | undefined;
  disabled?: boolean | undefined;
  required?: boolean | undefined;
  /** Shown while nothing is chosen, as when there is nothing to choose from yet. */
  placeholder?: string | undefined;
}) {
  const items = options.map((o) => ({ value: o.value, label: o.label }));
  const [own, setOwn] = useState(defaultValue);
  const wanted = value ?? own;
  // As the native select did: a list left to itself shows its first item until one is picked,
  // also when its items arrive later; a placeholder, or a value it does not offer, shows none.
  const current = options.some((o) => o.value === wanted)
    ? wanted
    : value === undefined && placeholder === undefined
      ? options[0]?.value
      : undefined;
  // A native select goes back to its default when its form is reset; this one is told.
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const form = trigger.current?.closest('form');
    const reset = () => setOwn(defaultValue);
    form?.addEventListener('reset', reset);
    return () => form?.removeEventListener('reset', reset);
  }, [defaultValue]);
  return (
    <Field.Root
      invalid={!!error}
      className={cn('relative flex min-w-0 flex-col gap-1.5', className)}
    >
      <Field.Label className="text-sm font-semibold text-text">{label}</Field.Label>
      <Select.Root
        items={items}
        value={current ?? null}
        {...(name === undefined ? {} : { name })}
        disabled={disabled || options.length === 0}
        required={required}
        onValueChange={(next) => {
          setOwn(next ?? undefined);
          onChange?.({ target: { value: next ?? '', name: name ?? '' } });
        }}
      >
        <Select.Trigger
          ref={trigger}
          aria-invalid={!!error || undefined}
          className={cn(
            control,
            'flex cursor-pointer items-center justify-between gap-2 text-left data-disabled:cursor-not-allowed data-disabled:opacity-60 data-popup-open:border-accent data-popup-open:ring-3 data-popup-open:ring-accent/25',
          )}
        >
          {/* By its own options: Base UI counts an item whose value is empty as nothing chosen. */}
          <Select.Value
            className={cn(
              'min-w-0 truncate',
              placeholder !== undefined && 'data-placeholder:text-text-muted',
            )}
            placeholder={placeholder ?? ''}
          >
            {(chosen: string | null) =>
              options.find((o) => o.value === chosen)?.label ?? placeholder ?? ''
            }
          </Select.Value>
          <Select.Icon className="shrink-0 text-text-muted">
            <ChevronDown aria-hidden className="size-4" />
          </Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Positioner
            sideOffset={6}
            alignItemWithTrigger={false}
            className="z-[60] outline-none"
          >
            <Select.Popup className="glass max-h-[min(22rem,var(--available-height))] min-w-(--anchor-width) overflow-y-auto rounded-md border border-border bg-surface-raised p-1 shadow-overlay outline-none transition-[opacity,transform] duration-(--duration-2) data-ending-style:opacity-0 data-starting-style:-translate-y-1 data-starting-style:opacity-0">
              <Select.List>
                {items.map((o) => (
                  <Select.Item
                    key={o.value}
                    value={o.value}
                    // For tests that pick by value, as they could with the native select.
                    data-value={o.value}
                    className="flex min-h-11 cursor-pointer items-center gap-2 rounded-sm px-3 py-2 text-base text-text outline-none data-highlighted:bg-accent-soft data-selected:font-semibold"
                  >
                    <Select.ItemText className="min-w-0 flex-1">{o.label}</Select.ItemText>
                    <Select.ItemIndicator className="shrink-0 text-accent-ink">
                      <Check aria-hidden className="size-4" />
                    </Select.ItemIndicator>
                  </Select.Item>
                ))}
              </Select.List>
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
      {description ? (
        <Field.Description className="text-sm text-text-muted">{description}</Field.Description>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
    </Field.Root>
  );
}
