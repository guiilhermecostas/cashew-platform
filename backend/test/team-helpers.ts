import { authenticator } from 'otplib';
import { expect } from 'vitest';
import { hashPassword } from '../src/lib/password.js';
import { newId } from '../src/lib/ids.js';
import {
  Client,
  enableMfa,
  freshTotp,
  lastMailLink,
  signedUp,
  signupBody,
  tokenFrom,
  uniqueEmail,
  verifyEmail,
  type TestCtx,
} from './helpers.js';

/** The owner of a fresh account: signed in, e-mail verified, two-step verification on (a team cannot be managed without it). */
export async function teamOwner(t: TestCtx) {
  const u = await signedUp(t);
  await verifyEmail(t, u.email);
  const secret = await enableMfa(u.c, u.password);
  return { ...u, secret, accountId: u.session.account.id as string, userId: u.session.user.id as string };
}
export type TeamOwner = Awaited<ReturnType<typeof teamOwner>>;

export const PASSWORD = 'invitee-horse-battery-staple-9';
export const PHONE = signupBody().phone as string;

/** A fresh authenticator code of a signed-in person (replay protection is moved back first, like the other helpers). */
export const codeOf = (t: TestCtx, p: { email: string; secret: string }) => freshTotp(t, p.email, p.secret);

/** POST /api/team/invites as `who` with a fresh code. */
export async function invite(t: TestCtx, who: TeamOwner | TestMember, permissions: string[], over: Record<string, unknown> = {}) {
  const email = (over.email as string | undefined) ?? uniqueEmail();
  const r = await who.c.post('/api/team/invites', { email, permissions, totpCode: await codeOf(t, who), ...over });
  return { r, email };
}

export const anon = (t: TestCtx) => new Client(t.app);
export const tokenOfInvite = async (t: TestCtx, email: string) => tokenFrom(await lastMailLink(t, email));

/** Opens the link, enrols, accepts: the whole invitee side. */
export async function acceptInvite(
  t: TestCtx,
  token: string,
  over: { firstName?: string; lastName?: string; password?: string; code?: string; phone?: string; acceptTerms?: boolean } = {},
) {
  const s = await anon(t).post('/api/auth/team-invite/start', { token });
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  const secret = s.body.enrolment.secret as string;
  const r = await anon(t).post('/api/auth/team-invite/accept', {
    token,
    firstName: over.firstName ?? 'Rita',
    lastName: over.lastName ?? 'Almeida',
    phone: over.phone ?? PHONE,
    password: over.password ?? PASSWORD,
    code: over.code ?? authenticator.generate(secret),
    acceptTerms: over.acceptTerms ?? true,
  });
  return { start: s, accept: r, secret };
}

export interface TestMember {
  c: Client;
  email: string;
  password: string;
  secret: string;
  userId: string;
}

/** Signs a member in through the real two-step sign-in. */
export async function signIn(
  t: TestCtx,
  email: string,
  secret: string,
  password = PASSWORD,
): Promise<{ c: Client; status: number; body: Awaited<ReturnType<Client['post']>>['body'] }> {
  const c = new Client(t.app);
  const l = await c.post('/api/auth/login', { email, password });
  if (l.status !== 200 || l.body.status !== 'mfa_required') return { c, status: l.status, body: l.body };
  const m = await c.post('/api/auth/login/mfa', { challengeId: l.body.challengeId, code: await freshTotp(t, email, secret) });
  return { c, status: m.status, body: m.body };
}

/** The whole path: the owner invites, the invitee accepts, signs in. */
export async function joinTeam(
  t: TestCtx,
  owner: TeamOwner | TestMember,
  permissions: string[],
  over: { email?: string; confirmFullAccess?: string } = {},
): Promise<TestMember> {
  const { r, email } = await invite(t, owner, permissions, over);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const { accept, secret } = await acceptInvite(t, await tokenOfInvite(t, email));
  expect(accept.status, JSON.stringify(accept.body)).toBe(201);
  const s = await signIn(t, email, secret);
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  return { c: s.c, email, password: PASSWORD, secret, userId: s.body.session.user.id };
}

/** A member created straight in the database (fast: for matrices that need many of them). Signed in, with no authenticator. */
export async function directMember(
  t: TestCtx,
  accountId: string,
  role: 'admin' | 'member',
  permissions: string[],
): Promise<{ c: Client; email: string; userId: string }> {
  const email = uniqueEmail();
  const id = newId('usr');
  const now = new Date().toISOString();
  await t.admin.run(
    `INSERT INTO users (id, account_id, email, first_name, last_name, phone, password_hash, password_changed_at, email_verified_at, team_role, team_permissions, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id,
    accountId,
    email,
    'Dana',
    'Direct',
    PHONE,
    await hashPassword(t.env.peppers, PASSWORD),
    now,
    now,
    role,
    JSON.stringify(permissions),
    now,
    now,
  );
  const c = new Client(t.app);
  const l = await c.post('/api/auth/login', { email, password: PASSWORD });
  expect(l.status, JSON.stringify(l.body)).toBe(200);
  return { c, email, userId: id };
}
