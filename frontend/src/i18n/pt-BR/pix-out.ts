import type { Catalogue } from '../runtime';

/** pt-BR: Pix keys, withdrawals by Pix and PIX OUT in the merchant's app (ADR-0034). Keys are the English texts of the code. */
const catalogue: Catalogue = {
  'PIX OUT': 'PIX OUT',
  'Pix key': 'Chave Pix',
  'Pix keys': 'Chaves Pix',
  'Pix key · BRL': 'Chave Pix · BRL',
  'Switch off': 'Desativar',
  'Switch on': 'Ativar',
  'Smallest amount': 'Menor valor',
  'Fee per withdrawal': 'Taxa por saque',
  'Copy end-to-end id': 'Copiar o id fim a fim',
  'Awaiting approval': 'Aguardando aprovação',
  'Withdraw by Pix': 'Sacar por Pix',
  'Pix · no exchange': 'Pix · sem câmbio',
  'Allow this key to request Pix withdrawals (PIX OUT)': 'Permitir que esta chave solicite saques por Pix (PIX OUT)',
  'Anyone holding this key can send your balance to any Pix key. Give it only to the server that must do it. Keys created before cannot be given this permission.':
    'Quem tiver esta chave pode enviar o seu saldo para qualquer chave Pix. Entregue-a só ao servidor que precisa fazer isso. Chaves criadas antes não podem receber esta permissão.',
  'Remove Pix key {name}': 'Remover a chave Pix {name}',
  'Verify your identity and turn on two-factor authentication to withdraw in live mode.':
    'Verifique sua identidade e ative a verificação em duas etapas para sacar em produção.',
  'Add a Pix key in Settings and wait for it to be approved.': 'Adicione uma chave Pix em Configurações e aguarde a aprovação dela.',
  'The smallest amount a recipient can receive is {amount}.': 'O menor valor que um destinatário pode receber é {amount}.',
  'That amount is not valid.': 'Esse valor não é válido.',
  'With the fee, this is more than you can withdraw: {amount}.': 'Com a taxa, isso é mais do que você pode sacar: {amount}.',
  'The most you can withdraw at once is {amount}.': 'O máximo que você pode sacar de uma vez é {amount}.',
  'Pix withdrawal requested': 'Saque por Pix solicitado',
  'Test Pix withdrawal created': 'Saque de teste por Pix criado',
  '{amount} to {destination}. It is large, so our team checks it before it is sent.':
    '{amount} para {destination}. O valor é alto, então nossa equipe confere antes de enviar.',
  '{amount} to {destination}.': '{amount} para {destination}.',
  'Choose the Pix key that should receive the money.': 'Escolha a chave Pix que deve receber o dinheiro.',
  'Withdraw BRL by Pix': 'Sacar BRL por Pix',
  'The money is sent to your Pix key. A fee is added on top of what you ask for.':
    'O dinheiro é enviado para a sua chave Pix. Uma taxa é somada ao valor que você pedir.',
  'Add a Pix key': 'Adicionar uma chave Pix',
  'You have no approved Pix key yet. Add one in Settings; it is checked by our team before it can receive money.':
    'Você ainda não tem uma chave Pix aprovada. Adicione uma em Configurações; nossa equipe a confere antes de ela poder receber dinheiro.',
  'Choose a Pix key…': 'Escolha uma chave Pix…',
  'Amount the recipient receives (BRL)': 'Valor que o destinatário recebe (BRL)',
  '· Smallest: <b>{amount}</b>': '· Mínimo: <b>{amount}</b>',
  'Use the whole balance': 'Usar o saldo todo',
  'What will be sent': 'O que será enviado',
  'The recipient receives': 'O destinatário recebe',
  'Leaves your balance': 'Sai do seu saldo',
  'This amount is large: our team checks it before it is sent, so it may take a little longer.':
    'Este valor é alto: nossa equipe confere antes de enviar, então pode demorar um pouco mais.',
  'Live withdrawals are sent by our team and can be canceled while they are pending. A Pix payment cannot be undone once it is sent.':
    'Os saques em produção são enviados pela nossa equipe e podem ser cancelados enquanto estiverem pendentes. Um pagamento Pix não pode ser desfeito depois de enviado.',
  'Type of key': 'Tipo de chave',
  'Pick the kind of key you registered in your bank. A key is always read as the kind you pick.':
    'Escolha o tipo de chave que você cadastrou no seu banco. A chave é sempre lida como o tipo que você escolher.',
  'This is not a valid {type}. Check it for typos.': 'Este não é um {type} válido. Confira se há erros de digitação.',
  'Looks like a valid {type}.': 'Parece um {type} válido.',
  'This looks like a {type}.': 'Isto parece um {type}.',
  'Use {type}': 'Usar {type}',
  'Only for you, to recognise it. For example “Company account”.': 'Só para você, para reconhecê-la. Por exemplo, “Conta da empresa”.',
  'Check the key before you save': 'Confira a chave antes de salvar',
  'A Pix payment cannot be undone. Make sure the key is yours and belongs to the person or company that should receive your money.':
    'Um pagamento Pix não pode ser desfeito. Confirme que a chave é sua e pertence à pessoa ou empresa que deve receber o seu dinheiro.',
  'Add Pix key': 'Adicionar chave Pix',
  'PIX OUT is not enabled for your account. Contact support to ask for it.':
    'O PIX OUT não está liberado para a sua conta. Fale com o suporte para pedir.',
  'PIX OUT is allowed for your account but switched off. Switch it on to use it.':
    'O PIX OUT está liberado para a sua conta, mas desativado. Ative-o para usar.',
  'PIX OUT was switched on recently. For your security it starts working at {date}.':
    'O PIX OUT foi ativado há pouco. Para a sua segurança, ele passa a funcionar em {date}.',
  'PIX OUT was switched on recently. For your security it starts working after a short waiting period.':
    'O PIX OUT foi ativado há pouco. Para a sua segurança, ele passa a funcionar após um curto período de espera.',
  'Withdrawals are paused for a while because your password or two-factor authentication changed. This protects your money.':
    'Os saques estão pausados por um tempo porque sua senha ou a verificação em duas etapas mudou. Isso protege o seu dinheiro.',
  'Your account is blocked. Contact support.': 'Sua conta está bloqueada. Fale com o suporte.',
  'Complete identity verification to use PIX OUT.': 'Conclua a verificação de identidade para usar o PIX OUT.',
  'PIX OUT needs two-factor authentication on the account owner’s sign-in.':
    'O PIX OUT exige verificação em duas etapas no acesso do titular da conta.',
  'Let your own system send Pix withdrawals to any Pix key, through the API. Off by default.':
    'Deixe o seu próprio sistema enviar saques por Pix para qualquer chave Pix, pela API. Desativado por padrão.',
  'Try loading PIX OUT again': 'Tentar carregar o PIX OUT de novo',
  'We couldn’t load PIX OUT': 'Não foi possível carregar o PIX OUT',
  'Your servers can request Pix withdrawals.': 'Os seus servidores podem solicitar saques por Pix.',
  'Switching PIX OUT on or off needs a code from your authenticator app.':
    'Ativar ou desativar o PIX OUT exige um código do seu aplicativo autenticador.',
  'Switch off PIX OUT': 'Desativar o PIX OUT',
  'Switch on PIX OUT': 'Ativar o PIX OUT',
  'Only the account owner can switch PIX OUT on or off.': 'Só o titular da conta pode ativar ou desativar o PIX OUT.',
  'PIX OUT limits': 'Limites do PIX OUT',
  'Most per withdrawal': 'Máximo por saque',
  'Most every 24 hours': 'Máximo a cada 24 horas',
  'Most per hour': 'Máximo por hora',
  '{n} withdrawal|{n} withdrawals': '{n} saque|{n} saques',
  'Needs our approval from': 'Exige a nossa aprovação a partir de',
  'Only a live secret key created with the <b>PIX OUT permission</b> can request a Pix withdrawal: create it in <link>Developers</link>. A new key waits for a short period before it works, and large amounts are checked by our team first.':
    'Só uma chave secreta de produção criada com a <b>permissão PIX OUT</b> pode solicitar um saque por Pix: crie-a em <link>Desenvolvedores</link>. Uma chave nova espera um curto período antes de funcionar, e valores altos são conferidos antes pela nossa equipe.',
  'PIX OUT switched on': 'PIX OUT ativado',
  'PIX OUT switched off': 'PIX OUT desativado',
  'Switch on PIX OUT?': 'Ativar o PIX OUT?',
  'Switch off PIX OUT?': 'Desativar o PIX OUT?',
  'Your servers will be able to request Pix withdrawals to any Pix key with a secret key that has the PIX OUT permission.':
    'Os seus servidores poderão solicitar saques por Pix para qualquer chave Pix com uma chave secreta que tenha a permissão PIX OUT.',
  'Your servers will no longer be able to request Pix withdrawals. Withdrawals already requested are not affected.':
    'Os seus servidores não poderão mais solicitar saques por Pix. Os saques já solicitados não são afetados.',
  'Confirm PIX OUT change': 'Confirmar a mudança do PIX OUT',
  'After you switch it on there is a short waiting period before the API accepts anything. We will email everyone on your account.':
    'Depois de ativar, há um curto período de espera antes de a API aceitar qualquer pedido. Vamos avisar por e-mail todas as pessoas da sua conta.',
  'The 11 digits of the CPF.': 'Os 11 dígitos do CPF.',
  'The 14 characters of the CNPJ.': 'Os 14 caracteres do CNPJ.',
  'The e-mail address registered as a Pix key.': 'O endereço de e-mail cadastrado como chave Pix.',
  'Mobile phone': 'Celular',
  'The mobile number registered as a Pix key, with the area code.': 'O número de celular cadastrado como chave Pix, com DDD.',
  'Random key': 'Chave aleatória',
  'The 36-character random key shown in your bank app.': 'A chave aleatória de 36 caracteres mostrada no aplicativo do seu banco.',
  CPF: 'CPF',
  CNPJ: 'CNPJ',
  'E-mail': 'E-mail',
  '{name}’s Pix key': 'Chave Pix de {name}',
  'Main Pix key': 'Chave Pix principal',
  'Confirm your Pix key': 'Confirme a sua chave Pix',
  'Choose the kind of key and enter it. For your security we will ask for two codes before the key is submitted for review.':
    'Escolha o tipo de chave e informe-a. Para a sua segurança, pediremos dois códigos antes de enviar a chave para análise.',
  'Confirm Pix key': 'Confirmar chave Pix',
  'Your Pix key is now <b>in review</b>. Approval is a manual check: we will email you as soon as there is a decision. Live Pix withdrawals can go to it once it is approved; test withdrawals are not affected.':
    'Sua chave Pix agora está <b>em análise</b>. A aprovação é uma conferência manual: avisaremos por e-mail assim que houver uma decisão. Os saques por Pix em produção poderão ir para ela depois de aprovada; os saques de teste não são afetados.',
  'Where your live BRL withdrawals can be sent by Pix. You can have up to 5 keys. Keys are encrypted and only ever shown masked.':
    'Para onde os seus saques em BRL em produção podem ser enviados por Pix. Você pode ter até 5 chaves. As chaves são criptografadas e só aparecem mascaradas.',
  'Saved Pix keys': 'Chaves Pix salvas',
  'No Pix key yet.': 'Nenhuma chave Pix ainda.',
  'You have {n} Pix keys. Remove one to add another.': 'Você tem {n} chaves Pix. Remova uma para adicionar outra.',
  'A new key is checked by Cash.ew before it can receive live withdrawals, like a wallet, and it needs to be approved for a while before the first one. Pix withdrawals are in BRL, with no exchange. Test withdrawals are simulated: nothing is sent.':
    'Uma chave nova é conferida pela Cash.ew antes de poder receber saques em produção, como uma carteira, e precisa estar aprovada por um tempo antes do primeiro. Os saques por Pix são em BRL, sem câmbio. Os saques de teste são simulados: nada é enviado.',
  'Pix key removed': 'Chave Pix removida',
  'Remove this Pix key?': 'Remover esta chave Pix?',
  'Remove this rejected Pix key?': 'Remover esta chave Pix rejeitada?',
  'Remove Pix key': 'Remover chave Pix',
  'Live Pix withdrawals to it will not be possible any more until you add a key and it is approved. Withdrawals already requested are not affected. We will email you to confirm the change.':
    'Os saques por Pix em produção para ela deixarão de ser possíveis até você adicionar uma chave e ela ser aprovada. Os saques já solicitados não são afetados. Vamos avisar por e-mail para confirmar a mudança.',
  Name: 'Nome',
};
export default catalogue;
