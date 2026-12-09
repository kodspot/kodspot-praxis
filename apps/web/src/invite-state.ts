// What the people list says about a person's last invite email: nothing while it went out well.
// A complaint means it arrived and was marked as spam, which the principal should hear of too.
export function inviteTrouble(status: string | null): 'notDelivered' | 'spam' | null {
  if (status === 'failed' || status === 'bounced') return 'notDelivered';
  return status === 'complained' ? 'spam' : null;
}
