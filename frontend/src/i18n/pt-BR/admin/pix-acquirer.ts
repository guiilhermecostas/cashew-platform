import type { Catalogue } from '../../runtime';

/** pt-BR: the staff console, the Pix credentials card of the Acquirer page. Keys are the English texts of the code. */
const catalogue: Catalogue = {
  'Pix payments in Brazil (BRL). Test mode uses the built-in simulator; only live needs credentials.':
    'Pagamentos Pix no Brasil (BRL). O modo de teste usa o simulador integrado; só a produção precisa de credenciais.',
  'We could not load the Pix settings': 'Não foi possível carregar as configurações do Pix',
  'Pix live credentials': 'Credenciais do Pix em produção',
  'They were stored with another encryption key. Live Pix is refused until they are entered again.':
    'Elas foram armazenadas com outra chave de criptografia. O Pix em produção é recusado até que sejam informadas novamente.',
  'Live Pix is off': 'Pix em produção desativado',
  'Add the credentials to accept real Pix payments. Until then, live requests answer “payments unavailable”; test mode is not affected.':
    'Adicione as credenciais para aceitar pagamentos reais com Pix. Até lá, as solicitações em produção respondem “pagamentos indisponíveis”; o modo de teste não é afetado.',
  'Authorization key': 'Chave de autorização',
  'Store code': 'Código da loja',
  'Replace Pix credentials': 'Substituir credenciais do Pix',
  'Configure Pix credentials': 'Configurar credenciais do Pix',
  'The payment partner accepted them. They apply to new live Pix payments now.':
    'O parceiro de pagamento as aceitou. Elas valem agora para novos pagamentos Pix em produção.',
  'Nothing else to register: the address that reports each payment is generated for every charge.':
    'Não há mais nada a cadastrar: o endereço que informa cada pagamento é gerado para cada cobrança.',
  'Pix has no test environment at the partner: test mode uses Cash.ew’s built-in simulator. Changes apply to new live payments immediately.':
    'O Pix não tem ambiente de teste no parceiro: o modo de teste usa o simulador integrado da Cash.ew. As alterações valem imediatamente para novos pagamentos em produção.',
  'Pix credentials removed': 'Credenciais do Pix removidas',
  'Remove the Pix credentials?': 'Remover as credenciais do Pix?',
  'Live Pix payments are refused until credentials are added again. Payments already made are not changed; charges already started are checked again once credentials exist. Test mode keeps working.':
    'Os pagamentos Pix em produção são recusados até que as credenciais sejam adicionadas novamente. Os pagamentos já feitos não são alterados; as cobranças já iniciadas são verificadas de novo quando houver credenciais. O modo de teste continua funcionando.',
  'Before the first live payment': 'Antes do primeiro pagamento em produção',
  'The payment partner may only accept requests from allowed IP addresses: ask it to allow this server’s outbound address. There is nothing to register for notifications: the address that reports each payment is generated for every charge.':
    'O parceiro de pagamento pode aceitar pedidos apenas de endereços IP autorizados: peça a ele que autorize o endereço de saída deste servidor. Não há nada a cadastrar para notificações: o endereço que informa cada pagamento é gerado para cada cobrança.',
};
export default catalogue;
