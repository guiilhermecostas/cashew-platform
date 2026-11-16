import type { Catalogue } from '../runtime';

/** pt-BR: Chargebacks (the page, the answer, the history, the test simulation, the reminder). Keys are the English texts of the code. */
const catalogue: Catalogue = {
  chargebacks: 'chargebacks',
  Chargeback: 'Chargeback',
  Chargebacks: 'Chargebacks',
  'Chargeback ID': 'ID do chargeback',
  'Chargeback summary': 'Resumo dos chargebacks',
  'Sandbox chargebacks. Simulate one from a test payment to try answering it.':
    'Chargebacks de teste. Simule um a partir de um pagamento de teste para experimentar responder.',
  'Payments your customers disputed with their bank. Every chargeback must be answered before its deadline.':
    'Pagamentos que seus clientes contestaram no banco. Todo chargeback precisa ser respondido antes do prazo.',
  'No chargebacks yet': 'Nenhum chargeback ainda',
  'When a customer disputes a payment it appears here and you will be asked to answer it.':
    'Quando um cliente contesta um pagamento, ele aparece aqui e você precisará respondê-lo.',
  'No chargebacks match your filters': 'Nenhum chargeback corresponde aos filtros',
  'Try a different status, reason, amount or date range.': 'Tente outro status, motivo, valor ou período.',
  'No chargebacks': 'Nenhum chargeback',
  '{n} chargeback shown|{n} chargebacks shown': '{n} chargeback exibido|{n} chargebacks exibidos',
  'Loading more chargebacks': 'Carregando mais chargebacks',
  'We could not load your chargebacks': 'Não foi possível carregar seus chargebacks',
  'We could not load this chargeback': 'Não foi possível carregar este chargeback',
  'Chargeback not found': 'Chargeback não encontrado',
  'Open chargeback {id}, {amount}': 'Abrir chargeback {id}, {amount}',
  'View payment': 'Ver pagamento',

  // summary strip and reminder
  'Needs your response': 'Precisa da sua resposta',
  'Under review': 'Em análise',
  Won: 'Ganho',
  Lost: 'Perdido',
  Overdue: 'Atrasado',
  '{n} past its deadline|{n} past their deadline': '{n} fora do prazo|{n} fora do prazo',
  'Next deadline {when}': 'Próximo prazo {when}',
  'Nothing waiting for you': 'Nada aguardando você',
  '{n} chargeback needs your response|{n} chargebacks need your response':
    '{n} chargeback precisa da sua resposta|{n} chargebacks precisam da sua resposta',
  '{n} is past its deadline. You can still answer it; late answers are marked as late.|{n} are past their deadline. You can still answer them; late answers are marked as late.':
    '{n} passou do prazo. Você ainda pode responder; respostas fora do prazo são marcadas como atrasadas.|{n} passaram do prazo. Você ainda pode responder; respostas fora do prazo são marcadas como atrasadas.',
  'The nearest deadline is {when}.': 'O prazo mais próximo é {when}.',
  'Answer now': 'Responder agora',

  // filters
  'Search chargebacks': 'Buscar chargebacks',
  'Search by customer email, payment ID or chargeback ID': 'Busque por e-mail do cliente, ID do pagamento ou ID do chargeback',
  'Filter chargebacks': 'Filtrar chargebacks',
  'All reasons': 'Todos os motivos',
  'Minimum amount': 'Valor mínimo',
  'Maximum amount': 'Valor máximo',
  'The minimum must not be above the maximum': 'O mínimo não pode ser maior que o máximo',
  'Needs response only': 'Somente os que precisam de resposta',
  Opened: 'Aberto em',

  // details
  'The deadline passed': 'O prazo terminou',
  'You can still answer; late answers are marked as late.':
    'Você ainda pode responder; respostas fora do prazo são marcadas como atrasadas.',
  'Decided in your favour. The amount is back in your balance.': 'Decidido a seu favor. O valor voltou ao seu saldo.',
  'Decided against you. The amount stays debited from your balance.': 'Decidido contra você. O valor continua debitado do seu saldo.',
  'Disputed amount': 'Valor contestado',
  'Respond by': 'Responder até',
  Decided: 'Decidido em',
  Source: 'Origem',
  'The disputed amount was taken from your balance when the chargeback opened. If it is decided in your favour it is returned.':
    'O valor contestado foi retirado do seu saldo quando o chargeback foi aberto. Se for decidido a seu favor, ele é devolvido.',
  'The payment': 'O pagamento',
  'Paid on': 'Pago em',
  History: 'Histórico',

  // the answer
  'Your answer': 'Sua resposta',
  Contested: 'Contestado',
  '{who} on {when}': '{who} em {when}',
  'No explanation was given.': 'Nenhuma explicação foi dada.',
  'Update your answer': 'Atualizar sua resposta',
  'This chargeback has not been answered yet. Ask the account owner for access to answer chargebacks.':
    'Este chargeback ainda não foi respondido. Peça ao titular da conta acesso para responder chargebacks.',
  'Ask the account owner for access to answer chargebacks.': 'Peça ao titular da conta acesso para responder chargebacks.',
  'It was decided without an answer from you.': 'Foi decidido sem uma resposta sua.',
  'Contest this chargeback': 'Contestar este chargeback',
  'You believe it is not valid. Explain why: our team reads your answer and uses it with the bank.':
    'Você acredita que ele não é válido. Explique o motivo: nossa equipe lê sua resposta e a usa junto ao banco.',
  'Accept this chargeback': 'Aceitar este chargeback',
  'You agree the customer is right. The amount stays debited from your balance.':
    'Você concorda que o cliente tem razão. O valor continua debitado do seu saldo.',
  'What helps a contest': 'O que ajuda numa contestação',
  'Proof of delivery or of the service provided (tracking number, signed receipt, access logs).':
    'Comprovante de entrega ou do serviço prestado (código de rastreio, recibo assinado, registros de acesso).',
  'Messages with the customer that show they received and accepted the product.':
    'Mensagens com o cliente que mostrem que ele recebeu e aceitou o produto.',
  'Your terms and refund policy, and where the customer agreed to them.':
    'Seus termos e política de reembolso, e onde o cliente concordou com eles.',
  'Proof that the payment was authenticated (for example 3-D Secure) and who made it.':
    'Prova de que o pagamento foi autenticado (por exemplo, 3-D Secure) e de quem o fez.',
  'Earlier payments by the same customer that were never disputed.': 'Pagamentos anteriores do mesmo cliente que nunca foram contestados.',
  Explanation: 'Explicação',
  'Reason (optional)': 'Motivo (opcional)',
  '{count} characters. At least {min}, at most {max}.': '{count} caracteres. No mínimo {min}, no máximo {max}.',
  'At most {max} characters.': 'No máximo {max} caracteres.',
  'Explain why this chargeback should be reversed (at least {n} characters)':
    'Explique por que este chargeback deve ser revertido (pelo menos {n} caracteres)',
  'Send answer': 'Enviar resposta',
  'Accept chargeback': 'Aceitar chargeback',
  'Accept this chargeback?': 'Aceitar este chargeback?',
  'The {amount} stays debited from your balance. You can still change your answer until it is decided.':
    'O valor de {amount} continua debitado do seu saldo. Você ainda pode mudar sua resposta até que ele seja decidido.',
  'Your answer was sent': 'Sua resposta foi enviada',
  'Your answer was updated': 'Sua resposta foi atualizada',
  'Your answer was not sent': 'Sua resposta não foi enviada',
  'We could not send your answer. Please try again.': 'Não foi possível enviar sua resposta. Tente novamente.',

  // simulation (test mode)
  'Simulate a chargeback': 'Simular um chargeback',
  'Test mode only. Creates a chargeback on this test payment so you can try answering it: nothing is real.':
    'Somente no modo de teste. Cria um chargeback neste pagamento de teste para você experimentar responder: nada é real.',
  'Create test chargeback': 'Criar chargeback de teste',
  'Amount (optional)': 'Valor (opcional)',
  'Leave empty to dispute the whole payment ({amount}).': 'Deixe em branco para contestar o pagamento inteiro ({amount}).',
  'The amount is taken from your test balance. Contesting it ends as won (it comes back); accepting it ends as lost.':
    'O valor sai do seu saldo de teste. Contestar termina como ganho (o valor volta); aceitar termina como perdido.',
  'Enter an amount like 12.50': 'Informe um valor como 12.50',
  'The amount cannot be more than the payment ({amount})': 'O valor não pode ser maior que o pagamento ({amount})',
  'Test chargeback created': 'Chargeback de teste criado',
  'Answer it to see how it ends.': 'Responda para ver como termina.',
  'Could not create the chargeback': 'Não foi possível criar o chargeback',
  'We could not create the chargeback. Please try again.': 'Não foi possível criar o chargeback. Tente novamente.',

  // reasons, sources, history (from codes)
  Fraudulent: 'Fraudulento',
  Unrecognized: 'Não reconhecido',
  'Product not received': 'Produto não recebido',
  'Product not as described': 'Produto diferente do descrito',
  'Duplicate charge': 'Cobrança duplicada',
  'Subscription canceled': 'Assinatura cancelada',
  'Credit not processed': 'Crédito não processado',
  General: 'Geral',
  'The cardholder says they did not make or authorise this payment.': 'O titular do cartão diz que não fez nem autorizou este pagamento.',
  'The cardholder does not recognise this charge on their statement.': 'O titular do cartão não reconhece esta cobrança na fatura.',
  'The cardholder says they never received the product or service.': 'O titular do cartão diz que nunca recebeu o produto ou serviço.',
  'The cardholder says what they received was not as described or was defective.':
    'O titular do cartão diz que o que recebeu era diferente do descrito ou estava com defeito.',
  'The cardholder says they were charged more than once for the same purchase.':
    'O titular do cartão diz que foi cobrado mais de uma vez pela mesma compra.',
  'The cardholder says they canceled a subscription and was charged anyway.':
    'O titular do cartão diz que cancelou uma assinatura e foi cobrado mesmo assim.',
  'The cardholder says a refund or credit they were promised never arrived.':
    'O titular do cartão diz que um reembolso ou crédito prometido nunca chegou.',
  'The cardholder disputed this payment without a more specific reason.':
    'O titular do cartão contestou este pagamento sem um motivo mais específico.',
  'Reported by the payment provider': 'Informado pelo provedor de pagamento',
  'Registered by our team': 'Registrado pela nossa equipe',
  'Simulated (test mode)': 'Simulado (modo de teste)',
  'A test chargeback was simulated: {reason}.': 'Um chargeback de teste foi simulado: {reason}.',
  'Our team registered a chargeback: {reason}.': 'Nossa equipe registrou um chargeback: {reason}.',
  'The cardholder’s bank opened a chargeback: {reason}.': 'O banco do titular do cartão abriu um chargeback: {reason}.',
  '{amount} was taken from your balance.': '{amount} foi retirado do seu saldo.',
  'The chargeback was accepted after the deadline.': 'O chargeback foi aceito depois do prazo.',
  'The chargeback was accepted.': 'O chargeback foi aceito.',
  'The chargeback was contested after the deadline.': 'O chargeback foi contestado depois do prazo.',
  'The chargeback was contested.': 'O chargeback foi contestado.',
  'The answer was updated: the chargeback is now accepted.': 'A resposta foi atualizada: o chargeback agora está aceito.',
  'The answer was updated: the chargeback is now contested.': 'A resposta foi atualizada: o chargeback agora está contestado.',
  'Decided in your favour.': 'Decidido a seu favor.',
  'Decided against you.': 'Decidido contra você.',
  'The status changed to {status}.': 'O status mudou para {status}.',
  '{amount} was returned to your balance.': '{amount} voltou ao seu saldo.',
  'Something happened to this chargeback.': 'Algo aconteceu com este chargeback.',

  // notices the platform raises (the text comes from the server: translated where the bell shows it)
  'A payment was disputed': 'Um pagamento foi contestado',
  'A customer opened a chargeback. Open Chargebacks and answer it before the deadline.':
    'Um cliente abriu um chargeback. Abra Chargebacks e responda antes do prazo.',
  'Chargeback won': 'Chargeback ganho',
  'The decision was in your favour and the amount is back in your balance.': 'A decisão foi a seu favor e o valor voltou ao seu saldo.',
  'Chargeback lost': 'Chargeback perdido',
  'The decision was against you and the amount stays debited. Open Chargebacks for the details.':
    'A decisão foi contra você e o valor continua debitado. Abra Chargebacks para ver os detalhes.',
};
export default catalogue;
