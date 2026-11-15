# Backup, restore and disaster recovery

What holds state, how each piece is backed up, how to restore it, and how to prove it works. Companion of [`../../database/README.md`](../../database/README.md) ("Backup and restore") and [`incident-response.md`](incident-response.md).

## 1. What must survive

| Data                                     | Where                                            | Loss means                                          | Protected by                                                                             |
| ---------------------------------------- | ------------------------------------------------ | --------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Ledger, payments, accounts, audit log    | Supabase PostgreSQL                              | Money records gone: unrecoverable business damage   | Supabase daily backups (+ PITR add-on), own `pg_dump`                                    |
| Encrypted KYC documents                  | Render disk `cashew-data` at `/var/data/uploads` | Users must re-upload; regulatory records lost       | Render daily disk snapshots (single provider, short retention)                           |
| `ENCRYPTION_KEY`, `PASSWORD_PEPPER`      | Render env + password manager                    | Encrypted data unreadable / every password invalid  | Two copies, two people, offline copy (key-rotation.md)                                   |
| Staff accounts and authenticator secrets | Database (`staff_users`)                         | Nobody can sign in to `/admin` (use `admin:create`) | Database backups                                                                         |
| Configuration (env vars, DNS, domains)   | Render, registrar                                | Slow rebuild                                        | `render.yaml` (non-secret part), this runbook, exported env list in the password manager |

**Targets (set them, then test against them).** Suggested: RPO (data you can lose) **5 minutes** for the database (needs PITR) and **24 hours** for documents; RTO (time to be back) **4 hours**.
The free plans have no backups at all: production needs Supabase **Pro** and Render **Starter or higher**.

## 2. Backups to turn on (owner)

1. **Supabase** > Project > **Database > Backups**: confirm daily backups are listed. Add **Point in Time Recovery** (Settings > Add-ons) and choose the longest retention you can afford (the daily plan keeps 7 days).
2. **Own dump, off the platform** (a second provider protects against a Supabase account problem): weekly at least, from your machine with the **admin** role through the **session pooler** (port 5432) or the direct host:
   ```bash
   pg_dump "$DATABASE_ADMIN_URL" --format=custom --no-owner --file cashew-$(date +%F).dump
   age -r <your-age-public-key> -o cashew-$(date +%F).dump.age cashew-$(date +%F).dump && shred -u cashew-$(date +%F).dump   # or gpg --symmetric
   ```
   Store the encrypted file in a bucket with versioning and object lock in another provider/region. The dump contains personal data and encrypted fields: it is as sensitive as production.
3. **Uploads**: Render > service > **Disks** > confirm snapshots are enabled. The disk is also a single point of failure and fills up (1 GB in `render.yaml`): copy it off-site regularly
   (Render **SSH**: `rsync -a <service-ssh-address>:/var/data/uploads/ ./uploads-backup/`, then encrypt the folder; files are already AES-256-GCM encrypted but filenames/account ids are not). Monitor disk usage.
   Longer term move KYC files to object storage (S3 with SSE-KMS, versioning, lifecycle) - listed as an open item in `docs/security.md` section 11.
4. **Keys**: verify both secrets exist in two places. A backup without `ENCRYPTION_KEY` restores unreadable KYC data.
5. Enable **Supabase and Render e-mail alerts** for failed backups / disk usage.

## 3. Restore procedures

**3.1 Database to a point in time (accidental delete, bad migration, logical corruption).**

1. Suspend the Render service (stops writes). Note the target time (UTC) from the audit log / logs.
2. Supabase > Database > Backups > **Restore to a new project** (preferred: keeps the damaged one for forensics) or restore in place. Choose the PITR time or the daily backup.
3. If you used a new project: run `database/app-role.sql` there **only if the role is missing**, set a **new** `cashew_app` password, build the new `DATABASE_URL` (pooler host of the new project, `?sslmode=require`), update Render. Turn the **Data API off** again, re-apply network restrictions and backups in the new project.
4. Check: `/readyz` is ok (`migrations: ok`). Run the audit-chain check ([`incident-response.md`](incident-response.md), section 5). Compare the ledger: `SELECT currency, sum(amount) ...` per account against the last known report.
5. Resume the service. Tell affected merchants about the window of lost activity (events between the restore point and the outage; webhooks delivered in that period may be re-sent by Stripe: payments are idempotent).

**3.2 Database from your own dump.** Create an **empty** database, run `database/app-role.sql` (set the password), then `pg_restore --no-owner --dbname "$NEW_ADMIN_URL" cashew-....dump`. Because `cashew_app` owns nothing, grants and RLS come from the dump; verify with `npm test -w @cashew/backend -- security-model` against the restored schema or by reviewing `\dp` / `\d+ <table>`.

**3.3 Uploads (documents).** Render > Disks > **Snapshots > Restore** (replaces the disk contents with the snapshot) or copy your off-site archive back with `rsync` over SSH. Then reconcile: files restored from time T and a database restored to time T' can disagree.
Reconciliation: list `kyc_documents.storage_key` per `account_id` and compare with `ls /var/data/uploads/<account_id>/`; rows without files -> ask the merchant to re-upload (set the account's KYC back to `in_progress`); files without rows -> delete after review.

**3.4 Total loss of the Render service.** New Blueprint from `render.yaml` (same region as Supabase), enter every secret from the password manager, attach a new disk, restore uploads (3.3), point DNS (custom domain) at the new service, verify `APP_ORIGIN` equals the public origin, run section 5 checks.

**3.5 Loss of the Supabase project.** Restore the latest own dump into a new project (3.2), update `DATABASE_URL` (user `cashew_app.<NEW-project-ref>`), rotate the app password, run the checks.

## 4. Restore drill (do it before launch and every quarter)

1. Restore the latest Supabase backup into a **throw-away** project (not production).
2. Point a local copy at it: `backend/.env` with `DATABASE_URL` of the restored project and the **production** `ENCRYPTION_KEY` / `PASSWORD_PEPPER`; start `npm run dev:backend`.
3. Verify: sign in as a seeded test merchant (password works = pepper right), open an approved KYC in the staff console (details and a document decrypt = encryption key right and uploads present), `verifyChain` is `ok`.
4. Record: date, backup used, time it took, problems, the RPO/RTO you actually achieved. Delete the throw-away project and local files.
   Drills must never use real merchants' data on an unmanaged laptop: use a masked copy, or do the drill on a locked-down machine and wipe it.

## 5. After any restore

- `/readyz` ok; sign-in; a test-mode payment end to end; a webhook delivery; staff sign-in.
- Rotate the `cashew_app` password if the incident involved credentials. Re-check `ADMIN_ALLOWED_IPS`, Data API off, network restrictions, backup schedule on the new project.
- Write down what was lost between the restore point and the outage and notify as incident-response.md section 4 requires.
