// Strings of blocking and deleting people (J12). DESIGN_SYSTEM.md section 10.
export const rm = {
  title: 'Block or delete',
  lead: 'Blocking signs them out at once and keeps everything. Deleting gives 15 days to change your mind, then removes them from the app.',
  reason: 'Reason',
  reasonHint: 'Kept in the audit log. Do not write the person’s name.',
  block: 'Block',
  unblock: 'Unblock',
  delete: 'Delete account',
  undo: 'Undo the deletion',
  blocked: 'Blocked: signed out everywhere, and cannot sign in.',
  signOut: 'Sign out everywhere',
  signedOut: 'Signed out everywhere. They can sign in again.',
  unblocked: 'Unblocked: they can sign in again.',
  deleted: (when: string) => `They were told, and will be erased on ${when} unless you undo it.`,
  restored: 'The deletion is undone.',
  pending: (when: string) => `To be erased on ${when}.`,
  isBlocked: 'This account is blocked.',
  bulk: {
    select: (name: string) => `Select ${name}`,
    selected: (n: number) => (n === 1 ? '1 selected' : `${n} selected`),
    clear: 'Clear',
    block: 'Block selected',
    delete: 'Delete selected',
    titleBlock: (n: number) => (n === 1 ? 'Block 1 person' : `Block ${n} people`),
    titleDelete: (n: number) => (n === 1 ? 'Delete 1 account' : `Delete ${n} accounts`),
    confirm: (phrase: string) => `Type ${phrase} to confirm`,
    confirmHint: 'More than 5 at once: you also confirm with your passkey or code.',
    go: 'Confirm',
    done: (done: number, skipped: number) =>
      skipped === 0
        ? `Done for ${done}.`
        : `Done for ${done}; ${skipped} skipped (already blocked or deleted).`,
  },
} as const;
