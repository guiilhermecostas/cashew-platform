import type { Catalogue } from '../../runtime';

/** pt-BR: the staff console, area "people" (team, audit log, overview). Keys are the English texts of the code. */
const catalogue: Catalogue = {
  // team: the page
  Team: 'Equipe',
  'Who can sign in to the staff console, and exactly what each person can do.':
    'Quem pode entrar no console da equipe e exatamente o que cada pessoa pode fazer.',
  'Invite a member': 'Convidar um membro',
  Members: 'Membros',
  'Invitations ({n})': 'Convites ({n})',
  'We could not load the team': 'Não foi possível carregar a equipe',
  'We could not load the invitations': 'Não foi possível carregar os convites',
  'Staff members': 'Membros da equipe',
  'No staff members': 'Nenhum membro da equipe',
  'No invitations yet': 'Nenhum convite ainda',
  Member: 'Membro',
  Active: 'Ativo',
  Disabled: 'Desativado',
  Added: 'Adicionado',
  Enable: 'Ativar',
  Disable: 'Desativar',
  'Enable {name}': 'Ativar {name}',
  'Disable {name}': 'Desativar {name}',
  'Last sent': 'Último envio',
  'Disable this member?': 'Desativar este membro?',
  'Enable this member?': 'Ativar este membro?',
  '{name} is signed out everywhere at once and cannot sign in again until the account is enabled.':
    '{name} é desconectado de todos os lugares na hora e não consegue entrar de novo até que a conta seja ativada.',
  '{name} will be able to sign in again with their password and authenticator. Their access is {role}.':
    '{name} poderá entrar de novo com a senha e o autenticador. Perfil de acesso: {role}.',
  'Disable member': 'Desativar membro',
  'Enable member': 'Ativar membro',
  'Member disabled': 'Membro desativado',
  'Member enabled': 'Membro ativado',
  // team: invitation and access dialogs
  'Invite a team member': 'Convidar um membro da equipe',
  'The invitation exists, but the e-mail could not be sent': 'O convite foi criado, mas não foi possível enviar o e-mail',
  'Check the mail settings, then use <b>Resend</b> on the Invitations tab.':
    'Confira as configurações de e-mail e use <b>Reenviar</b> na aba Convites.',
  'Full access includes moving money, fees, provider keys and the team.':
    'Acesso total inclui movimentar dinheiro, taxas, chaves de adquirentes e a equipe.',
  'This member': 'Este membro',
  'Start from a preset': 'Começar por um modelo',
  'This person will be able to do everything an administrator can: move money, change fees, keys and the team.':
    'Esta pessoa poderá fazer tudo o que um administrador faz: movimentar dinheiro e alterar taxas, chaves e a equipe.',
  'Full access: everything an administrator can do.': 'Acesso total: tudo o que um administrador pode fazer.',
  // audit log
  'Audit log': 'Registro de auditoria',
  'The tamper-evident trail of security and staff events, newest first. It never holds secrets.':
    'O histórico à prova de adulteração dos eventos de segurança e da equipe, do mais recente ao mais antigo. Nunca guarda segredos.',
  'All events': 'Todos os eventos',
  'Staff actions': 'Ações da equipe',
  'Sign-ins': 'Logins',
  When: 'Quando',
  Event: 'Evento',
  'Merchant account': 'Conta do lojista',
  'IP address': 'Endereço IP',
  View: 'Ver',
  'Merchant account id': 'ID da conta do lojista',
  'Filter by account id (acct_…)': 'Filtrar por ID da conta (acct_…)',
  events: 'eventos',
  // overview
  Overview: 'Visão geral',
  'What needs attention, and how live volume looks right now.': 'O que precisa de atenção e como está o volume em produção agora.',
  'We could not load the overview': 'Não foi possível carregar a visão geral',
  'Waiting for a decision': 'Aguardando uma decisão',
  'Verifications waiting': 'Verificações aguardando',
  'Identity reviews in the queue': 'Análises de identidade na fila',
  'Payout wallets in review': 'Carteiras de saque em análise',
  'USDT wallets waiting for approval': 'Carteiras USDT aguardando aprovação',
  'Withdrawals to send': 'Saques a enviar',
  'Live USDT withdrawals, pending or in transit': 'Saques USDT em produção, pendentes ou em trânsito',
  Merchants: 'Lojistas',
  'Accounts created': 'Contas criadas',
  'Verified merchants': 'Lojistas verificados',
  '{percent}% of all': '{percent}% do total',
  'Identity approved': 'Identidade aprovada',
  'New in the last 7 days': 'Novos nos últimos 7 dias',
  'Sign-ups this week': 'Cadastros nesta semana',
  'Blocked merchants': 'Lojistas bloqueados',
  Blocked: 'Bloqueado',
  'Cannot withdraw or use the API': 'Não podem sacar nem usar a API',
  'Live volume': 'Volume em produção',
  'Live volume, last 30 days': 'Volume em produção, últimos 30 dias',
  "Succeeded live payments, before refunds. Amounts in each currency's own units.":
    'Pagamentos aprovados em produção, antes dos reembolsos. Valores na unidade de cada moeda.',
  'Live volume per day in {currency}, last 30 days. See the table below for the totals.':
    'Volume em produção por dia em {currency}, últimos 30 dias. Veja os totais na tabela abaixo.',
  'No live payments in {currency} in the last 30 days.': 'Nenhum pagamento em produção em {currency} nos últimos 30 dias.',
  'Live volume in the last 30 days, per currency': 'Volume em produção nos últimos 30 dias, por moeda',
  'Recent activity': 'Atividade recente',
  'The latest events in the audit log.': 'Os eventos mais recentes do registro de auditoria.',
  'The audit log could not be loaded.': 'Não foi possível carregar o registro de auditoria.',
  'Nothing has been recorded yet.': 'Nada foi registrado ainda.',
  // permission areas, permissions and presets (from @cashew/shared: staffSharedTexts.ts)
  'Merchant accounts and their status.': 'As contas dos lojistas e o status delas.',
  'Payments across all merchants.': 'Pagamentos de todos os lojistas.',
  Verifications: 'Verificações',
  'Identity reviews of new merchants.': 'Análises de identidade dos novos lojistas.',
  'The wallets merchants withdraw to.': 'As carteiras para onde os lojistas sacam.',
  'Withdrawal requests and what they cost.': 'Pedidos de saque e quanto eles custam.',
  'What merchants are charged on payments.': 'O que os lojistas pagam sobre os pagamentos.',
  Acquirer: 'Adquirente',
  'The payment providers’ keys.': 'As chaves dos provedores de pagamento.',
  'Notifications and marketing': 'Notificações e marketing',
  'Messages to merchants.': 'Mensagens para os lojistas.',
  'Disputes opened by cardholders and the merchants’ answers.':
    'Contestações abertas por portadores de cartão e as respostas dos lojistas.',
  Reserves: 'Retenções',
  'The share of each sale held back from a merchant.': 'A parte de cada venda retida de um lojista.',
  'The record of everything done in the console.': 'O registro de tudo o que é feito no console.',
  'Who has access to this console.': 'Quem tem acesso a este console.',
  'View merchants': 'Ver lojistas',
  'See merchant accounts, their owners, balances, payments and activity.':
    'Veja as contas dos lojistas, seus titulares, saldos, pagamentos e atividade.',
  'Block and unblock merchants': 'Bloquear e desbloquear lojistas',
  'Stop a merchant from withdrawing and from using the payments API, and lift it again.':
    'Impeça um lojista de sacar e de usar a API de pagamentos, e retire o bloqueio depois.',
  'Send password resets': 'Enviar redefinições de senha',
  'E-mail a merchant’s user a link to choose a new password. The link goes to the address on file; you never see it.':
    'Envie por e-mail a um usuário do lojista um link para escolher uma nova senha. O link vai para o endereço cadastrado; você nunca o vê.',
  'See every payment of every merchant.': 'Veja todos os pagamentos de todos os lojistas.',
  'Review verifications': 'Analisar verificações',
  'Open identity applications and their documents, then approve or reject them.':
    'Abra as solicitações de identidade e seus documentos, e aprove ou rejeite.',
  'See the wallets merchants asked to be paid to.': 'Veja as carteiras para as quais os lojistas pediram para receber.',
  'Approve payout wallets': 'Aprovar carteiras de saque',
  'Approve or reject a merchant’s payout wallet.': 'Aprove ou rejeite a carteira de saque de um lojista.',
  'View withdrawals': 'Ver saques',
  'See the withdrawal queue and each withdrawal.': 'Veja a fila de saques e cada saque.',
  'Process withdrawals': 'Processar saques',
  'Start, complete or fail a withdrawal, and see the wallet address to send the funds to.':
    'Inicie, conclua ou marque como falho um saque, e veja o endereço da carteira para enviar os fundos.',
  'Change withdrawal settings': 'Alterar configurações de saque',
  'Set the withdrawal fee, the minimum, the limits, the EUR to USD rate and a merchant’s own terms.':
    'Defina a taxa de saque, o mínimo, os limites, a cotação de EUR para USD e as condições próprias de um lojista.',
  'Manage PIX OUT': 'Gerenciar PIX OUT',
  'Allow or stop PIX OUT for a merchant, set its Pix terms and approve a large Pix withdrawal.':
    'Liberar ou interromper o PIX OUT de um lojista, definir as condições de Pix dele e aprovar um saque Pix de valor alto.',
  'View fees': 'Ver taxas',
  'See the platform’s fees and each merchant’s pricing.': 'Veja as taxas da plataforma e os preços de cada lojista.',
  'Change fees': 'Alterar taxas',
  'Add, change or remove fee rules for the platform or a merchant.':
    'Adicione, altere ou remova regras de taxa da plataforma ou de um lojista.',
  'View provider keys': 'Ver chaves de adquirentes',
  'See which payment-provider keys are configured (always masked).':
    'Veja quais chaves de provedores de pagamento estão configuradas (sempre mascaradas).',
  'Change provider keys': 'Alterar chaves de adquirentes',
  'Add, replace or remove the payment-provider keys. Always asks for an authenticator code.':
    'Adicione, substitua ou remova as chaves dos provedores de pagamento. Sempre pede um código do autenticador.',
  'Send notifications': 'Enviar notificações',
  'Write and send in-app notifications to merchants.': 'Escreva e envie notificações no app para os lojistas.',
  'Run e-mail campaigns': 'Fazer campanhas de e-mail',
  'Write and send e-mail campaigns, and set their sending limits.': 'Escreva e envie campanhas de e-mail e defina os limites de envio.',
  'See every chargeback, who it belongs to, the merchant’s answer and the signals around it (the customer’s history, the merchant’s rate).':
    'Veja todos os chargebacks, de quem são, a resposta do lojista e os sinais ao redor (o histórico do cliente, a taxa do lojista).',
  'Manage chargebacks': 'Gerenciar chargebacks',
  'Register a chargeback, record the provider’s decision (it returns or keeps the money) and write internal notes. Always asks for an authenticator code.':
    'Registre um chargeback, anote a decisão do adquirente (devolve ou mantém o dinheiro) e escreva notas internas. Sempre pede um código do autenticador.',
  'View reserves': 'Ver retenções',
  'See every merchant’s reserve: which sale it was held from, when, how much is still held, and the terms of each merchant.':
    'Veja a retenção de cada lojista: de qual venda foi retida, quando, quanto ainda está retido e as condições de cada lojista.',
  'Manage reserves': 'Gerenciar retenções',
  'Set a merchant’s reserve terms, release held money by hand and lock a reserve permanently. Releasing and locking always ask for an authenticator code.':
    'Defina as condições de retenção de um lojista, libere o dinheiro retido manualmente e trave uma retenção de forma definitiva. Liberar e travar sempre pedem um código do autenticador.',
  'Read the audit log': 'Ler o registro de auditoria',
  'See who did what, and when, in the console.': 'Veja quem fez o quê, e quando, no console.',
  'Invite members, change their access and disable accounts. Only ever within the access they have themselves.':
    'Convide membros, altere o acesso deles e desative contas. Sempre dentro do acesso que a própria pessoa tem.',
  'Look things up; change nothing.': 'Consulta informações; não altera nada.',
  'Review verifications and wallets, process withdrawals, block merchants.':
    'Analisa verificações e carteiras, processa saques e bloqueia lojistas.',
  'Payments, withdrawals and their settings.': 'Pagamentos, saques e as configurações deles.',
  Marketing: 'Marketing',
  'Notifications and e-mail campaigns.': 'Notificações e campanhas de e-mail.',
  'Everything an administrator can do.': 'Tudo o que um administrador pode fazer.',

  // team: resetting a member's sign-in (ADR-0041)
  'Lost your password or your authenticator? Ask an administrator to reset your sign-in.':
    'Perdeu a senha ou o app autenticador? Peça a um administrador para redefinir o seu acesso.',
  'Sign-in reset started': 'Redefinição de acesso iniciada',
  '{name} was e-mailed a link to set up a new password and authenticator.':
    '{name} recebeu por e-mail um link para criar uma nova senha e um novo autenticador.',
  'Reset started, e-mail not sent': 'Redefinição iniciada, e-mail não enviado',
  'The e-mail to {name} could not be sent. Use “Send link again” on their row.':
    'Não foi possível enviar o e-mail para {name}. Use “Enviar link de novo” na linha da pessoa.',
  'Reset sign-in for {name}?': 'Redefinir o acesso de {name}?',
  'Reset sign-in': 'Redefinir acesso',
  'Use this when someone lost their password or their authenticator app.': 'Use quando alguém perdeu a senha ou o app autenticador.',
  'Resetting…': 'Redefinindo…',
  'The sign-in was not reset': 'O acesso não foi redefinido',
  '<b>{name}</b> is signed out everywhere, and their current password and authenticator stop working right away.':
    '<b>{name}</b> é desconectado(a) de tudo, e a senha e o autenticador atuais deixam de funcionar na hora.',
  'They get an e-mail at {email} with a link, valid for 24 hours, to choose a new password and set up the authenticator again.':
    'A pessoa recebe um e-mail em {email} com um link, válido por 24 horas, para escolher uma nova senha e configurar o autenticador de novo.',
  'You never see their password or authenticator key. You can cancel the reset until they finish it.':
    'Você nunca vê a senha nem a chave do autenticador. Dá para cancelar a redefinição até a pessoa concluir.',
  'This reset link cannot be used': 'Este link de redefinição não pode ser usado',
  'Ask an administrator to send you a new link.': 'Peça a um administrador para enviar um novo link.',
  'Set up your sign-in again': 'Configure o seu acesso de novo',
  'Checking your link…': 'Verificando o seu link…',
  'Your sign-in is ready': 'Seu acesso está pronto',
  'Sign in with your e-mail, your new password and a code from your authenticator app.':
    'Entre com o seu e-mail, a nova senha e um código do app autenticador.',
  'Your password and authenticator were replaced': 'Sua senha e seu autenticador foram substituídos',
  'The old ones no longer work. Remove the old entry from your authenticator app.':
    'Os antigos não funcionam mais. Remova a entrada antiga do seu app autenticador.',
  'Resetting the sign-in of <b>{email}</b>.': 'Redefinindo o acesso de <b>{email}</b>.',
  'Scan the QR code with an authenticator app such as 1Password, Authy or Google Authenticator, then enter the 6-digit code it shows. This is a NEW entry: the old one will not work.':
    'Leia o QR code com um app autenticador, como 1Password, Authy ou Google Authenticator, e digite o código de 6 dígitos que ele mostra. Esta é uma entrada NOVA: a antiga não vai funcionar.',
  'Save my new sign-in': 'Salvar meu novo acesso',
  'Reset link expired': 'Link de redefinição expirado',
  'Sign-in reset pending': 'Redefinição de acesso pendente',
  'Send the reset link again to {name}': 'Enviar o link de redefinição de novo para {name}',
  'Send link again': 'Enviar link de novo',
  'Cancel the sign-in reset of {name}': 'Cancelar a redefinição de acesso de {name}',
  'Cancel reset': 'Cancelar redefinição',
  'Reset the sign-in of {name}': 'Redefinir o acesso de {name}',
  'Send the reset link again?': 'Enviar o link de redefinição de novo?',
  '{name} gets a new link and a fresh 24 hours. The earlier link stops working. They stay signed out until they use it.':
    '{name} recebe um novo link com mais 24 horas. O link anterior deixa de funcionar. A pessoa continua sem acesso até usá-lo.',
  'Reset link sent again': 'Link de redefinição enviado de novo',
  'The e-mail could not be sent. Try again in a moment.': 'Não foi possível enviar o e-mail. Tente de novo em instantes.',
  'Cancel this reset?': 'Cancelar esta redefinição?',
  'The link sent to {name} stops working, and their old password and authenticator work again.':
    'O link enviado a {name} deixa de funcionar, e a senha e o autenticador antigos voltam a funcionar.',
  'Reset cancelled': 'Redefinição cancelada',
  'Staff sign-in reset started': 'Redefinição de acesso da equipe iniciada',
  'Sign-in reset link sent again': 'Link de redefinição de acesso enviado de novo',
  'Staff sign-in reset cancelled': 'Redefinição de acesso da equipe cancelada',
  'Staff sign-in set up again': 'Acesso da equipe configurado de novo',
};
export default catalogue;
