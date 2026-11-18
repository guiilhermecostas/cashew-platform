import type { Catalogue } from '../../runtime';

/** pt-BR: the staff console, area "pricing" (fees and the payment partner). Keys are the English texts of the code. */
const catalogue: Catalogue = {
  'Replace {label} live keys': 'Substituir chaves de produção da {label}',
  'Replace {label} test keys': 'Substituir chaves de teste da {label}',
  'Configure {label} live keys': 'Configurar chaves de produção da {label}',
  'Configure {label} test keys': 'Configurar chaves de teste da {label}',
  '{label} confirmed these live keys for the account <b>{account}</b>. They apply to new payments now.':
    'A {label} confirmou estas chaves de produção para a conta <b>{account}</b>. Elas valem para novos pagamentos agora.',
  '{label} confirmed these test keys for the account <b>{account}</b>. They apply to new payments now.':
    'A {label} confirmou estas chaves de teste para a conta <b>{account}</b>. Elas valem para novos pagamentos agora.',
  '{label} confirmed these live keys (the account id is not visible to this key). They apply to new payments now.':
    'A {label} confirmou estas chaves de produção (o id da conta não é visível para esta chave). Elas valem para novos pagamentos agora.',
  '{label} confirmed these test keys (the account id is not visible to this key). They apply to new payments now.':
    'A {label} confirmou estas chaves de teste (o id da conta não é visível para esta chave). Elas valem para novos pagamentos agora.',
  'The keys are checked with the provider, then stored encrypted. They are never shown again, only their last characters.':
    'As chaves são verificadas com o provedor e depois armazenadas criptografadas. Nunca são exibidas novamente, apenas os últimos caracteres.',
  'Checking the keys…': 'Verificando as chaves…',
  'Replace keys': 'Substituir chaves',
  'Save keys': 'Salvar chaves',
  'Keys saved': 'Chaves salvas',
  'Register this address as a webhook endpoint in the {label} dashboard, with the signing secret you just saved:':
    'Cadastre este endereço como endpoint de webhook no painel da {label}, com o segredo de assinatura que você acabou de salvar:',
  'Live keys move real money': 'Chaves de produção movimentam dinheiro real',
  'Changes apply to new payments immediately. Payments already made keep working.':
    'As alterações valem para novos pagamentos imediatamente. Os pagamentos já feitos continuam funcionando.',
  'The keys were not saved': 'As chaves não foram salvas',
  'Starts with {prefix} (or {restricted} for a restricted key that may read the balance).':
    'Começa com {prefix} (ou {restricted} para uma chave restrita que pode consultar o saldo).',
  'Publishable key': 'Chave publicável',
  "Starts with {prefix}. It is public: customers' browsers use it at checkout.":
    'Começa com {prefix}. É pública: o navegador dos clientes a usa no checkout.',
  'Webhook signing secret': 'Segredo de assinatura do webhook',
  'Starts with whsec_. Leave it empty to keep the current one when these keys belong to the same account.':
    'Começa com whsec_. Deixe em branco para manter o atual quando estas chaves pertencerem à mesma conta.',
  'Starts with whsec_. From the webhook endpoint you register in the provider dashboard.':
    'Começa com whsec_. Vem do endpoint de webhook que você cadastra no painel do provedor.',
  'A fresh code from your authenticator app confirms this change. A code cannot be used twice: wait for the next one if you just used one.':
    'Um código novo do seu app autenticador confirma esta alteração. Um código não pode ser usado duas vezes: aguarde o próximo se acabou de usar um.',
  Configured: 'Configurado',
  'Environment (legacy)': 'Ambiente (legado)',
  'Not configured': 'Não configurado',
  'Cannot be read': 'Não pode ser lido',
  Acquirer: 'Adquirente',
  'We could not load the acquirer settings': 'Não foi possível carregar as configurações da adquirente',
  'The payment provider keys the platform charges cards with. They are checked with the provider, stored encrypted and used from here.':
    'As chaves do provedor de pagamento com as quais a plataforma cobra cartões. Elas são verificadas com o provedor, armazenadas criptografadas e usadas a partir daqui.',
  'Keys are never shown': 'As chaves nunca são exibidas',
  'Only the last characters are displayed. Adding, replacing or removing keys needs a fresh code from your authenticator app, and every change is recorded and e-mailed to all administrators.':
    'Apenas os últimos caracteres são exibidos. Adicionar, substituir ou remover chaves exige um código novo do seu app autenticador, e cada alteração é registrada e enviada por e-mail a todos os administradores.',
  'Card payments in USD and EUR': 'Pagamentos com cartão em USD e EUR',
  '{provider} Live keys': 'Chaves de produção da {provider}',
  '{provider} Test keys': 'Chaves de teste da {provider}',
  'These keys cannot be read': 'Estas chaves não podem ser lidas',
  'They were stored with another encryption key. Live payments are refused until the keys are entered again.':
    'Elas foram armazenadas com outra chave de criptografia. Os pagamentos em produção são recusados até que as chaves sejam informadas novamente.',
  'They were stored with another encryption key. Test payments are refused until the keys are entered again.':
    'Elas foram armazenadas com outra chave de criptografia. Os pagamentos de teste são recusados até que as chaves sejam informadas novamente.',
  "Using the server's environment variables": 'Usando as variáveis de ambiente do servidor',
  'These keys come from the STRIPE_* settings of the server. Save them here to manage them from the console; the saved keys then take over.':
    'Estas chaves vêm das configurações STRIPE_* do servidor. Salve-as aqui para gerenciá-las pelo console; as chaves salvas passam então a valer.',
  'Live payments are off': 'Pagamentos em produção desativados',
  'Add the live keys to accept real card payments.': 'Adicione as chaves de produção para aceitar pagamentos reais com cartão.',
  'No keys: test payments use the built-in sandbox and move no money.':
    'Sem chaves: os pagamentos de teste usam o sandbox integrado e não movimentam dinheiro.',
  'Not set': 'Não definido',
  '{provider} account': 'Conta {provider}',
  'Last changed': 'Última alteração',
  '{date} by {name}': '{date} por {name}',
  'Webhook endpoint to register in the {provider} dashboard': 'Endpoint de webhook a cadastrar no painel da {provider}',
  'Copy the live webhook address': 'Copiar o endereço do webhook de produção',
  'Copy the test webhook address': 'Copiar o endereço do webhook de teste',
  'Configure keys': 'Configurar chaves',
  'Remove keys': 'Remover chaves',
  '{label} live keys removed': 'Chaves de produção da {label} removidas',
  '{label} test keys removed': 'Chaves de teste da {label} removidas',
  'That code is not valid. Wait for the next one and try again.': 'Esse código não é válido. Aguarde o próximo e tente novamente.',
  'Remove the {label} live keys?': 'Remover as chaves de produção da {label}?',
  'Remove the {label} test keys?': 'Remover as chaves de teste da {label}?',
  'Live payments stop being accepted until live keys are added again (unless the server still has legacy keys). Payments already made are not changed.':
    'Os pagamentos em produção deixam de ser aceitos até que as chaves de produção sejam adicionadas novamente (a menos que o servidor ainda tenha chaves legadas). Os pagamentos já feitos não são alterados.',
  'Test payments go back to the built-in sandbox (unless the server still has legacy keys).':
    'Os pagamentos de teste voltam ao sandbox integrado (a menos que o servidor ainda tenha chaves legadas).',
  'The keys were not removed': 'As chaves não foram removidas',
  'A fresh code confirms this change. A code cannot be used twice.':
    'Um código novo confirma esta alteração. Um código não pode ser usado duas vezes.',
  'Custom rate': 'Taxa personalizada',
  'Platform rate': 'Taxa da plataforma',
  'Built-in rate': 'Taxa integrada',
  '{percent} of {amount} = {part}, plus {fixed} fixed (a fee is never more than the payment).':
    '{percent} de {amount} = {part}, mais {fixed} fixos (a taxa nunca é maior que o pagamento).',
  '{percent} of {amount} = {part}, plus {fixed} fixed.': '{percent} de {amount} = {part}, mais {fixed} fixos.',
  '{percent} of {amount} = {part} (a fee is never more than the payment).':
    '{percent} de {amount} = {part} (a taxa nunca é maior que o pagamento).',
  '{percent} of {amount} = {part}.': '{percent} de {amount} = {part}.',
  'Fee calculator': 'Calculadora de taxas',
  'What a payment would be charged right now. Nothing is saved.': 'Quanto um pagamento pagaria de taxa agora. Nada é salvo.',
  'Enter an amount from 0.01 to 999,999.99': 'Informe um valor de 0,01 a 999.999,99',
  'From 1 to 24': 'De 1 a 24',
  'Enter an amount to see the fee.': 'Informe um valor para ver a taxa.',
  'We could not calculate this.': 'Não foi possível calcular.',
  'The merchant receives': 'O lojista recebe',
  'Rate applied': 'Taxa aplicada',
  'Calculating…': 'Calculando…',
  'Any number': 'Qualquer número',
  '1 (single payment)': '1 (à vista)',
  'Change this rate': 'Alterar esta taxa',
  'Add a rate': 'Adicionar uma taxa',
  'Applies to payments created from now on. Payments that were already processed keep the rate they were charged.':
    'Vale para pagamentos criados a partir de agora. Os pagamentos já processados mantêm a taxa que foi cobrada.',
  'Save rate': 'Salvar taxa',
  'Rate saved': 'Taxa salva',
  'To change the method, currency or installments, add a new rate and remove this one.':
    'Para alterar o método, a moeda ou as parcelas, adicione uma nova taxa e remova esta.',
  'A rate for a number of installments only applies to payments with exactly that many.':
    'Uma taxa para um número de parcelas só vale para pagamentos com exatamente essa quantidade.',
  'Percentage (%)': 'Porcentagem (%)',
  'Taken from the amount first, rounded to the cent.': 'Descontada primeiro do valor, arredondada para o centavo.',
  'Fixed amount (main unit)': 'Valor fixo (unidade principal)',
  'Fixed amount ({currency})': 'Valor fixo ({currency})',
  'Added after the percentage.': 'Somado depois da porcentagem.',
  'The default rates, charged to every merchant that has no rate of its own. A change applies to payments created from then on.':
    'As taxas padrão, cobradas de todo lojista que não tem uma taxa própria. Uma alteração vale para os pagamentos criados a partir de então.',
  'Preview of the e-mail': 'Prévia do e-mail',
  Subject: 'Assunto',
  'The message will appear here.': 'A mensagem aparecerá aqui.',
  'Replace MB WAY credentials': 'Substituir credenciais do MB WAY',
  'Configure MB WAY credentials': 'Configurar credenciais do MB WAY',
  'They are checked with the payment partner, then stored encrypted. They are never shown again, only their last characters.':
    'Elas são verificadas com o parceiro de pagamento e depois armazenadas criptografadas. Nunca são exibidas novamente, apenas os últimos caracteres.',
  'Check only': 'Só verificar',
  'Checking and saving…': 'Verificando e salvando…',
  'Replace credentials': 'Substituir credenciais',
  'Save credentials': 'Salvar credenciais',
  'Credentials saved': 'Credenciais salvas',
  'Credentials accepted': 'Credenciais aceitas',
  'The payment partner accepted them. They apply to new live MB WAY payments now.':
    'O parceiro de pagamento as aceitou. Elas valem agora para novos pagamentos MB WAY em produção.',
  'The payment partner accepted them. Nothing was saved.': 'O parceiro de pagamento as aceitou. Nada foi salvo.',
  'Register this address as a webhook in the payment partner dashboard (Integrations, Webhooks):':
    'Cadastre este endereço como webhook no painel do parceiro de pagamento (Integrações, Webhooks):',
  'These credentials move real money': 'Estas credenciais movimentam dinheiro real',
  'MB WAY has no test environment at the partner: test mode uses Cash.ew’s built-in simulator. Changes apply to new live payments immediately.':
    'O MB WAY não tem ambiente de teste no parceiro: o modo de teste usa o simulador integrado da Cash.ew. As alterações valem imediatamente para novos pagamentos em produção.',
  'Nothing was saved': 'Nada foi salvo',
  'Client ID': 'Client ID',
  'Public key': 'Chave pública',
  'A fresh code from your authenticator app. A code cannot be used twice: wait for the next one if you just used one.':
    'Um código novo do seu app autenticador. Um código não pode ser usado duas vezes: aguarde o próximo se acabou de usar um.',
  'MB WAY credentials removed': 'Credenciais do MB WAY removidas',
  'Remove the MB WAY credentials?': 'Remover as credenciais do MB WAY?',
  'Live MB WAY payments are refused until credentials are added again. Payments already made are not changed; charges already started are checked again once credentials exist. Test mode keeps working.':
    'Os pagamentos MB WAY em produção são recusados até que as credenciais sejam adicionadas novamente. Os pagamentos já feitos não são alterados; as cobranças já iniciadas são verificadas de novo quando houver credenciais. O modo de teste continua funcionando.',
  'Remove credentials': 'Remover credenciais',
  'The credentials were not removed': 'As credenciais não foram removidas',
  'MB WAY payments in Portugal (EUR). Test mode uses the built-in simulator; only live needs credentials.':
    'Pagamentos MB WAY em Portugal (EUR). O modo de teste usa o simulador integrado; só a produção precisa de credenciais.',
  'We could not load the MB WAY settings': 'Não foi possível carregar as configurações do MB WAY',
  'MB WAY live credentials': 'Credenciais do MB WAY em produção',
  'These credentials cannot be read': 'Estas credenciais não podem ser lidas',
  'They were stored with another encryption key. Live MB WAY is refused until they are entered again.':
    'Elas foram armazenadas com outra chave de criptografia. O MB WAY em produção é recusado até que sejam informadas novamente.',
  'Live MB WAY is off': 'MB WAY em produção desativado',
  'Add the credentials to accept real MB WAY payments. Until then, live requests answer “payments unavailable”; test mode is not affected.':
    'Adicione as credenciais para aceitar pagamentos reais com MB WAY. Até lá, as solicitações em produção respondem “pagamentos indisponíveis”; o modo de teste não é afetado.',
  'Webhook address to register in the payment partner dashboard': 'Endereço de webhook a cadastrar no painel do parceiro de pagamento',
  'Copy the MB WAY webhook address': 'Copiar o endereço do webhook do MB WAY',
  'Configure credentials': 'Configurar credenciais',
  Default: 'Padrão',
  'Built-in': 'Integrada',
  'We could not load the fees': 'Não foi possível carregar as taxas',
  Rate: 'Taxa',
  'Change the rate for {what}': 'Alterar a taxa de {what}',
  'Remove the rate for {what}': 'Remover a taxa de {what}',
  'Applies from': 'Origem',
  'Custom rates': 'Taxas personalizadas',
  'Platform rates': 'Taxas da plataforma',
  'Platform default rates': 'Taxas padrão da plataforma',
  'Rates set for this merchant. Anything not listed here is charged the platform rate.':
    'Taxas definidas para este lojista. O que não estiver listado aqui é cobrado pela taxa da plataforma.',
  'Charged to every merchant that has no rate of its own. Percentage first, then the fixed amount.':
    'Cobradas de todo lojista que não tem taxa própria. Primeiro a porcentagem, depois o valor fixo.',
  'Custom rates of this merchant': 'Taxas personalizadas deste lojista',
  'No custom rates': 'Nenhuma taxa personalizada',
  'No platform rates': 'Nenhuma taxa da plataforma',
  'This merchant pays the platform rates.': 'Este lojista paga as taxas da plataforma.',
  'Payments fall back to the built-in rates.': 'Os pagamentos usam as taxas integradas.',
  'Rates that apply': 'Taxas aplicadas',
  'What this merchant pays': 'O que este lojista paga',
  'What merchants without a custom rate pay': 'O que os lojistas sem taxa personalizada pagam',
  'Rates that apply to a single payment, and to the number of installments a rate names':
    'Taxas aplicadas a um pagamento à vista e ao número de parcelas que uma taxa indica',
  'Nothing to show': 'Nada para mostrar',
  'Remove this rate?': 'Remover esta taxa?',
  'This merchant will be charged the next matching rate for {what} instead. Payments that were already processed keep the rate they were charged.':
    'Este lojista será cobrado pela próxima taxa correspondente a {what}. Os pagamentos já processados mantêm a taxa que foi cobrada.',
  'Merchants without a custom rate will be charged the next matching rate for {what} instead. Payments that were already processed keep the rate they were charged.':
    'Lojistas sem taxa personalizada serão cobrados pela próxima taxa correspondente a {what}. Os pagamentos já processados mantêm a taxa que foi cobrada.',
  'Remove rate': 'Remover taxa',
  'Rate removed': 'Taxa removida',
  '{method}, {currency}, {installments}': '{method}, {currency}, {installments}',
  'any installments': 'qualquer número de parcelas',
  'Use a number with at most two decimals, like 2.9': 'Use um número com no máximo duas casas decimais, como 2,9',
  'The percentage cannot be more than {max}': 'A porcentagem não pode ser maior que {max}',
  'Use an amount with at most two decimals, like 0.30': 'Use um valor com no máximo duas casas decimais, como 0,30',
  'The fixed amount cannot be more than {max}': 'O valor fixo não pode ser maior que {max}',
  'Use a whole number from 0 (any) to {max}': 'Use um número inteiro de 0 (qualquer) a {max}',
};
export default catalogue;
