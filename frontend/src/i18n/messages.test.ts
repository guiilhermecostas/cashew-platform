import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  ACCOUNT_BLOCKED_MESSAGE,
  MBWAY_EUR_ONLY_MESSAGE,
  emailSchema,
  nameSchema,
  passwordSchema,
  totpCodeSchema,
  webhookUrlSchema,
} from '@cashew/shared';
import { ApiError, post } from '../lib/api';
import { mockApi } from '../test/helpers';
import messages from './pt-BR/messages';
import { activate, t, tServer } from './runtime';

/**
 * The texts that come from the SERVER, in Brazilian Portuguese (ADR-0028). `npm run i18n:check-server` guarantees that every message the API can send has an
 * entry; these tests guarantee that the entries themselves are sound and that real messages translate.
 */
afterEach(() => vi.unstubAllGlobals());
const pt = () => activate('pt-BR', [messages]);
const placeholders = (s: string) =>
  [...s.matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1]!)
    .sort()
    .join(',');
/** A sample of the server's message for an entry: each {placeholder} replaced by a value. */
const sample = (key: string) => key.replace(/\{(\w+)\}/g, (_m, name: string) => (name === 'mode' ? 'live' : '7'));

const entries = Object.entries(messages);

describe('the catalogue of server texts', () => {
  it('has the messages of the API and the validation library', () => {
    expect(entries.length).toBeGreaterThan(250);
  });

  it('has no empty translation, and none that brings markup', () => {
    for (const [k, v] of entries) {
      expect(v.trim(), k).not.toBe('');
      expect(v, k).not.toMatch(/<[a-z!/]/i);
    }
  });

  it('keeps the {placeholders} of every entry exactly as the server writes them', () => {
    for (const [k, v] of entries) expect(placeholders(v), k).toBe(placeholders(k));
  });

  it('keeps what must not change: error-code-like words, header names, API field names, paths and the brand', () => {
    for (const [k, v] of entries) {
      for (const term of [
        'Idempotency-Key',
        'paymentMethods',
        'paymentMethod',
        'multipart/form-data',
        'taxId',
        'Cash.ew',
        'MB WAY',
        'NIF',
        'https://',
        'YYYY-MM-DD',
      ])
        if (k.includes(term) && term !== 'YYYY-MM-DD') expect(v, `${term} in ${k}`).toContain(term);
    }
  });

  it('every entry with values matches a message the server would send, and gives ITS translation (no other entry captures it first)', () => {
    pt();
    for (const [k, v] of entries) {
      if (!/\{\w+\}/.test(k)) continue;
      const input = sample(k);
      const expected = v.replace(/\{(\w+)\}/g, (_m, name: string) => (name === 'mode' ? 'live' : '7'));
      expect(tServer(input), k).toBe(expected);
    }
  });

  it('every plain entry is found by its exact text', () => {
    pt();
    for (const [k, v] of entries) if (!/\{\w+\}/.test(k)) expect(tServer(k), k).toBe(v);
  });

  it('the English the server sends is left alone when the screen is English', () => {
    for (const [k] of entries) expect(tServer(sample(k))).toBe(sample(k));
  });

  it('an unknown message, or one that only CONTAINS a known one, stays as the server wrote it', () => {
    pt();
    expect(tServer('A brand new message nobody has translated yet.')).toBe('A brand new message nobody has translated yet.');
    expect(tServer('Oops. Not found. Really.')).toBe('Oops. Not found. Really.');
    expect(tServer('')).toBe('');
  });
});

describe('real messages', () => {
  it('the validation messages of the shared schemas', () => {
    pt();
    const first = (r: { success: boolean; error?: z.ZodError }) => tServer(r.error!.issues[0]!.message);
    expect(first(passwordSchema.safeParse('short'))).toBe('Use pelo menos 12 caracteres');
    expect(first(passwordSchema.safeParse('x'.repeat(200)))).toBe('Use no máximo 128 caracteres');
    expect(first(emailSchema.safeParse('not-an-email'))).toBe('Informe um e-mail válido');
    expect(first(totpCodeSchema.safeParse('12'))).toBe('Informe o código de 6 dígitos');
    expect(first(nameSchema.safeParse('a\u0000b'))).toBe('Caracteres inválidos');
    expect(first(nameSchema.safeParse(''))).toBe('Obrigatório');
    expect(first(webhookUrlSchema.safeParse('http://example.com'))).toBe('A URL deve começar com https://');
  });

  it('the messages the validation library writes when a schema has no text', () => {
    pt();
    const issue = (schema: z.ZodTypeAny, value: unknown) => tServer(schema.safeParse(value).error!.issues[0]!.message);
    expect(issue(z.object({ a: z.string() }), {})).toBe('Obrigatório');
    expect(issue(z.object({ a: z.string() }), { a: 1 })).toBe('Esperado string, recebido number');
    expect(issue(z.string().min(3), 'ab')).toBe('Use pelo menos 3 caractere(s)');
    expect(issue(z.string().max(2), 'abc')).toBe('Use no máximo 2 caractere(s)');
    expect(issue(z.number().min(5), 1)).toBe('O número deve ser maior ou igual a 5');
    expect(issue(z.number().max(5), 9)).toBe('O número deve ser menor ou igual a 5');
    expect(issue(z.number().int(), 1.5)).toBe('Informe um número inteiro');
    expect(issue(z.array(z.string()).min(1), [])).toBe('Informe pelo menos 1 item(ns)');
    expect(issue(z.enum(['a', 'b']), 'c')).toBe("Valor inválido. Esperado 'a' | 'b', recebido 'c'");
    expect(issue(z.object({ a: z.string() }).strict(), { a: 'x', b: 1 })).toBe("Campos não reconhecidos: 'b'");
    expect(issue(z.string().email(), 'x')).toBe('E-mail inválido');
  });

  it('messages the server and the shared package share as constants', () => {
    pt();
    expect(tServer(ACCOUNT_BLOCKED_MESSAGE)).toMatch(/^Esta conta está bloqueada\. Entre em contato com \S+@\S+\.$/);
    expect(tServer(MBWAY_EUR_ONLY_MESSAGE)).toBe('O MB WAY só está disponível em EUR');
  });

  it('messages written by the routes, with values in them', () => {
    pt();
    const cases: [string, string][] = [
      ['Incorrect email or password.', 'E-mail ou senha incorretos.'],
      ['Too many failed attempts. Try again in 15 minutes.', 'Muitas tentativas malsucedidas. Tente novamente em 15 minutos.'],
      ['Too many failed attempts. Try again in 1 minute.', 'Muitas tentativas malsucedidas. Tente novamente em 1 minuto.'],
      ['Please wait 42 seconds before asking for another code.', 'Aguarde 42 segundos antes de pedir outro código.'],
      ['The minimum withdrawal is US$100.00.', 'O saque mínimo é US$100.00.'],
      ['The minimum withdrawal is $100.00', 'O saque mínimo é $100.00'],
      [
        'Your limit is $5,000.00 every 24 hours. You can still withdraw $1,200.00 now.',
        'Seu limite é de $5,000.00 a cada 24 horas. Você ainda pode sacar $1,200.00 agora.',
      ],
      ['You can have at most 5 test webhook endpoints.', 'Você pode ter no máximo 5 endpoints de webhook em modo test.'],
      [
        'You can have at most 20 active API keys. Revoke one first.',
        'Você pode ter no máximo 20 chaves de API ativas. Revogue uma primeiro.',
      ],
      ['Type FULL ACCESS to give full access.', 'Digite FULL ACCESS para conceder acesso total.'],
      ['The refund exceeds the refundable amount ($12.00 remaining).', 'O reembolso excede o valor reembolsável (restam $12.00).'],
      [
        'Too many MB WAY requests for this phone number. Please wait a while and try again.',
        'Muitas solicitações de MB WAY para este número de telefone. Aguarde um pouco e tente novamente.',
      ],
      [
        'Withdrawals are paused until 2026-11-17 10:00 UTC because your password or two-factor authentication changed recently. This protects your money.',
        'Os saques estão pausados até 2026-11-17 10:00 UTC porque sua senha ou sua verificação em duas etapas foi alterada recentemente. Isso protege o seu dinheiro.',
      ],
      [
        'This type of document is not accepted in Brazil. Choose one of the listed documents.',
        'Este tipo de documento não é aceito em Brazil. Escolha um dos documentos listados.',
      ],
      [
        'Your role does not include this. Ask the account owner for access.',
        'Seu perfil não inclui esta ação. Peça acesso ao titular da conta.',
      ],
    ];
    for (const [en, pt] of cases) expect(tServer(en), en).toBe(pt);
  });

  it('messages of the staff API, with values in them', () => {
    pt();
    const cases: [string, string][] = [
      ['Staff member not found.', 'Membro da equipe interna não encontrado.'],
      ['Type RELEASE ALL to lock the reserve for good.', 'Digite RELEASE ALL para bloquear a retenção em definitivo.'],
      [
        'The audience changed: it is 1 account now. Review and confirm again.',
        'O público mudou: agora são 1 conta. Revise e confirme novamente.',
      ],
      [
        'The audience changed: 12 recipients now. Review and confirm again.',
        'O público mudou: agora são 12 destinatários. Revise e confirme novamente.',
      ],
      ['A campaign that is paused cannot be canceled.', 'Uma campanha com status paused não pode ser cancelada.'],
    ];
    for (const [en, ptText] of cases) expect(tServer(en), en).toBe(ptText);
  });

  it('an API error arrives translated with its code and status untouched, the field messages too, and the text typed by the person is never touched', async () => {
    pt();
    mockApi(() => ({
      status: 400,
      body: {
        error: {
          code: 'weak_password',
          message: 'Please check the highlighted fields.',
          fields: { password: 'Use at least 12 characters', note: 'Something only the person knows: Required' },
          requestId: 'req_1',
        },
      },
    }));
    const err = await post('/api/auth/signup/start', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    const e = err as ApiError;
    expect(e.status).toBe(400);
    expect(e.code).toBe('weak_password');
    expect(e.message).toBe('Verifique os campos destacados.');
    expect(e.fields).toEqual({ password: 'Use pelo menos 12 caracteres', note: 'Something only the person knows: Required' });
    expect(e.requestId).toBe('req_1');
  });

  it("the web app's own messages: no connection, an unexpected answer", async () => {
    pt();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))),
    );
    const e = (await post('/api/x', {}).catch((x: unknown) => x)) as ApiError;
    expect(e.code).toBe('network_error');
    expect(e.message).toBe('Não foi possível conectar ao Cash.ew. Verifique sua conexão e tente novamente.');
    expect(t('Sign out')).toBe('Sign out'); // this catalogue is for server texts only: the screens have their own
  });
});
