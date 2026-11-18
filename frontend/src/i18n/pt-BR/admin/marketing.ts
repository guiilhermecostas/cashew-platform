import type { Catalogue } from '../../runtime';

/**
 * pt-BR: the staff console, area "marketing" (campaigns, notifications, sending limits). Keys are the English texts of the code. The e-mail and
 * notification CONTENT that staff write is data and is never translated; only the console's labels, hints, preview chrome and validation messages are.
 */
const ctx = (context: string, text: string) => `${context}${String.fromCharCode(4)}${text}`;

const catalogue: Catalogue = {
  // Tabs, titles
  Campaign: 'Campanha',
  campaigns: 'campanhas',
  notifications: 'notificações',
  Notification: 'Notificação',
  'Sending limits': 'Limites de envio',
  'Marketing sections': 'Seções de marketing',
  'Marketing › Campaigns': 'Marketing › Campanhas',

  // Campaigns list
  'E-mail campaigns to your users. Marketing e-mail goes only to people who chose to receive it.':
    'Campanhas por e-mail para os seus usuários. O e-mail de marketing vai só para quem escolheu recebê-lo.',
  'New campaign': 'Nova campanha',
  Service: 'Serviço',
  '{sent} of {total}': '{sent} de {total}',
  'Scheduled {date}': 'Agendada para {date}',
  'Started {date}': 'Iniciada em {date}',
  'Drafted {date}': 'Rascunho de {date}',
  [ctx('campaign status', 'Draft')]: 'Rascunho',
  [ctx('campaign status', 'Scheduled')]: 'Agendada',
  [ctx('campaign status', 'Sending')]: 'Enviando',
  [ctx('campaign status', 'Paused')]: 'Pausada',
  [ctx('campaign status', 'Sent')]: 'Enviada',
  [ctx('campaign status', 'Canceled')]: 'Cancelada',
  [ctx('campaign status', 'Failed')]: 'Falhou',
  [ctx('campaign counts', 'Sent')]: 'Enviados',
  [ctx('campaign counts', 'Failed')]: 'Falhas',

  // Campaign: read-only view
  'Scheduled for {date}': 'Agendada para {date}',
  'Sending progress': 'Progresso do envio',
  Recipients: 'Destinatários',
  Skipped: 'Ignorados',
  '{count} (opted out or no longer eligible)': '{count} (descadastrados ou que deixaram de ser elegíveis)',
  '"Sent" means handed to the mail provider. Opens and clicks are not tracked.':
    '“Enviados” significa entregues ao provedor de e-mail. Aberturas e cliques não são monitorados.',
  Pause: 'Pausar',
  Resume: 'Retomar',
  'Cancel campaign': 'Cancelar campanha',
  'The message': 'A mensagem',
  'Pause this campaign?': 'Pausar esta campanha?',
  'Nothing more is sent until you resume it.': 'Nada mais será enviado até você retomá-la.',
  'Campaign paused': 'Campanha pausada',
  'Resume this campaign?': 'Retomar esta campanha?',
  'Sending continues where it stopped.': 'O envio continua de onde parou.',
  'Campaign resumed': 'Campanha retomada',
  'Cancel this campaign?': 'Cancelar esta campanha?',
  'The people who have not been e-mailed yet will not be. This cannot be undone.':
    'Quem ainda não recebeu o e-mail não receberá. Esta ação não pode ser desfeita.',
  'Campaign canceled': 'Campanha cancelada',

  // Campaign: editor
  'Edit draft': 'Editar rascunho',
  'Write it, check the preview, send yourself a test, then send.': 'Escreva, confira a prévia, envie um teste para você e depois envie.',
  'Name (internal)': 'Nome (interno)',
  'Marketing (opt-in only)': 'Marketing (somente quem aceitou)',
  'Service message (all verified users)': 'Mensagem de serviço (todos os usuários verificados)',
  Subject: 'Assunto',
  'Preview text (optional)': 'Texto de prévia (opcional)',
  'The grey line some inboxes show after the subject.': 'A linha cinza que alguns e-mails mostram depois do assunto.',
  Message: 'Mensagem',
  'Fix this before sending': 'Corrija isto antes de enviar',
  'Formatting help': 'Ajuda de formatação',
  'A blank line starts a new paragraph.': 'Uma linha em branco começa um novo parágrafo.',
  '**bold** and *italic*.': '**negrito** e *itálico*.',
  '[a link](https://example.com) — https only.': '[um link](https://example.com) — somente https.',
  'Lines starting with "- " make a bullet list.': 'Linhas que começam com "- " formam uma lista com marcadores.',
  '[[button: Open Cash.ew | https://example.com]] — one button, on its own line.':
    '[[button: Abrir a Cash.ew | https://example.com]] — um botão, sozinho na linha.',
  "{{first_name}} — the person's first name.": '{{first_name}} — o primeiro nome da pessoa.',
  'Save draft': 'Salvar rascunho',
  'Draft saved': 'Rascunho salvo',
  'Send me a test': 'Enviar um teste para mim',
  'Send campaign…': 'Enviar campanha…',
  'Delete draft': 'Excluir rascunho',
  'We could not save the campaign.': 'Não foi possível salvar a campanha.',
  'We could not load this campaign': 'Não foi possível carregar esta campanha',
  Preview: 'Prévia',
  'What the recipient will read (the footer is added automatically).':
    'O que o destinatário vai ler (o rodapé é adicionado automaticamente).',
  'Before you send': 'Antes de enviar',
  ' — done': ' — feito',
  ' — not yet': ' — ainda não',
  'The message has no formatting problems': 'A mensagem não tem problemas de formatação',
  'The subject is short enough to read in full (60 characters or fewer)':
    'O assunto é curto o bastante para ser lido por inteiro (até 60 caracteres)',
  'A postal address is set for the footer (Sending limits)': 'Há um endereço postal definido para o rodapé (Limites de envio)',
  'Every e-mail carries a one-click unsubscribe (added automatically)':
    'Todo e-mail traz um descadastro em um clique (adicionado automaticamente)',
  'This message goes to every verified user: keep it to account notices':
    'Esta mensagem vai para todos os usuários verificados: limite-se a avisos da conta',
  'There is at least one recipient': 'Há pelo menos um destinatário',
  'You sent yourself a test': 'Você enviou um teste para si mesmo',
  'Send yourself a test?': 'Enviar um teste para você?',
  'The test goes to your own address only, marked as a test.': 'O teste vai só para o seu endereço, identificado como teste.',
  'Send test': 'Enviar teste',
  'Test sent: check your inbox': 'Teste enviado: confira sua caixa de entrada',
  'The campaign is on its way': 'A campanha está a caminho',
  'Delete this draft?': 'Excluir este rascunho?',
  'The draft is removed. Nothing was sent.': 'O rascunho será removido. Nada foi enviado.',
  'Draft deleted': 'Rascunho excluído',

  // Send dialog
  'We could not check that code.': 'Não foi possível verificar esse código.',
  'Choose a time at least a minute from now': 'Escolha um horário com pelo menos um minuto de antecedência',
  'The confirmation window closed. Enter a code to unlock it.':
    'A janela de confirmação foi fechada. Informe um código para desbloqueá-la.',
  'Something went wrong. Nothing was sent.': 'Algo deu errado. Nada foi enviado.',
  'Send this service message?': 'Enviar esta mensagem de serviço?',
  'Send this campaign?': 'Enviar esta campanha?',
  'It will be e-mailed to <b>{count}</b> person. This cannot be undone once it starts.':
    'Ela será enviada por e-mail a <b>{count}</b> pessoa. Depois que começar, não poderá ser desfeita.',
  'It will be e-mailed to <b>{count}</b> people. This cannot be undone once it starts.':
    'Ela será enviada por e-mail a <b>{count}</b> pessoas. Depois que começar, não poderá ser desfeita.',
  Schedule: 'Agendar',
  'Send now': 'Enviar agora',
  Unlock: 'Desbloquear',
  'It was not sent': 'Não foi enviada',
  'Service message': 'Mensagem de serviço',
  'It goes to every verified user, whatever their marketing choice. Use it only for security, legal or account notices.':
    'Ela vai para todos os usuários verificados, independentemente da escolha de marketing. Use só para avisos de segurança, jurídicos ou da conta.',
  'Schedule (optional)': 'Agendar (opcional)',
  'Leave empty to start now. Recipients are chosen when it starts.':
    'Deixe em branco para começar agora. Os destinatários são definidos quando o envio começa.',
  'Your confirmation window is closed. Enter a code to unlock it; the send will then ask for the next code.':
    'Sua janela de confirmação está fechada. Informe um código para desbloqueá-la; o envio pedirá então o código seguinte.',
  'A fresh code, used only by this send.': 'Um código novo, usado só por este envio.',
  'Wait for the next code if you just used one.': 'Aguarde o próximo código se você acabou de usar um.',

  // Audience picker
  '{n} account|{n} accounts': '{n} conta|{n} contas',
  '{n} verified user|{n} verified users': '{n} usuário verificado|{n} usuários verificados',
  '{n} opted-in user|{n} opted-in users': '{n} usuário inscrito|{n} usuários inscritos',
  [ctx('verification status', 'Not started')]: 'Não iniciada',
  [ctx('verification status', 'In progress')]: 'Em andamento',
  [ctx('verification status', 'Pending review')]: 'Em análise',
  [ctx('verification status', 'Approved')]: 'Aprovada',
  [ctx('verification status', 'Rejected')]: 'Rejeitada',
  '"{code}" is not a country code we serve. Use two letters, for example BR or PT.':
    '"{code}" não é um código de país que atendemos. Use duas letras, por exemplo BR ou PT.',
  'Use at most 200 account ids.': 'Use no máximo 200 ids de conta.',
  '"{id}" is not an account id (acct_…).': '"{id}" não é um id de conta (acct_…).',
  Audience: 'Público',
  Everyone: 'Todos',
  'A specific audience': 'Um público específico',
  'Counting…': 'Contando…',
  'Could not count': 'Não foi possível contar',
  'Verification status': 'Status da verificação',
  Countries: 'Países',
  'Two-letter codes separated by commas, for example BR, PT. Empty = any country.':
    'Códigos de duas letras separados por vírgula, por exemplo BR, PT. Vazio = qualquer país.',
  'Account ids': 'Ids de conta',
  'One per line (acct_…), up to 200. Use it to reach specific merchants only. Empty = any account.':
    'Um por linha (acct_…), até 200. Use para alcançar só lojistas específicos. Vazio = qualquer conta.',

  // Sending limits
  'We could not load the sending limits': 'Não foi possível carregar os limites de envio',
  'Whole number from 1 to {max}': 'Número inteiro de 1 a {max}',
  'One line, up to 200 characters': 'Uma linha, até 200 caracteres',
  'E-mail campaigns to your users.': 'Campanhas por e-mail para os seus usuários.',
  "Check your e-mail provider's quota": 'Confira a cota do seu provedor de e-mail',
  'The daily limit should stay under what your provider allows. On a free plan the sender may only reach the account owner until a sending domain is verified.':
    'O limite diário deve ficar abaixo do que o seu provedor permite. Em um plano gratuito, o remetente pode alcançar apenas o titular da conta até que um domínio de envio seja verificado.',
  'Sending speed': 'Velocidade de envio',
  '{sent} of {limit} sent today (UTC day).': '{sent} de {limit} enviados hoje (dia UTC).',
  'Messages per second': 'Mensagens por segundo',
  'Across all campaigns.': 'Somando todas as campanhas.',
  'Messages per day': 'Mensagens por dia',
  'When it is reached, sending resumes the next day.': 'Quando for atingido, o envio continua no dia seguinte.',
  'Footer address': 'Endereço do rodapé',
  "Printed at the bottom of every campaign (most countries' rules ask for a postal address).":
    'Impresso no fim de toda campanha (as regras da maioria dos países pedem um endereço postal).',
  'Postal address': 'Endereço postal',
  'Save limits': 'Salvar limites',
  'Last changed {date}': 'Última alteração em {date}',
  'Save the sending limits?': 'Salvar os limites de envio?',
  'They apply to every campaign from the next message on.': 'Valem para todas as campanhas a partir da próxima mensagem.',
  'Limits saved': 'Limites salvos',

  // Notifications
  [ctx('notification status', 'Draft')]: 'Rascunho',
  [ctx('notification status', 'Sent')]: 'Enviada',
  [ctx('notification status', 'Deleted')]: 'Excluída',
  [ctx('notification date', 'Sent')]: 'Enviada em',
  Info: 'Informação',
  Success: 'Sucesso',
  Warning: 'Aviso',
  Important: 'Importante',
  'We could not save the draft.': 'Não foi possível salvar o rascunho.',
  'Preview in the bell': 'Prévia no sino',
  Title: 'Título',
  'The text of the notification.': 'O texto da notificação.',
  'just now': 'agora mesmo',
  '{count} · {percent}% read': '{count} · {percent}% lidas',
  'Take down': 'Retirar',
  'Messages that appear in the bell of the merchant dashboard. Plain text only.':
    'Mensagens que aparecem no sino do painel do lojista. Somente texto simples.',
  'New notification': 'Nova notificação',
  'Choose the audience, check the preview, then send.': 'Escolha o público, confira a prévia e envie.',
  Text: 'Texto',
  'Up to 600 characters. Shown as plain text.': 'Até 600 caracteres. Exibido como texto simples.',
  Kind: 'Tipo',
  'Link (optional)': 'Link (opcional)',
  'A page inside the dashboard, for example /balances.': 'Uma página dentro do painel, por exemplo /balances.',
  'Hide after (optional)': 'Ocultar depois de (opcional)',
  'Send…': 'Enviar…',
  'Start a new one': 'Começar uma nova',
  'How it looks': 'Como fica',
  "In the merchant's bell.": 'No sino do lojista.',
  'Drafts and what was sent, newest first.': 'Rascunhos e o que foi enviado, do mais recente ao mais antigo.',
  'Send this notification?': 'Enviar esta notificação?',
  'It will appear in the bell of <b>{count}</b> account and cannot be edited afterwards.':
    'Ela aparecerá no sino de <b>{count}</b> conta e não poderá ser editada depois.',
  'It will appear in the bell of <b>{count}</b> accounts and cannot be edited afterwards.':
    'Ela aparecerá no sino de <b>{count}</b> contas e não poderá ser editada depois.',
  'Send to {count}': 'Enviar para {count}',
  'Notification sent': 'Notificação enviada',
  'Take this notification down?': 'Retirar esta notificação?',
  'The draft is removed.': 'O rascunho será removido.',
  "It disappears from every merchant's bell at once. The history keeps a record.":
    'Ela some do sino de todos os lojistas de uma vez. O histórico guarda um registro.',
};
export default catalogue;
