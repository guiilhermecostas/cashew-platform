import { approveKyc } from '../modules/kyc/service.js';
import { openCtx } from './bootstrap.js';

const email = process.argv[2]?.trim().toLowerCase();
if (!email) {
  console.error('Usage: npm run dev:approve-kyc -- <email>');
  process.exit(1);
}

const { ctx, close } = await openCtx();
const user = await ctx.db.one<{ account_id: string }>('SELECT account_id FROM users WHERE lower(email) = lower(?)', email);
if (!user) {
  console.error(`No user with email ${email}`);
  await close();
  process.exit(1);
}
console.log((await approveKyc(ctx, user.account_id, 'script')) ? `KYC approved for ${email}` : `${email} is already approved`);
await close();
