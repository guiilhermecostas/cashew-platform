import type { StaffCredentials } from '../modules/admin/provision.js';

/** Prints the one-time credentials. This is the ONLY time they exist in clear text: nothing is written to a file or a log. */
export function printCredentials(what: 'created' | 'reset', c: StaffCredentials): void {
  console.log(
    [
      '',
      `Staff member ${what}: ${c.email} (${c.role === 'admin' ? 'full access' : c.role})`,
      ...(c.role === 'admin' ? [] : ['  Access             : ' + c.permissions.join(', ')]),
      '',
      '  Temporary password : ' + c.temporaryPassword,
      '  Authenticator key  : ' + c.totpSecret,
      '  Authenticator URI  : ' + c.otpauthUri,
      '',
      'Add the key (or the URI as a QR code) to an authenticator app, then sign in at /admin.',
      'The password must be replaced at the first sign-in. These values are shown ONCE: pass them on over a private channel and clear this terminal.',
      '',
    ].join('\n'),
  );
}
