// The way back from a page below a module (a record, an import, one session's attendance) to the
// place it was opened from. A link to a fixed place, not history, so it also works from a link
// opened in a new tab or from a notification.
import { Button } from '@praxis/ui';
import { useNavigate } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';

export function BackLink({
  to,
  label,
  className = 'mb-3 -ml-3',
}: {
  to: string;
  label: string;
  className?: string;
}) {
  const navigate = useNavigate();
  return (
    <Button variant="ghost" className={className} onClick={() => void navigate({ to })}>
      <ArrowLeft aria-hidden className="size-4" />
      {label}
    </Button>
  );
}
