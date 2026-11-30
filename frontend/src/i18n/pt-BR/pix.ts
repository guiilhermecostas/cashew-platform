import type { Catalogue } from '../runtime';

/** pt-BR: Pix (ADR-0032), the hosted checkout, the payments list and the payment details. Keys are the English texts of the code. */
const catalogue: Catalogue = {
  // ── hosted checkout ──
  'Secure payment with Pix · Cash.ew': 'Pagamento seguro com Pix · Cash.ew',
  'Pay with Pix': 'Pagar com Pix',
  'Pay with Pix to finish': 'Pague com Pix para concluir',
  'Open your bank app, choose Pix and pay <b>{amount}</b> with the code below. This page updates by itself as soon as we receive the payment.':
    'Abra o app do seu banco, escolha Pix e pague <b>{amount}</b> com o código abaixo. Esta página se atualiza sozinha assim que recebermos o pagamento.',
  '{time} left to pay': 'Faltam {time} para pagar',
  'Pix copy-and-paste code': 'Código Pix copia e cola',
  'Copy Pix code': 'Copiar código Pix',
  'Code copied': 'Código copiado',
  'Pix code copied to clipboard': 'Código Pix copiado para a área de transferência',
  'Could not copy. Select the code above and copy it.': 'Não foi possível copiar. Selecione o código acima e copie.',
  'QR code to pay with Pix': 'QR Code para pagar com Pix',
  'Or scan this QR code with your bank app.': 'Ou leia este QR Code com o app do seu banco.',
  'Do not close this page. If you already paid, wait a few seconds: it confirms by itself.':
    'Não feche esta página. Se você já pagou, aguarde alguns segundos: a confirmação é automática.',
  'The Pix code expired': 'O código Pix expirou',
  '{reason} You can generate a new code.': '{reason} Você pode gerar um novo código.',
  'Enter your details to get a Pix code. You pay it in your bank app, at any time of the day, and we confirm it here within seconds.':
    'Informe seus dados para receber um código Pix. Você paga no app do seu banco, a qualquer hora do dia, e a confirmação chega aqui em segundos.',
  'CPF or CNPJ': 'CPF ou CNPJ',
  'Required to generate the Pix code. It is not kept by Cash.ew.': 'Necessário para gerar o código Pix. Não é guardado pela Cash.ew.',
  'Mobile phone (optional)': 'Celular (opcional)',
  'Pix code not generated': 'Código Pix não gerado',
  'Generating the code': 'Gerando o código',
  'Generate a new code': 'Gerar um novo código',
  'Pay {amount} with Pix': 'Pagar {amount} com Pix',
  'Enter a valid CPF or CNPJ': 'Informe um CPF ou CNPJ válido',
  'Enter a mobile number with area code, e.g. (11) 91234-5678': 'Informe um celular com DDD, ex.: (11) 91234-5678',
  'Check the name': 'Confira o nome',
  'Check the CPF or CNPJ': 'Confira o CPF ou CNPJ',
  'Check the email address': 'Confira o e-mail',
  'Check the mobile number': 'Confira o número de celular',
  'Pix is temporarily unavailable. Please try again in a moment.': 'O Pix está temporariamente indisponível. Tente novamente em instantes.',
  'Too many attempts. Please wait a few minutes and try again.': 'Muitas tentativas. Aguarde alguns minutos e tente novamente.',
  'We could not generate the Pix code. Please try again.': 'Não foi possível gerar o código Pix. Tente novamente.',
  'The Pix code was not paid in time. No money was taken.': 'O código Pix não foi pago a tempo. Nenhum valor foi cobrado.',
  'The Pix code was cancelled and can no longer be paid. No money was taken.':
    'O código Pix foi cancelado e não pode mais ser pago. Nenhum valor foi cobrado.',
  'Pix test documents': 'Documentos de teste do Pix',
  'Copy test document {document}': 'Copiar documento de teste {document}',
  'Any other valid CPF or CNPJ pays after a few seconds.': 'Qualquer outro CPF ou CNPJ válido paga após alguns segundos.',
  // shared with @cashew/shared (simulator and failure reasons)
  'About 5 seconds after the code': 'Cerca de 5 segundos após o código',
  'The customer pays: the payment succeeds': 'O cliente paga: o pagamento é aprovado',
  'Nobody pays: the charge expires': 'Ninguém paga: a cobrança expira',
  'Pays after 5 s, MED after 20 s': 'Paga após 5 s, MED após 20 s',
  'The customer pays, then the bank returns it (MED): a chargeback opens':
    'O cliente paga e depois o banco devolve (MED): abre-se um chargeback',
  'Pix is unavailable: error processor_unavailable (503), nothing is created':
    'O Pix está indisponível: erro processor_unavailable (503), nada é criado',
  'The Pix code was not paid in time.': 'O código Pix não foi pago a tempo.',
  'The Pix code was cancelled and can no longer be paid.': 'O código Pix foi cancelado e não pode mais ser pago.',
  // ── payments list ──
  Pix: 'Pix',
  'Pix status\u0004Pending': 'Pendente',
  'Pix status\u0004Paid': 'Pago',
  'Pix status\u0004Refund requested': 'Estorno solicitado',
  'Pix status\u0004Refunded': 'Estornado',
  'Pix status\u0004MED': 'MED',
  'Pix status\u0004Expired': 'Expirado',
  'Showing {n} Pix charge matching your filters|Showing {n} Pix charges matching your filters':
    'Mostrando {n} cobrança Pix que corresponde aos filtros|Mostrando {n} cobranças Pix que correspondem aos filtros',
  'Showing {n} Pix charge (all)|Showing {n} Pix charges (all)': 'Mostrando {n} cobrança Pix (todas)|Mostrando {n} cobranças Pix (todas)',
  'Showing {n} Pix charge|Showing {n} Pix charges': 'Mostrando {n} cobrança Pix|Mostrando {n} cobranças Pix',
  'Expires {date}': 'Expira em {date}',
  'No Pix charges match your filters': 'Nenhuma cobrança Pix corresponde aos filtros',
  'Try a different status or date range.': 'Tente outro status ou outro período.',
  'Live Pix charges will appear here': 'As cobranças Pix em produção aparecerão aqui',
  'No Pix charges yet': 'Nenhuma cobrança Pix ainda',
  'Create a payment link in BRL or use the API. Every Pix code you generate shows up here, paid or not.':
    'Crie um link de pagamento em BRL ou use a API. Cada código Pix gerado aparece aqui, pago ou não.',
  'Create a payment in BRL and open its checkout link to try Pix. The code shows here as pending until it is paid.':
    'Crie um pagamento em BRL e abra o link do checkout para testar o Pix. O código aparece aqui como pendente até ser pago.',
  'We could not load your Pix charges': 'Não foi possível carregar suas cobranças Pix',
  'We could not load more Pix charges': 'Não foi possível carregar mais cobranças Pix',
  'Pix charges': 'Cobranças Pix',
  'No Pix charges': 'Nenhuma cobrança Pix',
  'Loading more Pix charges': 'Carregando mais cobranças Pix',
  'Pix charges that are pending or expired are not payments yet: they do not count in your balance or reports until they are paid.':
    'Cobranças Pix pendentes ou expiradas ainda não são pagamentos: elas não entram no seu saldo nem nos relatórios até serem pagas.',
  // ── payment details and refund ──
  'Pix status': 'Status do Pix',
  'Refund requested': 'Estorno solicitado',
  'The bank is processing the refund of {amount}. The payment shows as refunded once it is confirmed.':
    'O banco está processando o estorno de {amount}. O pagamento aparece como estornado assim que for confirmado.',
  'The whole amount is being returned to the customer through Pix. It stays in your balance until the bank confirms it.':
    'O valor total está sendo devolvido ao cliente por Pix. Ele continua no seu saldo até o banco confirmar.',
  'Returned by the customer’s bank (MED)': 'Devolvido pelo banco do cliente (MED)',
  'The customer’s bank took this payment back through the MED. A chargeback was opened for it: answer it in Chargebacks. The amount was debited from your balance.':
    'O banco do cliente retomou este pagamento pelo MED. Foi aberto um chargeback para ele: responda em Chargebacks. O valor foi debitado do seu saldo.',
  'Whole amount only. The bank confirms it a few minutes later.': 'Somente o valor total. O banco confirma alguns minutos depois.',
  'Request refund of {amount}': 'Solicitar estorno de {amount}',
  'The full {amount} will be returned to the customer through Pix. The bank processes it and confirms it a few minutes later; until then the payment shows “Refund requested”. A Pix payment can only be refunded in full. The {fee} processing fee is not refunded. This cannot be undone.':
    'O valor total de {amount} será devolvido ao cliente por Pix. O banco processa e confirma alguns minutos depois; até lá o pagamento aparece como “Estorno solicitado”. Um pagamento Pix só pode ser estornado por inteiro. A taxa de processamento de {fee} não é devolvida. Isso não pode ser desfeito.',
  // ── create payment ──
  'In BRL your customers pay with Pix. They pay the amount you entered and you receive it, before fees. The checkout asks for their name and CPF or CNPJ.':
    'Em BRL, seus clientes pagam com Pix. Eles pagam o valor informado e você o recebe, antes das taxas. O checkout pede o nome e o CPF ou CNPJ.',
  'The Pix code is generated when the customer opens the link. It shows in Payments, under Pix, as pending until it is paid, and becomes a payment once it is.':
    'O código Pix é gerado quando o cliente abre o link. Ele aparece em Pagamentos, em Pix, como pendente até ser pago, e vira um pagamento quando for.',
  'On the checkout page, use one of the test CPF numbers listed there: it decides how the payment ends.':
    'Na página do checkout, use um dos CPFs de teste listados lá: ele define como o pagamento termina.',
};
export default catalogue;
