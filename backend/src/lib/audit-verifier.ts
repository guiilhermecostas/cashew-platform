import type { Ctx } from './context.js';
import { esc, shell } from './mail-templates.js';
import type { ChainReport } from './audit.js';

/**
 * Verification of the audit trail as a scheduled job (ADR-0023): `AuditService.verifyChain` was only ever called by tests, so a tampered trail would
 * have gone unnoticed. This runs it at boot and then every day on whichever instance gets there first:
 *  - a LEASE (an instant in `audit_checkpoints`) makes sure only one instance verifies at a time, with no long-lived lock (pooler-safe);
 *  - the walk resumes from the CHECKPOINT (the last row verified), so a daily run costs only the rows added since; once a week it starts again from the
 *    genesis (a checkpoint is a speed-up, not a trust anchor: the application role could move it);
 *  - a good run logs an ANCHOR (the id and hash of the last row) at info level: copy it to the log stream and the head of the chain is pinned outside
 *    the database, so deleting the tail of the trail is detectable too;
 *  - a bad run logs an error with the first broken id, records `audit.chain_broken`, and e-mails every active administrator.
 */
export const VERIFY_EVERY_MS = 24 * 3_600_000;
const FULL_EVERY_MS = 7 * 86_400_000;
const LEASE_MS = 10 * 60_000;

interface Checkpoint {
  last_id: number;
  last_hash: string;
  last_version: number;
  verified_at: string;
  full_verified_at: string | null;
}

export interface VerifyOutcome {
  ran: boolean;
  full: boolean;
  report: ChainReport | null;
}

export async function runAuditVerification(ctx: Ctx, opts: { full?: boolean } = {}): Promise<VerifyOutcome> {
  const now = new Date();
  const iso = now.toISOString();
  await ctx.db.run(
    "INSERT INTO audit_checkpoints (id, last_id, last_hash, last_version, verified_at) VALUES (1, 0, 'genesis', 0, ?) ON CONFLICT (id) DO NOTHING",
    new Date(0).toISOString(),
  );
  const lease = await ctx.db.run(
    'UPDATE audit_checkpoints SET lease_until = ? WHERE id = 1 AND (lease_until IS NULL OR lease_until < ?)',
    new Date(now.getTime() + LEASE_MS).toISOString(),
    iso,
  );
  if (lease.changes !== 1) return { ran: false, full: false, report: null }; // another instance is verifying
  try {
    const cp = (await ctx.db.one<Checkpoint>(
      'SELECT last_id, last_hash, last_version, verified_at, full_verified_at FROM audit_checkpoints WHERE id = 1',
    ))!;
    const fullDue = !cp.full_verified_at || !(now.getTime() - Date.parse(cp.full_verified_at) < FULL_EVERY_MS);
    const full = !!opts.full || fullDue || Number(cp.last_id) === 0;
    const report = await ctx.audit.walk(
      full ? undefined : { id: Number(cp.last_id), hash: cp.last_hash, version: Number(cp.last_version) },
    );
    if (report.ok) {
      if (report.lastId !== null && report.lastHash !== null) {
        const head = await ctx.db.one<{ chain_v: number }>('SELECT chain_v FROM audit_log WHERE id = ?', report.lastId);
        await ctx.db.run(
          'UPDATE audit_checkpoints SET last_id = ?, last_hash = ?, last_version = ?, verified_at = ?, full_verified_at = CASE WHEN ? THEN ? ELSE full_verified_at END WHERE id = 1',
          report.lastId,
          report.lastHash,
          Number(head?.chain_v ?? 1),
          iso,
          full,
          iso,
        );
        ctx.log.info(
          { auditAnchor: { id: report.lastId, hash: report.lastHash, at: iso, checked: report.checked, full } },
          'audit trail verified',
        );
      }
    } else {
      ctx.log.error({ auditBroken: { id: report.brokenAt, reason: report.reason, full } }, 'AUDIT TRAIL INTEGRITY FAILURE');
      await ctx.audit.record('audit.chain_broken', {}, { brokenAt: report.brokenAt ?? null, reason: report.reason ?? null, full });
      await tellAdmins(ctx, report, iso);
    }
    return { ran: true, full, report };
  } finally {
    await ctx.db.run('UPDATE audit_checkpoints SET lease_until = NULL WHERE id = 1');
  }
}

async function tellAdmins(ctx: Ctx, report: ChainReport, at: string): Promise<void> {
  const admins = await ctx.db.all<{ email: string; name: string }>(
    "SELECT email, name FROM staff_users WHERE role = 'admin' AND disabled_at IS NULL",
  );
  const origin = ctx.env.origins[0]!;
  for (const a of admins) {
    const subject = 'URGENT: the Cash.ew audit trail failed its integrity check';
    const detail = `Row ${report.brokenAt ?? '?'}: ${report.reason ?? 'unknown'}. Checked at ${at.replace('T', ' ').replace(/\.\d+Z$/, ' UTC')}.`;
    void ctx.mailer
      .send({
        kind: 'audit_chain_broken',
        to: a.email,
        subject,
        text: `Hi ${a.name},\n\nThe periodic check of the audit trail found a row that does not match the chain. ${detail}\n\nSomebody with direct access to the database may have changed or removed audit records. Treat it as a security incident: see docs/runbooks/incident-response.md.\n\n— Cash.ew`,
        html: shell(
          origin,
          'Audit trail integrity failure',
          `<p style="margin:0 0 12px;font-size:18px;font-weight:600;color:#b91c1c;">Audit trail integrity failure</p><p style="margin:0 0 12px;color:#525252;">Hi ${esc(a.name)}, the periodic check of the audit trail found a row that does not match the chain.</p><p style="margin:0 0 12px;color:#525252;">${esc(detail)}</p><p style="margin:0;color:#525252;">Somebody with direct access to the database may have changed or removed audit records. Treat it as a security incident (docs/runbooks/incident-response.md).</p>`,
        ),
      })
      .catch(() => undefined);
  }
}

/** Runs the verification shortly after boot and then every day. The timers never keep the process alive; a failure to RUN it logs a warning. */
export function startAuditVerifier(ctx: Ctx, opts: { firstRunMs?: number } = {}): () => void {
  const run = () =>
    runAuditVerification(ctx).catch((e) =>
      ctx.log.warn({ err: e instanceof Error ? e.message : 'failed' }, 'audit verification could not run'),
    );
  const first = setTimeout(() => void run(), opts.firstRunMs ?? 90_000);
  const daily = setInterval(() => void run(), VERIFY_EVERY_MS);
  first.unref();
  daily.unref();
  return () => {
    clearTimeout(first);
    clearInterval(daily);
  };
}
