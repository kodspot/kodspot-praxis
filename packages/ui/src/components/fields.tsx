import { Field } from '@base-ui/react/field';
import { OTPField } from '@base-ui/react/otp-field';
import { Eye, EyeOff, Minus, Plus } from 'lucide-react';
import {
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { cn } from './basics.tsx';

const control =
  'min-h-12 w-full min-w-0 rounded-md border border-border bg-surface-raised px-4 text-base text-text placeholder:text-text-muted/70 transition-shadow focus:border-accent focus:outline-none focus:ring-3 focus:ring-accent/25 aria-invalid:border-danger';

interface FieldProps {
  label: string;
  description?: ReactNode;
  /** Shown as text next to the field, never as colour alone. */
  error?: string | undefined;
  className?: string;
}

export function TextField({
  label,
  description,
  error,
  className,
  ...input
}: Omit<FieldProps, 'label'> & {
  /** Text, or text with a part only screen readers hear (which keeps a short label unique). */
  label: ReactNode;
} & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <Field.Root invalid={!!error} className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <Field.Label className="text-sm font-semibold text-text">{label}</Field.Label>
      <Field.Control className={control} aria-invalid={!!error || undefined} {...input} />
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

/** The phone's own picker: the most usable choice list on a small screen. */
export function SelectField({
  label,
  description,
  error,
  className,
  options,
  ...select
}: FieldProps &
  SelectHTMLAttributes<HTMLSelectElement> & {
    options: { value: string; label: string }[];
  }) {
  return (
    <Field.Root invalid={!!error} className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <Field.Label className="text-sm font-semibold text-text">{label}</Field.Label>
      <Field.Control
        render={
          <select
            className={cn(control, 'appearance-auto pr-3')}
            aria-invalid={!!error || undefined}
            {...select}
          >
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        }
      />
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

export function TextAreaField({
  label,
  description,
  error,
  className,
  mono = true,
  ...area
}: FieldProps &
  TextareaHTMLAttributes<HTMLTextAreaElement> & {
    /** Monospace, for pasted data; off for written text such as a method. */
    mono?: boolean;
  }) {
  return (
    <Field.Root invalid={!!error} className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <Field.Label className="text-sm font-semibold text-text">{label}</Field.Label>
      <Field.Control
        render={
          <textarea
            className={cn(control, 'min-h-40 py-3', mono ? 'font-mono text-sm' : 'leading-relaxed')}
            aria-invalid={!!error || undefined}
            {...area}
          />
        }
      />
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

export function PasswordField(
  props: FieldProps &
    InputHTMLAttributes<HTMLInputElement> & { showLabel?: string; hideLabel?: string },
) {
  const {
    showLabel = 'Show password',
    hideLabel = 'Hide password',
    label,
    description,
    error,
    className,
    ...input
  } = props;
  const [visible, setVisible] = useState(false);
  return (
    <Field.Root invalid={!!error} className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <Field.Label className="text-sm font-semibold text-text">{label}</Field.Label>
      <div className="relative">
        <Field.Control
          className={cn(control, 'pr-12')}
          type={visible ? 'text' : 'password'}
          aria-invalid={!!error || undefined}
          {...input}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? hideLabel : showLabel}
          className="absolute inset-y-0 right-1 my-auto inline-flex size-10 items-center justify-center rounded-pill text-text-muted hover:text-text"
        >
          {visible ? (
            <EyeOff aria-hidden className="size-5" />
          ) : (
            <Eye aria-hidden className="size-5" />
          )}
        </button>
      </div>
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

/** Six digits from an authenticator app. Pastes and SMS-style autofill fill every box. */
export function OtpField({
  label,
  error,
  onComplete,
  disabled,
}: {
  label: string;
  error?: string | undefined;
  onComplete: (code: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-col gap-2">
      <span id="otp-label" className="text-sm font-semibold text-text">
        {label}
      </span>
      <OTPField.Root
        length={6}
        validationType="numeric"
        inputMode="numeric"
        autoComplete="one-time-code"
        aria-labelledby="otp-label"
        disabled={disabled}
        onValueComplete={(code) => onComplete(code)}
        className="flex gap-2"
      >
        {Array.from({ length: 6 }, (_, i) => (
          <OTPField.Input
            key={i}
            className="tabular h-14 w-11 min-w-0 rounded-md border border-border bg-surface-raised text-center font-display text-2xl text-text focus:border-accent focus:outline-none focus:ring-3 focus:ring-accent/25 sm:w-12"
          />
        ))}
      </OTPField.Root>
      {error ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** A number with its unit, as on the paper sheet: 250 g, 1.5 l, 2 nos. */
export function QuantityField({
  label,
  value,
  unit,
  onChange,
  step = 1,
}: {
  label: string;
  value: number;
  unit: string;
  onChange: (value: number) => void;
  step?: number;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-semibold text-text">{label}</span>
      <span className="flex min-h-12 items-center rounded-md border border-border bg-surface-raised focus-within:border-accent focus-within:ring-3 focus-within:ring-accent/25">
        <input
          type="number"
          inputMode="decimal"
          min={0}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="tabular w-full bg-transparent px-4 text-base text-text focus:outline-none"
        />
        <span className="whitespace-nowrap pr-4 text-sm font-semibold text-text-muted">{unit}</span>
      </span>
    </label>
  );
}

/** The pax (servings) stepper on top of every record. Big targets for a thumb in a kitchen. */
export function PaxScaler({
  value,
  onChange,
  label,
  min = 1,
  max = 500,
}: {
  value: number;
  onChange: (value: number) => void;
  label: string;
  min?: number;
  max?: number;
}) {
  const set = (next: number) => onChange(Math.min(max, Math.max(min, next)));
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex items-center gap-1 rounded-pill border border-border bg-surface-raised p-1"
    >
      <button
        type="button"
        aria-label={`${label}: fewer`}
        onClick={() => set(value - 1)}
        disabled={value <= min}
        className="inline-flex size-11 items-center justify-center rounded-pill text-text hover:bg-surface-sunken disabled:opacity-40"
      >
        <Minus aria-hidden className="size-5" />
      </button>
      <output
        aria-live="polite"
        className="tabular min-w-14 text-center font-display text-2xl font-semibold"
      >
        {value}
      </output>
      <button
        type="button"
        aria-label={`${label}: more`}
        onClick={() => set(value + 1)}
        disabled={value >= max}
        className="inline-flex size-11 items-center justify-center rounded-pill bg-accent text-on-accent hover:brightness-105 disabled:opacity-40"
      >
        <Plus aria-hidden className="size-5" />
      </button>
    </div>
  );
}
