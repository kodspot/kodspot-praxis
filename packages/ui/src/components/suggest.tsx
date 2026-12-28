import { Autocomplete } from '@base-ui/react/autocomplete';
import { Field } from '@base-ui/react/field';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { cn } from './basics.tsx';
import { control, type FieldProps } from './fields.tsx';

export interface Suggested {
  value: string;
  /** A second line that tells two apart, such as when it was last used. */
  note?: string | undefined;
}

/**
 * A line of text with things to choose from: what is offered is only a help, and anything may be
 * typed (Kishan, 28 Dec 2026). For a fixed list use SelectField.
 */
export function SuggestField({
  label,
  description,
  error,
  className,
  value,
  onValueChange,
  onPick,
  options,
  disabled,
  required,
  maxLength,
}: FieldProps & {
  value: string;
  onValueChange: (value: string) => void;
  /** Told when one of the options was chosen, after the text took its value. */
  onPick?: (value: string) => void;
  options: Suggested[];
  disabled?: boolean | undefined;
  required?: boolean | undefined;
  maxLength?: number | undefined;
}) {
  // Opened without typing, the whole list shows, whatever the field already says.
  const [typed, setTyped] = useState(false);
  const [open, setOpen] = useState(false);
  const needle = value.trim().toLowerCase();
  const shown =
    typed && needle ? options.filter((o) => o.value.toLowerCase().includes(needle)) : options;
  // Written in full, there is nothing left to choose, unless choosing it does something more.
  const said = !onPick && typed && shown.length === 1 && shown[0]?.value.toLowerCase() === needle;
  const showing = open && shown.length > 0 && !said;
  return (
    <Field.Root invalid={!!error} className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <Field.Label className="text-sm font-semibold text-text">{label}</Field.Label>
      <Autocomplete.Root
        items={shown}
        mode="none"
        openOnInputClick
        value={value}
        disabled={disabled}
        itemToStringValue={(o: Suggested) => o.value}
        // With nothing to offer it is a plain field: an open list, even an empty one, hides the rest
        // of the page from a screen reader.
        open={showing}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setTyped(false);
        }}
        onValueChange={(next, details) => {
          // Escape closes the list; it never empties what was written.
          if (details.reason === 'escape-key') {
            details.cancel();
            return;
          }
          setTyped(details.reason !== 'item-press');
          onValueChange(next);
          if (details.reason === 'item-press') onPick?.(next);
        }}
      >
        <div className="relative">
          <Autocomplete.Input
            // The customer of one booking is never the browser's to fill in on the next.
            autoComplete="off"
            // Left before there was anything to show: choices that arrive later stay shut.
            onBlur={() => (showing ? undefined : setOpen(false))}
            required={required}
            maxLength={maxLength}
            aria-invalid={!!error || undefined}
            className={cn(control, options.length > 0 && 'pr-11')}
          />
          {options.length > 0 && !disabled ? (
            // A sign only: a click falls through to the field, which opens the list itself.
            <ChevronDown
              aria-hidden
              className="pointer-events-none absolute inset-y-0 right-4 my-auto size-4 text-text-muted"
            />
          ) : null}
        </div>
        <Autocomplete.Portal>
          <Autocomplete.Positioner sideOffset={6} className="z-[60] outline-none">
            <Autocomplete.Popup className="glass max-h-[min(20rem,var(--available-height))] w-(--anchor-width) overflow-y-auto rounded-md border border-border bg-surface-raised p-1 shadow-overlay outline-none">
              <Autocomplete.List>
                {(o: Suggested) => (
                  <Autocomplete.Item
                    key={o.value}
                    value={o}
                    className="flex min-h-11 cursor-pointer flex-col justify-center rounded-sm px-3 py-1.5 text-base text-text outline-none data-highlighted:bg-accent-soft"
                  >
                    <span>{o.value}</span>
                    {o.note ? <span className="text-xs text-text-muted">{o.note}</span> : null}
                  </Autocomplete.Item>
                )}
              </Autocomplete.List>
            </Autocomplete.Popup>
          </Autocomplete.Positioner>
        </Autocomplete.Portal>
      </Autocomplete.Root>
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
