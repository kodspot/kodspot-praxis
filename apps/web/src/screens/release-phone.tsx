// Releasing a student's attendance phone (J6.4), from the roster or the person's sheet.
import { Button, Sheet, TextField } from '@praxis/ui';
import { useState } from 'react';
import { Problem, useAction } from '../action.tsx';
import { apiJson } from '../api.ts';
import { at } from '../messages-attendance.ts';

/** Releases a student's phone, with a reason, so they can set up a new one (J6.4). */
export function Release({
  student,
  onClose,
}: {
  student: { id: string; name: string };
  onClose: () => void;
}) {
  const action = useAction();
  const [reason, setReason] = useState('');
  const [done, setDone] = useState<string>();
  return (
    <Sheet
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={at.window.releaseTitle(student.name)}
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-text-muted">{at.window.releaseLead}</p>
        <Problem>{action.error}</Problem>
        {done ? (
          <p role="status">{done}</p>
        ) : (
          <>
            <TextField
              label={at.window.reason}
              description={at.window.reasonHint}
              value={reason}
              maxLength={500}
              error={action.issues.reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <Button
              wide
              loading={action.busy}
              disabled={reason.trim().length < 3}
              onClick={() =>
                void action.run(async () => {
                  const { released } = await apiJson<{ released: boolean }>(
                    `/api/people/${student.id}/device/release`,
                    'POST',
                    { reason },
                  );
                  setDone(released ? at.window.released : at.window.notBound);
                })
              }
            >
              {at.window.release}
            </Button>
          </>
        )}
      </div>
    </Sheet>
  );
}
