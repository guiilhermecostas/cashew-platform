import { describe, expect, it } from 'vitest';
import { ApiError } from '../../lib/api';
import { emptyKeysForm, explain, toRequest, validateKeysForm, type KeysForm } from './acquirerForm';

const SK = 'sk_test_A1b2C3d4E5f6G7h8I9j0K1l2';
const PK = 'pk_test_Q9w8E7r6T5y4U3i2O1p0A9s8';
const WH = 'whsec_Zx8Cv7Bn6Mq5Wd4Er3Ty2Ui1Op0';
const form = (over: Partial<KeysForm> = {}): KeysForm => ({
  ...emptyKeysForm(),
  secretKey: SK,
  publishableKey: PK,
  webhookSecret: WH,
  code: '123456',
  ...over,
});
const live = (over: Partial<KeysForm> = {}) =>
  form({ secretKey: SK.replace('test', 'live'), publishableKey: PK.replace('test', 'live'), confirm: 'LIVE', ...over });

describe('validateKeysForm', () => {
  it('accepts well-formed keys, and keys with spaces around them', () => {
    expect(validateKeysForm('test', form(), { webhookOptional: false })).toEqual({});
    expect(validateKeysForm('test', form({ secretKey: `  ${SK}\n` }), { webhookOptional: false })).toEqual({});
    expect(validateKeysForm('test', form({ secretKey: SK.replace('sk_', 'rk_') }), { webhookOptional: false })).toEqual({});
  });
  it('never lets a test key through in live, or a live key through in test (without echoing it)', () => {
    const e = validateKeysForm('live', live({ secretKey: SK }), { webhookOptional: false });
    expect(e.secretKey).toMatch(/test key/);
    expect(JSON.stringify(e)).not.toContain(SK);
    expect(
      validateKeysForm('test', form({ publishableKey: PK.replace('test', 'live') }), { webhookOptional: false }).publishableKey,
    ).toMatch(/live key/);
  });
  it('flags empty, short, placeholder and malformed values per field', () => {
    const e = validateKeysForm(
      'test',
      form({ secretKey: '', publishableKey: 'pk_test_x', webhookSecret: 'whsec_your_secret_goes_here_1', code: '12' }),
      {
        webhookOptional: false,
      },
    );
    expect(Object.keys(e).sort()).toEqual(['code', 'publishableKey', 'secretKey', 'webhookSecret']);
    expect(e.webhookSecret).toMatch(/placeholder/);
  });
  it('the webhook secret is required for a first setup and optional when replacing', () => {
    expect(validateKeysForm('test', form({ webhookSecret: '' }), { webhookOptional: false }).webhookSecret).toBe(
      'Enter the webhook signing secret',
    );
    expect(validateKeysForm('test', form({ webhookSecret: '' }), { webhookOptional: true })).toEqual({});
  });
  it('live needs the word LIVE, exactly', () => {
    expect(validateKeysForm('live', live(), { webhookOptional: false })).toEqual({});
    for (const confirm of ['', 'live', 'LIVE!', 'yes'])
      expect(validateKeysForm('live', live({ confirm }), { webhookOptional: false }).confirm, confirm).toBe('Type LIVE to confirm');
  });
  it('the code is six digits', () => {
    for (const code of ['', '12345', '1234567', 'abcdef', '12 456'])
      expect(validateKeysForm('test', form({ code }), { webhookOptional: false }).code, code).toBeTruthy();
  });
});

describe('toRequest', () => {
  it('trims, leaves an empty webhook secret out, and adds the live word only for live', () => {
    expect(toRequest('test', form({ secretKey: `${SK} `, webhookSecret: '' }))).toEqual({
      secretKey: SK,
      publishableKey: PK,
      totpCode: '123456',
    });
    expect(toRequest('live', live())).toEqual({
      secretKey: SK.replace('test', 'live'),
      publishableKey: PK.replace('test', 'live'),
      webhookSecret: WH,
      totpCode: '123456',
      confirm: 'LIVE',
    });
  });
});

describe('explain', () => {
  const err = (status: number, code: string, message: string, fields?: Record<string, string>) =>
    new ApiError(status, code as never, message, fields);
  it('a wrong code is a code problem and clears the code', () => {
    expect(explain(err(401, 'mfa_invalid', 'x'))).toMatchObject({
      errors: { code: expect.stringMatching(/not valid/) },
      message: null,
      clearCode: true,
    });
  });
  it('field errors of a validation answer land on their inputs and keep the code', () => {
    expect(explain(err(400, 'validation_error', 'Check', { secretKey: 'Stripe did not accept this key', confirm: 'Type LIVE' }))).toEqual({
      errors: { secretKey: 'Stripe did not accept this key', confirm: 'Type LIVE' },
      message: null,
      clearCode: false,
    });
  });
  it('the lockout, an unreachable provider and anything unknown are shown as messages', () => {
    expect(explain(err(429, 'account_locked', 'Too many failed attempts.'))).toMatchObject({
      message: 'Too many failed attempts.',
      clearCode: true,
    });
    expect(explain(err(503, 'processor_unavailable', 'Stripe could not be reached.'))).toMatchObject({
      message: 'Stripe could not be reached.',
    });
    expect(explain(new Error('boom')).message).toBe('Something went wrong. Please try again.');
  });
});
