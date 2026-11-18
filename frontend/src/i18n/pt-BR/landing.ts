import type { Catalogue } from '../runtime';

/** pt-BR: the landing page (/welcome). Keys are the English texts of the code. */
const catalogue: Catalogue = {
  'Cash.ew · Accept card and MB WAY payments': 'Cash.ew · Receba pagamentos com cartão e MB WAY',
  'Accept card payments, with Apple Pay and Google Pay, and MB WAY through a hosted checkout and a simple API. Test mode, signed webhooks and payouts in USDT.':
    'Receba pagamentos com cartão, com Apple Pay e Google Pay, e com MB WAY por meio de um checkout hospedado e de uma API simples. Modo de teste, webhooks assinados e saques em USDT.',
  'Payments for your business': 'Pagamentos para o seu negócio',
  'Accept card and MB WAY payments with one integration': 'Receba pagamentos com cartão e MB WAY com uma única integração',
  'Create a payment from your server and send your customer to a hosted checkout that takes cards, with Apple Pay and Google Pay, and MB WAY. You read the result through a simple API or a signed webhook.':
    'Crie o pagamento no seu servidor e envie o cliente para um checkout hospedado que aceita cartões, com Apple Pay e Google Pay, e MB WAY. Você lê o resultado por uma API simples ou por um webhook assinado.',
  'Read the documentation': 'Ler a documentação',
  'Test mode is open as soon as you sign up. Live mode opens after your identity is verified.':
    'O modo de teste fica disponível assim que você cria a conta. O modo de produção é liberado depois que sua identidade for verificada.',
  'How it works': 'Como funciona',
  'Create a payment': 'Crie um pagamento',
  'Your server calls the API with the amount, the currency and your secret key, and gets back the address of a hosted checkout.':
    'Seu servidor chama a API com o valor, a moeda e a sua chave secreta e recebe o endereço de um checkout hospedado.',
  'Send the customer to the checkout': 'Envie o cliente ao checkout',
  'The customer pays by card, Apple Pay or Google Pay, or approves the payment in the MB WAY app. Card details never pass through your server.':
    'O cliente paga com cartão, Apple Pay ou Google Pay, ou aprova o pagamento no app MB WAY. Os dados do cartão nunca passam pelo seu servidor.',
  'Read the verified result': 'Leia o resultado verificado',
  'Ask the API for the status or receive a signed webhook. A payment is final when our servers confirm it, not when the browser returns to your site.':
    'Consulte o status na API ou receba um webhook assinado. O pagamento só vale quando os nossos servidores o confirmam, não quando o navegador volta ao seu site.',
  'Follow the money': 'Acompanhe o dinheiro',
  'See payments, refunds and balances in the dashboard, and withdraw your balance in USDT.':
    'Veja pagamentos, reembolsos e saldos no painel e saque o seu saldo em USDT.',
  'What you get': 'O que você recebe',
  'Hosted checkout': 'Checkout hospedado',
  'One page for cards, with Apple Pay and Google Pay where the customer’s browser and wallet support them.':
    'Uma página para cartões, com Apple Pay e Google Pay onde o navegador e a carteira do cliente permitirem.',
  'MB WAY': 'MB WAY',
  'Customers in Portugal pay in euros by approving the payment in the MB WAY app.':
    'Clientes em Portugal pagam em euros aprovando o pagamento no app MB WAY.',
  'Signed webhooks': 'Webhooks assinados',
  'Every event is signed and sent again when your server does not answer. You choose how many attempts and how long to wait.':
    'Cada evento é assinado e enviado de novo quando o seu servidor não responde. Você escolhe o número de tentativas e o tempo de espera.',
  'Test mode': 'Modo de teste',
  'Try the whole flow with test keys and simulated payments before you go live.':
    'Experimente todo o fluxo com chaves de teste e pagamentos simulados antes de ir para produção.',
  'Payouts in USDT': 'Saques em USDT',
  'Withdraw your balance to a USDT wallet that our staff has reviewed.':
    'Saque o seu saldo para uma carteira USDT que a nossa equipe já analisou.',
  'Team access by role': 'Acesso da equipe por função',
  'Invite colleagues with their own sign-in and give each one only the permissions they need.':
    'Convide colegas com login próprio e dê a cada um só as permissões de que precisa.',
  'Identity verification': 'Verificação de identidade',
  'Live mode opens once your identity has been verified and reviewed by our staff.':
    'O modo de produção é liberado depois que a sua identidade for verificada e analisada pela nossa equipe.',
  'Audit trail': 'Trilha de auditoria',
  'Important actions are recorded under the name of the person who took them, in a log that cannot be edited.':
    'As ações importantes ficam registradas em nome de quem as fez, em um registro que não pode ser editado.',
  'For developers': 'Para desenvolvedores',
  'A REST API with secret keys and idempotent requests. The documentation and three example projects, card, card with Apple Pay and Google Pay, and MB WAY, are open without an account.':
    'Uma API REST com chaves secretas e requisições idempotentes. A documentação e três projetos de exemplo, cartão, cartão com Apple Pay e Google Pay, e MB WAY, estão abertos sem precisar de conta.',
  'Open the example project': 'Abrir o projeto de exemplo',
  'Try a payment in test mode': 'Experimente um pagamento no modo de teste',
  'Create an account and run the whole flow with simulated payments. Nothing is charged in test mode.':
    'Crie uma conta e rode todo o fluxo com pagamentos simulados. Nada é cobrado no modo de teste.',
  Footer: 'Rodapé',
  '© {year} Cash.ew': '© {year} Cash.ew',
};
export default catalogue;
