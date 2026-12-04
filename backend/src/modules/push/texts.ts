import type { PushLang } from '@cashew/shared';

/**
 * What a sale notification says. English first, as asked:
 *
 *   New transaction!
 *   You received $10.00!
 *
 * The amount is written the way the person's language writes money (symbol and decimals: `R$ 10,00`, `€10.00`). The server decides the words, so they
 * cannot be chosen by a request.
 */
const LOCALE: Record<PushLang, string> = { en: 'en-US', 'pt-BR': 'pt-BR' };

const TEXT: Record<PushLang, { title: string; body: (amount: string) => string; testTitle: string; testBody: string }> = {
  en: {
    title: 'New transaction!',
    body: (amount) => `You received ${amount}!`,
    testTitle: 'Notifications are on',
    testBody: 'You will be told about every paid sale on this device.',
  },
  'pt-BR': {
    title: 'Nova transação!',
    body: (amount) => `Você recebeu ${amount}!`,
    testTitle: 'Notificações ativadas',
    testBody: 'Você será avisado de cada venda paga neste aparelho.',
  },
};

/** Minor units (cents) of USD, EUR or BRL as money: `$10.00`, `R$ 10,00`. */
export function formatMoney(amount: number, currency: string, lang: PushLang): string {
  return new Intl.NumberFormat(LOCALE[lang], { style: 'currency', currency }).format(amount / 100);
}

export interface PushPayload {
  title: string;
  body: string;
  /** Where a tap on the notification goes (a path of this site). */
  url: string;
  /** Messages with the same tag replace each other on the phone: one per sale. */
  tag: string;
}

export function salePayload(o: { lang: PushLang; amount: number; currency: string; paymentId: string; url: string }): PushPayload {
  const t = TEXT[o.lang];
  return { title: t.title, body: t.body(formatMoney(o.amount, o.currency, o.lang)), url: o.url, tag: `sale:${o.paymentId}` };
}

export function testPayload(lang: PushLang, url: string): PushPayload {
  const t = TEXT[lang];
  return { title: t.testTitle, body: t.testBody, url, tag: 'test' };
}
