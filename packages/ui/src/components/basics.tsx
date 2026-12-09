import { cva, type VariantProps } from 'class-variance-authority';
import { clsx, type ClassValue } from 'clsx';
import { LoaderCircle } from 'lucide-react';
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';
import { twMerge } from 'tailwind-merge';

export function cn(...classes: ClassValue[]): string {
  return twMerge(clsx(classes));
}

export const button = cva(
  'inline-flex min-h-11 select-none items-center justify-center gap-2 rounded-pill px-5 font-semibold transition-[transform,background-color,box-shadow,opacity] duration-(--duration-2) ease-(--ease-standard) active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        primary: 'bg-accent text-on-accent shadow-raised hover:brightness-105',
        secondary: 'border border-border bg-surface-raised text-text hover:bg-surface-sunken',
        ghost: 'text-text hover:bg-surface-sunken',
        danger: 'bg-danger text-on-danger hover:brightness-105',
      },
      size: {
        sm: 'min-h-9 px-4 text-sm',
        md: 'text-[15px]',
        lg: 'min-h-13 px-7 text-base',
      },
      wide: { true: 'w-full' },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof button> {
  loading?: boolean;
}

export function Button({
  className,
  variant,
  size,
  wide,
  loading,
  children,
  disabled,
  ...props
}: ButtonProps) {
  return (
    <button
      type="button"
      className={cn(button({ variant, size, wide }), className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : null}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex size-11 items-center justify-center rounded-pill text-text transition-colors hover:bg-surface-sunken active:scale-95',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('rounded-lg border border-border bg-surface-raised shadow-raised', className)}
      {...props}
    />
  );
}

const badge = cva(
  'inline-flex items-center gap-1.5 rounded-pill px-2.5 py-0.5 text-xs font-semibold',
  {
    variants: {
      tone: {
        neutral: 'bg-surface-sunken text-text-muted',
        accent: 'bg-accent-soft text-accent-ink',
        success: 'bg-success-soft text-success',
        warning: 'bg-warning-soft text-warning',
        danger: 'bg-danger-soft text-danger',
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
);

export function Badge({
  tone,
  className,
  ...props
}: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badge>) {
  return <span className={cn(badge({ tone }), className)} {...props} />;
}

const STATUS_TONE: Record<string, VariantProps<typeof badge>['tone']> = {
  draft: 'neutral',
  open: 'accent',
  submitted: 'accent',
  reviewed: 'success',
  signed_off: 'success',
  present: 'success',
  late: 'warning',
  absent: 'danger',
  closed: 'neutral',
};

/** A record, session or attendance status, with a dot so colour is never the only signal. */
export function StatusPill({ status, label }: { status: string; label: string }) {
  return (
    <Badge tone={STATUS_TONE[status] ?? 'neutral'}>
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {label}
    </Badge>
  );
}

/** A person's picture: their photo, else their avatar (an emoji), else their initials. Always
 * decoration: the person's name is next to it, or in the control's own name. */
export function Avatar({
  name,
  emoji,
  src,
  className,
}: {
  name: string;
  emoji?: string | null;
  src?: string | null;
  className?: string;
}) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-accent-soft font-display text-sm font-semibold text-accent-ink',
        className,
      )}
    >
      {src ? (
        // Lazy: a list of 200 people asks only for the photos on screen.
        <img src={src} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
      ) : emoji ? (
        <span className="text-[1.35em] leading-none">{emoji}</span>
      ) : (
        initials
      )}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('block animate-pulse rounded-md bg-surface-sunken', className)}
    />
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <span role="status" className="inline-flex items-center gap-2 text-text-muted">
      <LoaderCircle aria-hidden className="size-5 animate-spin" />
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function Heading({
  level = 1,
  className,
  children,
}: {
  level?: 1 | 2 | 3;
  className?: string;
  children: ReactNode;
}) {
  const Tag = `h${level}` as const;
  const size = { 1: 'text-3xl sm:text-4xl', 2: 'text-2xl', 3: 'text-lg' }[level];
  return (
    <Tag className={cn('font-display font-semibold tracking-tight text-text', size, className)}>
      {children}
    </Tag>
  );
}
