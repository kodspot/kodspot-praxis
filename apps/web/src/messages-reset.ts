// Words for a forgotten password (J1.10). Their own file, so they load with those screens only.
export const rs = {
  forgot: {
    title: 'Forgot your password?',
    lead: 'Type the email your college gave you. We will send a link to choose a new password.',
    submit: 'Send the link',
    sent: (email: string) =>
      `If ${email} has an account here, a link is on its way. It works once, for 1 hour. If it does not arrive, look in your spam folder.`,
    back: 'Back to sign in',
  },
  reset: {
    title: 'Choose a new password',
    lead: 'Use at least 12 characters; a short sentence works well. You will be signed out everywhere.',
    missing: 'This page needs the link from your email. Ask for a new one if it has expired.',
    submit: 'Save password',
    invalid: 'This link has expired or was already used. Ask for a new one.',
    again: 'Ask for a new link',
    doneTitle: 'Password saved',
    done: 'Your new password is saved, and every other sign-in has ended. Sign in with it now.',
    signIn: 'Sign in',
  },
};
