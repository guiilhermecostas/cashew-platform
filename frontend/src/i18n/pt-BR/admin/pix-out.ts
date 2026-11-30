import type { Catalogue } from '../../runtime';

/** pt-BR (staff console): PIX OUT, the Pix rail's terms and Pix withdrawals on the desk (ADR-0034). Keys are the English texts of the code. */
const catalogue: Catalogue = {
  'We could not load PIX OUT': 'Não foi possível carregar o PIX OUT',
  'Between {min} and {max}, or leave it empty': 'Entre {min} e {max}, ou deixe em branco',
  'A whole number between {min} and {max}, or leave it empty': 'Um número inteiro entre {min} e {max}, ou deixe em branco',
  'Empty = the platform’s value ({value}).': 'Em branco = o valor da plataforma ({value}).',
  'Lets this merchant’s servers send Pix withdrawals to any Pix key through the API. Off by default; both Cash.ew and the owner must switch it on.':
    'Permite que os servidores deste lojista enviem saques por Pix para qualquer chave Pix pela API. Desativado por padrão; a Cash.ew e o titular precisam ativá-lo.',
  'Allow PIX OUT': 'Liberar o PIX OUT',
  'Cash.ew': 'Cash.ew',
  Allowed: 'Liberado',
  'Account owner': 'Titular da conta',
  'Working now': 'Funcionando agora',
  'Keys with the permission': 'Chaves com a permissão',
  'Per hour, at most': 'Por hora, no máximo',
  'Needs approval from': 'Exige aprovação a partir de',
  'Change this merchant’s Pix terms': 'Alterar as condições de Pix deste lojista',
  'They apply to Pix withdrawals requested from now on. Leave a field empty to follow the platform’s settings.':
    'Valem para os saques por Pix solicitados daqui em diante. Deixe um campo em branco para seguir as configurações da plataforma.',
  'Pix terms saved': 'Condições de Pix salvas',
  'Fee per withdrawal (BRL)': 'Taxa por saque (BRL)',
  'One withdrawal, at most (BRL)': 'Um saque, no máximo (BRL)',
  'Rolling 24 hours, at most (BRL)': 'Em 24 horas corridas, no máximo (BRL)',
  'Withdrawals per hour, at most': 'Saques por hora, no máximo',
  'Needs our approval from (BRL)': 'Exige a nossa aprovação a partir de (BRL)',
  'Allow PIX OUT for this merchant?': 'Liberar o PIX OUT para este lojista?',
  'Switch off PIX OUT for this merchant?': 'Desativar o PIX OUT para este lojista?',
  'The merchant’s owner still has to switch it on, and its keys wait for a short period. We will email everyone on the account.':
    'O titular do lojista ainda precisa ativá-lo, e as chaves esperam um curto período. Vamos avisar por e-mail todas as pessoas da conta.',
  'Their servers can no longer request Pix withdrawals, at once. The owner’s own switch is cleared too. We will email everyone on the account.':
    'Os servidores deles deixam de poder solicitar saques por Pix, na hora. A chave do titular também é desligada. Vamos avisar por e-mail todas as pessoas da conta.',
  'A new code, not one you have already used.': 'Um código novo, que você ainda não usou.',
  'We could not load the Pix terms': 'Não foi possível carregar as condições de Pix',
  'Between {min} and {max}': 'Entre {min} e {max}',
  'A whole number between {min} and {max}': 'Um número inteiro entre {min} e {max}',
  'Pix withdrawals': 'Saques por Pix',
  'The platform’s terms for BRL withdrawals by Pix and for PIX OUT. A merchant may have its own.':
    'As condições da plataforma para saques em BRL por Pix e para o PIX OUT. Um lojista pode ter as suas.',
  'Waiting period of PIX OUT': 'Período de espera do PIX OUT',
  '{n} hours': '{n} horas',
  'Change the Pix terms': 'Alterar as condições de Pix',
  'They apply to Pix withdrawals requested from now on. A merchant’s own terms win over these.':
    'Valem para os saques por Pix solicitados daqui em diante. As condições próprias de um lojista valem mais do que estas.',
  'Smallest amount (BRL)': 'Menor valor (BRL)',
  'Needs approval from (BRL)': 'Exige aprovação a partir de (BRL)',
  'Waiting period of PIX OUT, in hours': 'Período de espera do PIX OUT, em horas',
  '{amount} = {total} − fee {fee}': '{amount} = {total} − taxa {fee}',
  'Pix · {type}{source}': 'Pix · {type}{source}',
  'via API': 'via API',
  'Approve {id}': 'Aprovar {id}',
  'Live withdrawals waiting for the team, in USDT and by Pix. The address or key is only shown while you send the funds.':
    'Saques em produção à espera da equipe, em USDT e por Pix. O endereço ou a chave só aparece enquanto você envia os fundos.',
  'Approve this withdrawal?': 'Aprovar este saque?',
  '{amount} by Pix to {destination}. It is a large amount: once approved it can be sent. Approving is recorded in the audit log.':
    '{amount} por Pix para {destination}. É um valor alto: depois de aprovado, pode ser enviado. A aprovação fica registrada no log de auditoria.',
  'Approve withdrawal': 'Aprovar saque',
  'Withdrawal approved': 'Saque aprovado',
  'Show the Pix key': 'Mostrar a chave Pix',
  '{amount} by Pix to {destination}. Showing the key is recorded in the audit log.':
    '{amount} por Pix para {destination}. Mostrar a chave fica registrado no log de auditoria.',
  'Show key': 'Mostrar chave',
  'Pay this Pix key': 'Pague esta chave Pix',
  '{amount} by Pix. Close this window when you are done: the key is not kept.':
    '{amount} por Pix. Feche esta janela quando terminar: a chave não é guardada.',
  'A Pix payment cannot be undone. Pay exactly {amount} and keep the end-to-end id of the payment.':
    'Um pagamento Pix não pode ser desfeito. Pague exatamente {amount} e guarde o id fim a fim do pagamento.',
  'Copy Pix key': 'Copiar a chave Pix',
  '{amount} by Pix to {destination}. Enter the end-to-end id of the Pix payment.':
    '{amount} por Pix para {destination}. Informe o id fim a fim do pagamento Pix.',
  'Not a valid end-to-end id: it starts with E and has 32 characters': 'Id fim a fim inválido: começa com E e tem 32 caracteres',
  'End-to-end id': 'Id fim a fim',
  'Copy it from the bank receipt of the Pix payment. It is shown to the merchant.':
    'Copie-o do comprovante do banco do pagamento Pix. Ele é mostrado ao lojista.',
};
export default catalogue;
