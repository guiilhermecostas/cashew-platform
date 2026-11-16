import type { Catalogue } from '../runtime';

/** pt-BR: the dashboard home page. Keys are the English texts of the code. */
const catalogue: Catalogue = {
  'Last {days} days': 'Últimos {days} dias',
  New: 'Novo',
  Approved: 'Aprovados',
  'Available balance': 'Saldo disponível',
  'Could not load balance': 'Não foi possível carregar o saldo',
  'Current balance': 'Saldo atual',
  'Welcome to Cash.ew': 'Bem-vindo ao Cash.ew',
  'You have no payments yet. Create a payment, open its checkout link and pay with a test card to see volume, fees and balances come to life. It is a sandbox, so no real money moves.':
    'Você ainda não tem pagamentos. Crie um pagamento, abra o link de checkout e pague com um cartão de teste para ver volume, taxas e saldos ganharem vida. É um ambiente de testes, então nenhum dinheiro real é movimentado.',
  'There are no payments yet. Test payments are a sandbox, so no real money moves.':
    'Ainda não há pagamentos. Os pagamentos de teste acontecem em um ambiente de testes, então nenhum dinheiro real é movimentado.',
  'Live payments will appear here': 'Os pagamentos de produção aparecerão aqui',
  'Create a payment link or use the API. When customers pay you in live mode, your volume and recent payments show up on this page.':
    'Crie um link de pagamento ou use a API. Quando seus clientes pagarem em modo de produção, seu volume e seus pagamentos recentes aparecerão nesta página.',
  'When customers pay you in live mode, your volume and recent payments show up on this page.':
    'Quando seus clientes pagarem em modo de produção, seu volume e seus pagamentos recentes aparecerão nesta página.',
  'Create payment': 'Criar pagamento',
  'This period': 'Este período',
  'Previous period': 'Período anterior',
  'Approved volume per day in {currency}, last {days} days.': 'Volume aprovado por dia em {currency}, últimos {days} dias.',
  'Total {total}; previous period {previous}.': 'Total de {total}; período anterior: {previous}.',
  Transactions: 'Transações',
  'Data refreshed periodically.': 'Dados atualizados periodicamente.',
  '{method} approval rate': 'Taxa de aprovação de {method}',
  'Payment methods': 'Formas de pagamento',
  'Recent payments': 'Pagamentos recentes',
  'Your latest payments in all currencies.': 'Seus pagamentos mais recentes em todas as moedas.',
  'View all': 'Ver todos',
  'No payments yet.': 'Nenhum pagamento ainda.',
  Dashboard: 'Painel',
  'Hello,': 'Olá,',
  'Show amounts': 'Mostrar valores',
  'Hide amounts': 'Ocultar valores',
  'Track the statistics of your payments.': 'Acompanhe as estatísticas dos seus pagamentos.',
  Currency: 'Moeda',
  'Time range: {period}': 'Período: {period}',
  Welcome: 'Boas-vindas',
  'Your role does not include payment figures or balances. Use the menu to open the pages you have access to.':
    'Sua função não inclui valores de pagamentos nem saldos. Use o menu para abrir as páginas a que você tem acesso.',
  'We could not load your overview': 'Não foi possível carregar sua visão geral',
  '{n} transaction|{n} transactions': '{n} transação|{n} transações',
};
export default catalogue;
