// Words for the security screen. Their own file, so they load with that screen only; the step-up
// words the sign-in screens need stay in messages.ts.
export const sec = {
  title: 'Secure your account',
  staffLead:
    'Staff accounts need a second step. Choose one: a passkey uses your fingerprint or face, or use an authenticator app.',
  studentLead:
    'Add a passkey to sign in with your fingerprint or face instead of typing a password.',
  addPasskey: 'Add a passkey',
  passkeyAdded: 'Passkey added. Next time, sign in with your fingerprint or face.',
  passkeyFailed:
    'The passkey was not added. Try again, and confirm with your fingerprint, face or screen lock when asked.',
  // On a phone only: the installed app, or a page inside an email app, may not be able to add one.
  elsewhere:
    'Still not working? Open this link in Chrome or Safari, sign in there and add the passkey:',
  copyLink: 'Copy the link',
  passkeyOrApp: 'Or use an authenticator app below.',
  reauth: 'For your security, sign out and sign in again before changing these settings.',
  useApp: 'Use an authenticator app',
  confirmPassword: 'Your password',
  wrongPassword: 'That password is not right. Type the password you sign in with.',
  appFailed: 'The authenticator app could not be set up. Try again.',
  showQr: 'Show the code to scan',
  scan: 'You need Google Authenticator, Microsoft Authenticator or a similar app. On this phone, tap Open in authenticator app. On a computer, scan the code with your phone. Then type the 6-digit code the app shows.',
  openApp: 'Open in authenticator app',
  qrLabel: 'Code to scan with an authenticator app',
  manual: 'Or type this key into the app:',
  copyKey: 'Copy key',
  backupTitle: 'Save your backup codes',
  backupLead:
    'Each code works once if you lose your phone. Keep them somewhere safe, not on this phone only.',
  copy: 'Copy codes',
  copied: 'Copied',
  done: 'Done',
  appAdded: 'Authenticator app added. When asked, type the 6-digit code it shows.',
  appOn: 'Authenticator app is set up.',
  passkeys: 'Your passkeys',
  passkeyName: 'Passkey',
  addedOn: 'Added',
  noPasskeys: 'No passkey yet.',
  remove: 'Remove',
  removeFailed: 'The passkey was not removed. Try again.',
  sessions: 'Where you are signed in',
  thisDevice: 'This device',
  lastActive: 'Last used',
  signOutOthers: 'Sign out everywhere else',
  signOutOne: (device: string) => `Sign out ${device}`,
  signOutShort: 'Sign out',
};
