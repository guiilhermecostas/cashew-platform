import type { Catalogue } from '../runtime';

/**
 * pt-BR: the texts that come FROM THE SERVER (error messages and field errors). The API answers in English with stable error codes; `ApiError` translates
 * the message where it is created (`tServer`): by exact text, or by an entry with {placeholders} that is matched against the message ("Try again in 5 minutes").
 * The keys are copied from the source; `npm run i18n:check-server` fails when the API gets a message that is not here. Entries in the second part are the
 * validation library's own wording (`Required`, `Expected string, received number`…), kept because a field error can carry them.
 * Values inside a message (a limit, a date, a country, an amount) are inserted as the server wrote them.
 */
const catalogue: Catalogue = {
  // ── Messages the API and the shared schemas produce (English as the server writes it; a {placeholder} stands for a value) ──
  // ── Pix (Brazil, ADR-0032) ──
  'A Pix code is already waiting to be paid on this link.': 'Já existe um código Pix aguardando pagamento neste link.',
  'A Pix payment can only be refunded in full': 'Um pagamento Pix só pode ser estornado por inteiro',
  'A Pix payment can only be refunded in full.': 'Um pagamento Pix só pode ser estornado por inteiro.',
  'A refund of this payment was already requested and is being processed.':
    'Já foi pedido um estorno deste pagamento e ele está sendo processado.',
  'BRL can only be paid with Pix': 'O BRL só pode ser pago com Pix',
  'CPF or CNPJ is required': 'CPF ou CNPJ é obrigatório',
  'Card payments are not available in BRL.': 'Pagamentos com cartão não estão disponíveis em BRL.',
  'Check the CPF or CNPJ': 'Confira o CPF ou CNPJ',
  'Check the e-mail': 'Confira o e-mail',
  'E-mail is required': 'O e-mail é obrigatório',
  'Enter a Brazilian mobile number with area code, e.g. (11) 91234-5678':
    'Informe um celular brasileiro com DDD, por exemplo (11) 91234-5678',
  'Enter a valid CPF or CNPJ': 'Informe um CPF ou CNPJ válido',
  'Enter an e-mail address.': 'Informe um endereço de e-mail.',
  'Pix could not process this request': 'O Pix não conseguiu processar esta solicitação',
  'Pix could not start this payment. Check the CPF or CNPJ and the e-mail and try again.':
    'O Pix não conseguiu iniciar este pagamento. Confira o CPF ou CNPJ e o e-mail e tente novamente.',
  'Pix could not start this payment. Check the details marked below and try again.':
    'O Pix não conseguiu iniciar este pagamento. Confira os dados indicados abaixo e tente novamente.',
  'Pix could not start this payment. Please try again in a moment. If it keeps happening, contact the store.':
    'O Pix não conseguiu iniciar este pagamento. Tente novamente em instantes. Se continuar, entre em contato com a loja.',
  'Pix is only available in BRL': 'O Pix só está disponível em BRL',
  'Pix is only available in BRL.': 'O Pix só está disponível em BRL.',
  'Pix is temporarily unavailable': 'O Pix está temporariamente indisponível',
  'Pix is temporarily unavailable. Please try again in a moment.': 'O Pix está temporariamente indisponível. Tente novamente em instantes.',
  'Pix is unavailable': 'O Pix está indisponível',
  'The payment partner did not accept these credentials. Check the authorization key and the store code, and that this server’s address is allowed there.':
    'O parceiro de pagamento não aceitou estas credenciais. Confira a chave de autorização e o código da loja, e se o endereço deste servidor está liberado lá.',
  'There are no Pix credentials saved in the console.': 'Não há credenciais do Pix salvas no console.',
  'This payment cannot be refunded now.': 'Este pagamento não pode ser estornado agora.',
  'This payment link can no longer be paid with Pix.': 'Este link de pagamento não pode mais ser pago com Pix.',
  'Too many Pix requests for this document. Please wait a while and try again.':
    'Muitas solicitações de Pix para este documento. Aguarde um pouco e tente novamente.',
  'Too many Pix requests for this payment link. Please wait a while and try again.':
    'Muitas solicitações de Pix para este link de pagamento. Aguarde um pouco e tente novamente.',
  'Type {ACQUIRER_LIVE_CONFIRMATION} to confirm a change of the Pix credentials.':
    'Digite {ACQUIRER_LIVE_CONFIRMATION} para confirmar a alteração das credenciais do Pix.',
  'Unsupported currency. Use "usd", "eur" or "brl".': 'Moeda não suportada. Use "usd", "eur" ou "brl".',
  'customer is only used for MB WAY and Pix': 'customer só é usado para o MB WAY e o Pix',
  // ── Face verification (ADR-0031) ──
  'A step ends after it starts': 'Cada etapa termina depois de começar',
  'Only an application that is under review can get a new e-mail.': 'Só uma solicitação em análise pode receber um novo e-mail.',
  'Please wait a moment before asking for another e-mail.': 'Aguarde um instante antes de pedir outro e-mail.',
  'Send the recording as video/webm or video/mp4.': 'Envie a gravação como video/webm ou video/mp4.',
  'There is no recording for this application.': 'Não há gravação para esta solicitação.',
  'The face verification does not apply to this account.': 'A verificação facial não se aplica a esta conta.',
  'The face verification has not been recorded yet.': 'A verificação facial ainda não foi gravada.',
  'The face verification is not available.': 'A verificação facial não está disponível.',
  'The face verification was already recorded.': 'A verificação facial já foi gravada.',
  'The recording details are not valid.': 'Os dados da gravação não são válidos.',
  'The recording does not match the steps that were asked.': 'A gravação não corresponde às etapas pedidas.',
  'The recording is empty.': 'A gravação está vazia.',
  'The recording is not a valid video.': 'A gravação não é um vídeo válido.',
  'The recording is too large.': 'A gravação é grande demais.',
  'The steps are not in the expected order': 'As etapas não estão na ordem esperada',
  'The verification is not waiting for review.': 'A verificação não está aguardando análise.',
  'There is no e-mail address on file to send the link to.': 'Não há um endereço de e-mail cadastrado para enviar o link.',
  'This link is not valid or has expired.': 'Este link não é válido ou expirou.',
  'This recording was already sent. You can close this page.': 'Esta gravação já foi enviada. Você pode fechar esta página.',
  'Too many e-mails were sent for this application. Please try again in a while.':
    'Foram enviados e-mails demais para esta solicitação. Tente novamente daqui a pouco.',
  'We could not send the e-mail. Please try again in a moment.': 'Não foi possível enviar o e-mail. Tente novamente em instantes.',
  'Your consent is needed to send the recording.': 'Precisamos do seu consentimento para enviar a gravação.',
  'A request with this Idempotency-Key is still being processed.': 'Uma requisição com este Idempotency-Key ainda está sendo processada.',
  'Add a payout wallet in Settings > Payouts and choose it before requesting a withdrawal.':
    'Adicione uma carteira em Configurações > Saques e escolha-a antes de solicitar um saque.',
  'Amount is required': 'O valor é obrigatório',
  'Amount must be an integer in minor units (cents)': 'O valor deve ser um número inteiro em centavos',
  'An account can have up to {MAX_TEAM_MEMBERS} people, counting pending invitations.':
    'Uma conta pode ter até {MAX_TEAM_MEMBERS} pessoas, contando os convites pendentes.',
  'An MB WAY payment is already waiting for the customer’s approval on this link.':
    'Já existe um pagamento MB WAY aguardando a aprovação do cliente neste link.',
  'API key not found.': 'Chave de API não encontrada.',
  'At most 10 metadata keys': 'No máximo 10 chaves de metadados',
  'Attach a file in the "file" field.': 'Anexe um arquivo no campo "file".',
  'Avoid keyboard or alphabet sequences.': 'Evite sequências do teclado ou do alfabeto.',
  'Avoid repeating a single character.': 'Evite repetir um único caractere.',
  'Business type does not match step 1.': 'O tipo de empresa não corresponde ao da etapa 1.',
  'Check the NIF': 'Confira o NIF',
  'Check the phone number': 'Confira o número de telefone',
  'Choose 7, 30, 90 or 365 days.': 'Escolha 7, 30, 90 ou 365 dias.',
  'Choose a password you have not used before.': 'Escolha uma senha que você ainda não usou.',
  'Choose a password you have not used here': 'Escolha uma senha que você ainda não usou aqui',
  'Choose a range of at most {PAYMENT_MAX_RANGE_DAYS} days': 'Escolha um período de no máximo {PAYMENT_MAX_RANGE_DAYS} dias',
  'Choose at least one permission': 'Escolha pelo menos uma permissão',
  'Choose at least one permission.': 'Escolha pelo menos uma permissão.',
  'Complete every step before submitting.': 'Conclua todas as etapas antes de enviar.',
  'Complete identity verification before changing payout accounts here.':
    'Conclua a verificação de identidade antes de alterar carteiras de saque aqui.',
  'Complete identity verification to use live mode.': 'Conclua a verificação de identidade para usar o modo de produção.',
  'Complete the business step first.': 'Conclua primeiro a etapa da empresa.',
  'Confirm your password to continue.': 'Confirme sua senha para continuar.',
  'Currency is required': 'A moeda é obrigatória',
  'customer (name, phone and taxId) is required for MB WAY': 'customer (name, phone e taxId) é obrigatório para o MB WAY',
  'customer is only used for MB WAY': 'customer só é usado para o MB WAY',
  'Delivery not found.': 'Entrega não encontrada.',
  'Document not found.': 'Documento não encontrado.',
  'Does not match the business type you selected': 'Não corresponde ao tipo de empresa que você selecionou',
  'Enter a Portuguese mobile number, e.g. +351 912 345 678': 'Informe um celular português, por exemplo +351 912 345 678',
  'Enter a valid email address': 'Informe um e-mail válido',
  'Enter a valid phone number': 'Informe um telefone válido',
  'Enter a valid phone number for the selected country': 'Informe um telefone válido para o país selecionado',
  'Enter a valid Portuguese NIF (9 digits)': 'Informe um NIF português válido (9 dígitos)',
  'Enter a valid transaction hash for this network.': 'Informe um hash de transação válido para esta rede.',
  'Enter a valid {name} address. {addressHint}': 'Informe um endereço {name} válido. {addressHint}',
  'Enter something to search for': 'Digite algo para buscar',
  'Enter the 6-digit code': 'Informe o código de 6 dígitos',
  'Enter the 6-digit code from your authenticator app.': 'Informe o código de 6 dígitos do seu app autenticador.',
  'Enter the customer’s full name': 'Informe o nome completo do cliente',
  'Enter the transaction hash': 'Informe o hash da transação',
  'Enter the wallet address': 'Informe o endereço da carteira',
  '{currency} balances cannot be withdrawn yet: the exchange rate has not been set. Please contact support.':
    'Os saldos em {currency} ainda não podem ser sacados: a taxa de câmbio não foi definida. Entre em contato com o suporte.',
  'Pix is only charged in BRL': 'O Pix só é cobrado em BRL',
  'BRL payments are only made with Pix': 'Pagamentos em BRL só são feitos com Pix',
  'Event not found.': 'Evento não encontrado.',
  'Fee rule not found.': 'Regra de taxa não encontrada.',
  'Give the merchant a reason': 'Informe um motivo ao lojista',
  'Includes access you do not have': 'Inclui acessos que você não tem',
  'Incorrect email or password.': 'E-mail ou senha incorretos.',
  'Incorrect password': 'Senha incorreta',
  'Incorrect password.': 'Senha incorreta.',
  'Invalid API key.': 'Chave de API inválida.',
  'Invalid characters': 'Caracteres inválidos',
  'Invalid characters in the request.': 'A requisição contém caracteres inválidos.',
  'Invalid code': 'Código inválido',
  'Invalid cursor': 'Cursor inválido',
  'Invalid cursor.': 'Cursor inválido.',
  'Invalid Idempotency-Key header.': 'Cabeçalho Idempotency-Key inválido.',
  'Invalid merchant id': 'ID de lojista inválido',
  'Invalid payout account': 'Carteira de saque inválida',
  'Invalid request.': 'Requisição inválida.',
  'Invalid webhook request.': 'Requisição de webhook inválida.',
  'Invitation not found.': 'Convite não encontrado.',
  'List each payment method once': 'Liste cada forma de pagamento uma única vez',
  'List each permission once': 'Liste cada permissão uma única vez',
  'Live mode unlocks after your identity verification is approved.':
    'O modo de produção é liberado depois que sua verificação de identidade for aprovada.',
  'MB WAY could not start this payment. Check the phone number and NIF and try again.':
    'O MB WAY não conseguiu iniciar este pagamento. Confira o telefone e o NIF e tente novamente.',
  'MB WAY is only available in EUR': 'O MB WAY só está disponível em EUR',
  'MB WAY is only available in EUR.': 'O MB WAY só está disponível em EUR.',
  'MB WAY is temporarily unavailable. Please try again in a moment.':
    'O MB WAY está temporariamente indisponível. Tente novamente em instantes.',
  'MB WAY is unavailable': 'O MB WAY está indisponível',
  'MB WAY payments cannot be refunded through the API. The money is returned outside Cash.ew: contact support to arrange it.':
    'Pagamentos MB WAY não podem ser reembolsados pela API. O dinheiro é devolvido fora do Cash.ew: entre em contato com o suporte para combinar.',
  'Merchant not found.': 'Lojista não encontrado.',
  'Minimum amount is {MIN_CHARGE} (0.50)': 'O valor mínimo é {MIN_CHARGE} (0,50)',
  'Missing Origin header.': 'Cabeçalho Origin ausente.',
  'Must be different': 'Deve ser diferente',
  'Must be larger than the withdrawal fee': 'Deve ser maior que a taxa de saque',
  'Name is required': 'O nome é obrigatório',
  'NIF is required': 'O NIF é obrigatório',
  'Not a valid time zone.': 'Fuso horário inválido.',
  'Not a valid transaction hash for this network': 'Hash de transação inválido para esta rede',
  'Not found.': 'Não encontrado.',
  'Nothing to change': 'Nada para alterar',
  'Notification not found.': 'Notificação não encontrada.',
  'One of the codes is not correct. Check both and try again.': 'Um dos códigos não está correto. Confira os dois e tente novamente.',
  'Only a payout account that is in review can be approved.': 'Somente uma carteira em análise pode ser aprovada.',
  'Only a payout account that is in review can be rejected.': 'Somente uma carteira em análise pode ser rejeitada.',
  'Only a pending or in-transit withdrawal can be completed.': 'Somente um saque pendente ou em trânsito pode ser concluído.',
  'Only a pending or in-transit withdrawal can be failed.': 'Somente um saque pendente ou em trânsito pode ser marcado como falho.',
  'Only a pending or in-transit withdrawal has an address to send to.':
    'Somente um saque pendente ou em trânsito tem um endereço de destino.',
  'Only a pending withdrawal can be started.': 'Somente um saque pendente pode ser iniciado.',
  'Only applications that are under review can be rejected.': 'Somente solicitações em análise podem ser rejeitadas.',
  'Only PDF, JPEG or PNG files are accepted.': 'Somente arquivos PDF, JPEG ou PNG são aceitos.',
  'Only succeeded payments can be refunded.': 'Somente pagamentos aprovados podem ser reembolsados.',
  'Only succeeded payments that are not fully refunded can be refunded.':
    'Somente pagamentos aprovados que ainda não foram totalmente reembolsados podem ser reembolsados.',
  'Only test payments can be refunded here.': 'Somente pagamentos de teste podem ser reembolsados aqui.',
  'Payment not found.': 'Pagamento não encontrado.',
  'Payment session not found.': 'Sessão de pagamento não encontrada.',
  'Payout account not found.': 'Carteira de saque não encontrada.',
  'Phone is required': 'O telefone é obrigatório',
  'Please check the highlighted fields.': 'Verifique os campos destacados.',
  'Please sign in to continue.': 'Entre na sua conta para continuar.',
  'Please wait a moment before asking for another code.': 'Aguarde um instante antes de pedir outro código.',
  'Please wait {secs} seconds before asking for another code.': 'Aguarde {secs} segundos antes de pedir outro código.',
  'Received an unexpected response from the server.': 'Recebemos uma resposta inesperada do servidor.',
  'Remove special characters from the search': 'Remova caracteres especiais da busca',
  'Request is too large.': 'A requisição é grande demais.',
  'Request origin is not allowed.': 'A origem da requisição não é permitida.',
  Required: 'Obrigatório',
  'Required: 16-64 characters': 'Obrigatório: de 16 a 64 caracteres',
  'Sample events can only be sent to test-mode endpoints. Use the connection test for a live endpoint.':
    'Eventos de exemplo só podem ser enviados a endpoints em modo de teste. Use o teste de conexão em um endpoint de produção.',
  'Send an Idempotency-Key header: 16 to 64 characters (letters, digits, - and _), new for every withdrawal.':
    'Envie um cabeçalho Idempotency-Key: de 16 a 64 caracteres (letras, números, - e _), novo a cada saque.',
  'Send either paymentMethod or paymentMethods, not both': 'Envie paymentMethod ou paymentMethods, não os dois',
  'Send the document as multipart/form-data.': 'Envie o documento como multipart/form-data.',
  'Session not found.': 'Sessão não encontrada.',
  'Something went wrong on our side. Please try again.': 'Algo deu errado do nosso lado. Tente novamente.',
  'Something went wrong. Please try again.': 'Algo deu errado. Tente novamente.',
  'Start by completing the first step.': 'Comece concluindo a primeira etapa.',
  'Start the setup again to get a new QR code.': 'Inicie a configuração novamente para gerar um novo QR code.',
  'Team member not found.': 'Membro da equipe não encontrado.',
  'That code is not correct': 'Esse código não está correto',
  'That code is not correct.': 'Esse código não está correto.',
  'That code is not valid': 'Esse código não é válido',
  'That code is not valid.': 'Esse código não é válido.',
  'That code is not valid. Check the app and try again.': 'Esse código não é válido. Confira o app e tente novamente.',
  'That code is not valid. Check your authenticator app and try again.':
    'Esse código não é válido. Confira seu app autenticador e tente novamente.',
  'That code is not valid. Try again.': 'Esse código não é válido. Tente novamente.',
  'That is your own address.': 'Este é o seu próprio e-mail.',
  'The access of the account owner cannot be changed.': 'O acesso do titular da conta não pode ser alterado.',
  'The amount must be larger than the withdrawal fee.': 'O valor deve ser maior que a taxa de saque.',
  'The card processing service is temporarily unavailable. Please try again.':
    'O serviço de processamento de cartões está temporariamente indisponível. Tente novamente.',
  'The daily limit cannot be below the limit of one withdrawal': 'O limite diário não pode ser menor que o limite de um saque',
  'The end of the range must be after its start': 'O fim do período deve ser depois do início',
  'The fee or the exchange rate changed. Review the new amount and try again.':
    'A taxa ou o câmbio mudou. Confira o novo valor e tente novamente.',
  'The file content does not match its type.': 'O conteúdo do arquivo não corresponde ao seu tipo.',
  'The file is empty.': 'O arquivo está vazio.',
  'The file is larger than 5 MB.': 'O arquivo é maior que 5 MB.',
  'The MB WAY simulator has no webhooks': 'O simulador do MB WAY não tem webhooks',
  'The minimum withdrawal is {formatWithdrawalAmount}': 'O saque mínimo é {formatWithdrawalAmount}',
  'The minimum withdrawal is {formatWithdrawalAmount}.': 'O saque mínimo é {formatWithdrawalAmount}.',
  'The most you can withdraw at once is {formatWithdrawalAmount}': 'O máximo que você pode sacar de uma vez é {formatWithdrawalAmount}',
  'The most you can withdraw at once is {formatWithdrawalAmount}.': 'O máximo que você pode sacar de uma vez é {formatWithdrawalAmount}.',
  "The platform's rate for a currency cannot be deleted: edit it instead.":
    'A taxa da plataforma para uma moeda não pode ser excluída: edite-a.',
  'The refund exceeds the refundable amount ({remaining} remaining).': 'O reembolso excede o valor reembolsável (restam {remaining}).',
  'The request contains a list that is too long.': 'A requisição contém uma lista longa demais.',
  'The request is nested too deeply.': 'A requisição tem aninhamento profundo demais.',
  'The request is too complex.': 'A requisição é complexa demais.',
  'The upload failed. Please try again.': 'O envio falhou. Tente novamente.',
  'The upload was cancelled.': 'O envio foi cancelado.',
  'The upload was rejected.': 'O envio foi rejeitado.',
  'There are already {MAX_PENDING_TEAM_INVITES} pending invitations. Revoke some first.':
    'Já existem {MAX_PENDING_TEAM_INVITES} convites pendentes. Revogue alguns primeiro.',
  'There are too many withdrawals in this period. Choose a shorter one.': 'Há saques demais neste período. Escolha um período mais curto.',
  'There is already a pending invitation for this address. Re-send or revoke it.':
    'Já existe um convite pendente para este e-mail. Reenvie ou revogue o convite.',
  'This account is blocked. Contact support@cajusub.com.br.': 'Esta conta está bloqueada. Entre em contato com support@cajusub.com.br.',
  'This document is a single file.': 'Este documento é um arquivo único.',
  'This document is not needed for your business type.': 'Este documento não é necessário para o seu tipo de empresa.',
  'This endpoint is disabled. Re-enable it to send events again.': 'Este endpoint está desativado. Reative-o para voltar a enviar eventos.',
  'This Idempotency-Key was already used for a different withdrawal request. Use a new key for a new request.':
    'Este Idempotency-Key já foi usado em outra solicitação de saque. Use uma chave nova para uma nova solicitação.',
  'This Idempotency-Key was already used with a different request.': 'Este Idempotency-Key já foi usado em uma requisição diferente.',
  'This invitation link is not valid': 'Este link de convite não é válido',
  'This invitation link is not valid or has expired.': 'Este link de convite não é válido ou expirou.',
  'The file could not be downloaded.': 'Não foi possível baixar o arquivo.',
  'The file is larger than {limitMb} MB.': 'O arquivo é maior que {limitMb} MB.',
  'This kind of file cannot be shared here. Documents, spreadsheets, presentations, pictures, videos, text files and zip archives can.':
    'Este tipo de arquivo não pode ser compartilhado aqui. Documentos, planilhas, apresentações, imagens, vídeos, arquivos de texto e arquivos zip podem.',
  'This file is a program or a script and cannot be shared.': 'Este arquivo é um programa ou um script e não pode ser compartilhado.',
  'The content of this file is not what its name says.': 'O conteúdo deste arquivo não é o que o nome diz.',
  'This file does not exist or the meeting has ended.': 'Este arquivo não existe ou a reunião já terminou.',
  'Only an administrator can allow others to share files.':
    'Somente um administrador pode permitir que outras pessoas compartilhem arquivos.',
  'An administrator can always share files.': 'Um administrador sempre pode compartilhar arquivos.',
  'This meeting already has the most files it can hold.': 'Esta reunião já tem o máximo de arquivos que pode guardar.',
  'This meeting has no room left for more files.': 'Esta reunião não tem mais espaço para arquivos.',
  'You cannot share files in this meeting. An administrator can allow it.':
    'Você não pode compartilhar arquivos nesta reunião. Um administrador pode permitir.',
  'You are sharing files too fast. Wait a moment.': 'Você está compartilhando arquivos rápido demais. Aguarde um instante.',
  'Send the file as multipart/form-data.': 'Envie o arquivo como multipart/form-data.',
  'This reset link is not valid or has expired.': 'Este link de redefinição não é válido ou expirou.',
  'You cannot reset your own sign-in. Ask another administrator, or change your password from your account.':
    'Você não pode redefinir o seu próprio acesso. Peça a outro administrador ou troque a senha na sua conta.',
  'This member is disabled. Enable them first.': 'Este membro está desativado. Ative-o primeiro.',
  'There is no reset in progress for this member.': 'Não há redefinição em andamento para este membro.',
  'This link was sent a moment ago. Wait a minute before sending it again.':
    'Este link foi enviado há instantes. Aguarde um minuto antes de enviá-lo de novo.',
  'This reset was already sent several times. Cancel it and start a new one.':
    'Esta redefinição já foi enviada várias vezes. Cancele-a e inicie uma nova.',
  'This invitation was already accepted.': 'Este convite já foi aceito.',
  'This invitation was already accepted. Remove the member instead.': 'Este convite já foi aceito. Remova o membro.',
  'This invitation was already sent several times. Revoke it and create a new one.':
    'Este convite já foi enviado várias vezes. Revogue-o e crie um novo.',
  'This invitation was revoked. Create a new one.': 'Este convite foi revogado. Crie um novo.',
  'This invitation was sent a moment ago. Wait a minute before sending it again.':
    'Este convite foi enviado há pouco. Aguarde um minuto antes de enviá-lo novamente.',
  'This merchant is blocked. Unblock it first, or fail the withdrawal to return the amount to its balance.':
    'Este lojista está bloqueado. Desbloqueie-o primeiro ou marque o saque como falho para devolver o valor ao saldo.',
  'This password is too common. Choose something harder to guess.': 'Esta senha é muito comum. Escolha algo mais difícil de adivinhar.',
  'This payment has no provider reference.': 'Este pagamento não tem referência do provedor.',
  'This payment link can no longer be paid with MB WAY.': 'Este link de pagamento não pode mais ser pago com MB WAY.',
  'This payment link can no longer be paid.': 'Este link de pagamento não pode mais ser pago.',
  'This person has access you do not have yourself, so you cannot manage them.':
    'Esta pessoa tem acessos que você mesmo não tem, então você não pode gerenciá-la.',
  'This person is already on your team.': 'Esta pessoa já faz parte da sua equipe.',
  'This refund could not be processed.': 'Não foi possível processar este reembolso.',
  'This request expired. Please start again.': 'Esta solicitação expirou. Comece novamente.',
  'This reset link is invalid or has expired.': 'Este link de redefinição é inválido ou expirou.',
  'This sign-in attempt expired. Please start again.': 'Esta tentativa de entrada expirou. Comece novamente.',
  'This sign-up expired. Please start again.': 'Este cadastro expirou. Comece novamente.',
  'This transaction hash is already attached to another withdrawal.': 'Este hash de transação já está vinculado a outro saque.',
  'This type of document is not accepted in {COUNTRIES}. Choose one of the listed documents.':
    'Este tipo de documento não é aceito em {COUNTRIES}. Escolha um dos documentos listados.',
  'This unsubscribe link is not valid.': 'Este link de cancelamento de inscrição não é válido.',
  'This verification link is invalid or has expired.': 'Este link de verificação é inválido ou expirou.',
  'This wallet is already registered on your account (in review or approved).':
    'Esta carteira já está cadastrada na sua conta (em análise ou aprovada).',
  'This wallet is still in review. Live withdrawals unlock once it is approved.':
    'Esta carteira ainda está em análise. Os saques em produção são liberados quando ela for aprovada.',
  'This wallet was approved recently. For your security it can receive withdrawals from {utcText}.':
    'Esta carteira foi aprovada há pouco. Por segurança, ela poderá receber saques a partir de {utcText}.',
  'This wallet was not approved. Add a different wallet in Settings > Payouts.':
    'Esta carteira não foi aprovada. Adicione outra carteira em Configurações > Saques.',
  'This wallet was not approved: {rejection_reason}. Add a different wallet in Settings > Payouts.':
    'Esta carteira não foi aprovada: {rejection_reason}. Adicione outra carteira em Configurações > Saques.',
  'This withdrawal can no longer be canceled: it is already being processed.':
    'Este saque não pode mais ser cancelado: ele já está em processamento.',
  'This withdrawal was already completed with a different transaction hash.': 'Este saque já foi concluído com outro hash de transação.',
  'This withdrawal was changed by someone else. Reload and try again.':
    'Este saque foi alterado por outra pessoa. Recarregue e tente novamente.',
  'Too many attempts. Please wait a while and try again.': 'Muitas tentativas. Aguarde um pouco e tente novamente.',
  'Too many codes were requested. Please start again.': 'Foram solicitados códigos demais. Comece novamente.',
  'Too many failed attempts. Try again in {secs} minute.': 'Muitas tentativas malsucedidas. Tente novamente em {secs} minuto.',
  'Too many failed attempts. Try again in {secs} minutes.': 'Muitas tentativas malsucedidas. Tente novamente em {secs} minutos.',
  'Too many incorrect codes. Please start again.': 'Códigos incorretos demais. Comece novamente.',
  'Too many invitations. Please wait a while and try again.': 'Convites demais. Aguarde um pouco e tente novamente.',
  'Too many MB WAY requests for this payment link. Please wait a while and try again.':
    'Muitas solicitações de MB WAY para este link de pagamento. Aguarde um pouco e tente novamente.',
  'Too many MB WAY requests for this phone number. Please wait a while and try again.':
    'Muitas solicitações de MB WAY para este número de telefone. Aguarde um pouco e tente novamente.',
  'Too many report requests. Please wait a moment and try again.':
    'Muitas solicitações de relatório. Aguarde um instante e tente novamente.',
  'Too many requests. Please wait a moment and try again.': 'Muitas requisições. Aguarde um instante e tente novamente.',
  'Too many uploads from your network. Please try again in a while.': 'Envios demais a partir da sua rede. Tente novamente daqui a pouco.',
  'Too many withdrawal attempts. Please wait a while and try again.': 'Muitas tentativas de saque. Aguarde um pouco e tente novamente.',
  'Turn on two-factor authentication before changing payout accounts.':
    'Ative a verificação em duas etapas antes de alterar carteiras de saque.',
  'Turn on two-factor authentication before managing your team.': 'Ative a verificação em duas etapas antes de gerenciar sua equipe.',
  'Turn on two-factor authentication in Settings > Security before sending live withdrawals.':
    'Ative a verificação em duas etapas em Configurações > Segurança antes de fazer saques em produção.',
  'Two-factor authentication is already enabled.': 'A verificação em duas etapas já está ativada.',
  'Two-factor authentication is not enabled.': 'A verificação em duas etapas não está ativada.',
  'Type {FULL_ACCESS_CONFIRMATION}': 'Digite {FULL_ACCESS_CONFIRMATION}',
  'Type {FULL_ACCESS_CONFIRMATION} to give full access.': 'Digite {FULL_ACCESS_CONFIRMATION} para conceder acesso total.',
  'Unexpected form field.': 'Campo de formulário inesperado.',
  'Unknown document kind': 'Tipo de documento desconhecido',
  'Unsupported currency. Use "usd" or "eur".': 'Moeda não suportada. Use "usd" ou "eur".',
  'Upload exactly one file in the "file" field.': 'Envie exatamente um arquivo no campo "file".',
  'Upload the front and the back as separate files.': 'Envie a frente e o verso como arquivos separados.',
  'Uploads are paused for a moment. Please try again shortly.': 'Os envios estão pausados por um momento. Tente novamente em breve.',
  'URL must start with https://': 'A URL deve começar com https://',
  'Use 1 to 64 characters: letters, numbers, "_" or "-"': 'Use de 1 a 64 caracteres: letras, números, "_" ou "-"',
  'Use a real date as YYYY-MM-DD.': 'Use uma data real no formato AAAA-MM-DD.',
  'Use a wider variety of characters.': 'Use uma variedade maior de caracteres.',
  'Use an https:// URL': 'Use uma URL https://',
  'Use an in-app path such as /balances': 'Use um caminho interno do app, como /balances',
  'Use at least 12 characters': 'Use pelo menos 12 caracteres',
  'Use at most 128 characters': 'Use no máximo 128 caracteres',
  'Use at most {PAYMENT_SEARCH_MAX_LENGTH} characters': 'Use no máximo {PAYMENT_SEARCH_MAX_LENGTH} caracteres',
  'Use at most {PAYMENT_SEARCH_MAX_TERMS} words': 'Use no máximo {PAYMENT_SEARCH_MAX_TERMS} palavras',
  'Use letters, numbers, "_", "." or "-"': 'Use letras, números, "_", "." ou "-"',
  'Use YYYY-MM-DD': 'Use AAAA-MM-DD',
  'Verify the business first: a payout account can only be approved for a verified business.':
    'Verifique a empresa primeiro: uma carteira de saque só pode ser aprovada para uma empresa verificada.',
  'Verify your email address to cancel a withdrawal.': 'Confirme seu e-mail para cancelar um saque.',
  'Verify your email address to continue.': 'Confirme seu e-mail para continuar.',
  'Verify your email address to withdraw.': 'Confirme seu e-mail para sacar.',
  'We cannot store documents right now. Please try again later.': 'Não é possível armazenar documentos agora. Tente novamente mais tarde.',
  'We could not reach Cash.ew. Check your connection and try again.':
    'Não foi possível conectar ao Cash.ew. Verifique sua conexão e tente novamente.',
  'Webhook endpoint is not configured.': 'O endpoint de webhook não está configurado.',
  'Webhook not found.': 'Webhook não encontrado.',
  'Withdrawal not found.': 'Saque não encontrado.',
  'Withdrawals are paused until {utcText} because your password or two-factor authentication changed recently. This protects your money.':
    'Os saques estão pausados até {utcText} porque sua senha ou sua verificação em duas etapas foi alterada recentemente. Isso protege o seu dinheiro.',
  'Write the reason for the block': 'Escreva o motivo do bloqueio',
  'You can have at most {MAX_ACTIVE_KEYS} active API keys. Revoke one first.':
    'Você pode ter no máximo {MAX_ACTIVE_KEYS} chaves de API ativas. Revogue uma primeiro.',
  'You can have at most {maxEndpointsPerMode} {mode} webhook endpoints.':
    'Você pode ter no máximo {maxEndpointsPerMode} endpoints de webhook em modo {mode}.',
  'You can have up to {MAX_ACTIVE_PAYOUT_ACCOUNTS} payout wallets at a time. Remove one to add another.':
    'Você pode ter até {MAX_ACTIVE_PAYOUT_ACCOUNTS} carteiras de saque ao mesmo tempo. Remova uma para adicionar outra.',
  'You can only give access you have yourself.': 'Você só pode conceder acessos que você mesmo tem.',
  'You can upload at most {MAX_DOCUMENTS} documents.': 'Você pode enviar no máximo {MAX_DOCUMENTS} documentos.',
  'You cannot change your own access.': 'Você não pode alterar o seu próprio acesso.',
  'You do not have access to this resource.': 'Você não tem acesso a este recurso.',
  'You must accept the terms to continue': 'Você precisa aceitar os termos para continuar',
  'You must be at least 18 years old': 'Você precisa ter pelo menos 18 anos',
  'Your access does not include this.': 'Seu acesso não inclui esta ação.',
  'Your account is already verified.': 'Sua conta já está verificada.',
  'Your account is already verified. Manage payout accounts in Settings > Payouts.':
    'Sua conta já está verificada. Gerencie as carteiras de saque em Configurações > Saques.',
  'Your application is already under review.': 'Sua solicitação já está em análise.',
  'Your available balance is too low for this withdrawal.': 'Seu saldo disponível é insuficiente para este saque.',
  'Your current password is incorrect.': 'Sua senha atual está incorreta.',
  'Your limit is {formatWithdrawalAmount} every 24 hours. You can still withdraw {formatWithdrawalAmount2} now.':
    'Seu limite é de {formatWithdrawalAmount} a cada 24 horas. Você ainda pode sacar {formatWithdrawalAmount2} agora.',
  'Your password should not contain your email address.': 'Sua senha não deve conter o seu e-mail.',
  'Your password should not contain your name.': 'Sua senha não deve conter o seu nome.',
  'Your role does not include this. Ask the account owner for access.': 'Seu perfil não inclui esta ação. Peça acesso ao titular da conta.',
  'Your session needs to be refreshed. Reload the page and try again.':
    'Sua sessão precisa ser atualizada. Recarregue a página e tente novamente.',
  'Your verification is under review and cannot be changed right now.': 'Sua verificação está em análise e não pode ser alterada agora.',

  // ── Default messages of the validation library, which reach a person as a field error when the schema has no text of its own ──
  'Array must contain at least {n} element(s)': 'Informe pelo menos {n} item(ns)',
  'Array must contain at most {n} element(s)': 'Informe no máximo {n} item(ns)',
  'Expected integer, received float': 'Informe um número inteiro',
  'Expected {expected}, received {received}': 'Esperado {expected}, recebido {received}',
  Invalid: 'Inválido',
  'Invalid date': 'Data inválida',
  'Invalid discriminator value. Expected {expected}': 'Valor inválido. Esperado {expected}',
  'Invalid email': 'E-mail inválido',
  'Invalid enum value. Expected {expected}, received {received}': 'Valor inválido. Esperado {expected}, recebido {received}',
  'Invalid input': 'Valor inválido',
  'Invalid literal value, expected {expected}': 'Valor inválido, esperado {expected}',
  'Invalid url': 'URL inválida',
  'Invalid uuid': 'Identificador inválido',
  'Number must be a multiple of {n}': 'O número deve ser múltiplo de {n}',
  'Number must be finite': 'O número deve ser finito',
  'Number must be greater than or equal to {n}': 'O número deve ser maior ou igual a {n}',
  'Number must be greater than {n}': 'O número deve ser maior que {n}',
  'Number must be less than or equal to {n}': 'O número deve ser menor ou igual a {n}',
  'Number must be less than {n}': 'O número deve ser menor que {n}',
  'String must contain at least {n} character(s)': 'Use pelo menos {n} caractere(s)',
  'String must contain at most {n} character(s)': 'Use no máximo {n} caractere(s)',
  'String must contain exactly {n} character(s)': 'Use exatamente {n} caractere(s)',
  'Unrecognized key(s) in object: {keys}': 'Campos não reconhecidos: {keys}',
  // chargebacks (ADR-0029)
  'This payment already has a chargeback.': 'Este pagamento já tem um chargeback.',
  'Only a succeeded payment can be disputed.': 'Somente um pagamento aprovado pode ser contestado.',
  'The disputed amount cannot be more than the payment.': 'O valor contestado não pode ser maior que o pagamento.',
  'Must be between 1 and the payment amount': 'Deve estar entre 1 e o valor do pagamento',
  'Chargeback not found.': 'Chargeback não encontrado.',
  'This chargeback was already decided.': 'Este chargeback já foi decidido.',
  'This chargeback is closed: it can no longer be answered.': 'Este chargeback está encerrado: não pode mais ser respondido.',
  'Check the filters.': 'Verifique os filtros.',
  'Not a valid date': 'Data inválida',
  'This payment has a chargeback, so it cannot be refunded.': 'Este pagamento tem um chargeback, então não pode ser reembolsado.',
  'Remove special characters from the text': 'Remova os caracteres especiais do texto',
  'Use at most {toLocaleString} characters': 'Use no máximo {toLocaleString} caracteres',
  'Explain why this chargeback should be reversed (at least {contestMinChars} characters)':
    'Explique por que este chargeback deve ser revertido (pelo menos {contestMinChars} caracteres)',
  'Write a note': 'Escreva uma nota',
  'An amount can only be released from one reserve': 'Um valor só pode ser liberado de uma retenção',
  'Choose one reserve or one merchant': 'Escolha uma retenção ou um lojista',
  'Say why (at least 10 characters)': 'Diga o motivo (pelo menos 10 caracteres)',

  // ── Staff console (/admin): acquirer credentials, reserves, staff, invitations, notifications, campaigns ──
  'Type {ACQUIRER_LIVE_CONFIRMATION} to confirm a change of the MB WAY credentials.':
    'Digite {ACQUIRER_LIVE_CONFIRMATION} para confirmar a alteração das credenciais do MB WAY.',
  'Type {ACQUIRER_LIVE_CONFIRMATION} to confirm': 'Digite {ACQUIRER_LIVE_CONFIRMATION} para confirmar',
  'The payment partner did not accept these credentials. Check the Client ID and the secret key.':
    'O parceiro de pagamento não aceitou estas credenciais. Confira o Client ID e a chave secreta.',
  'Check the Client ID': 'Confira o Client ID',
  'The partner did not accept these credentials': 'O parceiro não aceitou estas credenciais',
  'The payment partner could not be reached to verify the credentials. Nothing was saved. Try again.':
    'Não foi possível conectar ao parceiro de pagamento para verificar as credenciais. Nada foi salvo. Tente novamente.',
  'There are no MB WAY credentials saved in the console.': 'Não há credenciais do MB WAY salvas no console.',
  'Type {ACQUIRER_LIVE_CONFIRMATION} to confirm a change of live keys.':
    'Digite {ACQUIRER_LIVE_CONFIRMATION} para confirmar a alteração das chaves de produção.',
  'Stripe could not be reached to verify the keys. Nothing was saved. Try again.':
    'Não foi possível conectar à Stripe para verificar as chaves. Nada foi salvo. Tente novamente.',
  'Stripe says this key belongs to test mode.': 'A Stripe informa que esta chave pertence ao modo de teste.',
  'Stripe says this key belongs to live mode.': 'A Stripe informa que esta chave pertence ao modo de produção.',
  'Stripe did not accept this secret key. Check it, and that a restricted key may read the balance.':
    'A Stripe não aceitou esta chave secreta. Confira-a e verifique se uma chave restrita pode consultar o saldo.',
  'Belongs to the other mode': 'Pertence ao outro modo',
  'Stripe did not accept this key': 'A Stripe não aceitou esta chave',
  'These keys belong to another Stripe account: enter its webhook signing secret':
    'Estas chaves pertencem a outra conta Stripe: informe o segredo de assinatura do webhook dela',
  'Enter the webhook signing secret': 'Informe o segredo de assinatura do webhook',
  'There are no keys saved in the console for this mode.': 'Não há chaves salvas no console para este modo.',
  'Not a valid account id': 'Identificador de conta inválido',
  'Incorrect current password.': 'Senha atual incorreta.',
  'Replace your temporary password to continue.': 'Troque sua senha temporária para continuar.',
  'Enter a new authenticator code to continue.': 'Informe um novo código do app autenticador para continuar.',
  'This invitation gives access you do not have yourself, so you cannot manage it.':
    'Este convite dá um acesso que você mesmo não tem, então você não pode gerenciá-lo.',
  'This address already belongs to a staff member.': 'Este e-mail já pertence a um membro da equipe interna.',
  'There are already {MAX_PENDING_INVITES} pending invitations. Revoke some first.':
    'Já existem {MAX_PENDING_INVITES} convites pendentes. Revogue alguns primeiro.',
  'This invitation was already accepted. Disable the member instead.': 'Este convite já foi aceito. Desative o membro.',
  'The expiry must be in the future.': 'A expiração deve ser no futuro.',
  'Must be in the future': 'Deve ser no futuro',
  'Only a draft can be edited.': 'Somente um rascunho pode ser editado.',
  'This notification was already sent.': 'Esta notificação já foi enviada.',
  'The audience changed: it is {now} account now. Review and confirm again.':
    'O público mudou: agora são {now} conta. Revise e confirme novamente.',
  'The audience changed: it is {now} accounts now. Review and confirm again.':
    'O público mudou: agora são {now} contas. Revise e confirme novamente.',
  'Nobody matches this audience.': 'Ninguém corresponde a este público.',
  'This payout account was already rejected.': 'Esta carteira de saque já foi rejeitada.',
  'Give either a role or a list of permissions, not both and not neither':
    'Informe um perfil ou uma lista de permissões, não os dois nem nenhum',
  'A staff member with this e-mail address already exists.': 'Já existe um membro da equipe interna com este e-mail.',
  'No staff member with this e-mail address.': 'Não há membro da equipe interna com este e-mail.',
  'Reserve not found.': 'Retenção não encontrada.',
  'Nothing is held for this merchant.': 'Não há nada retido para este lojista.',
  'This merchant’s reserve is locked permanently: nothing can be released.':
    'A retenção deste lojista está bloqueada em definitivo: nada pode ser liberado.',
  'Nothing is held from this sale any more.': 'Não há mais nada retido desta venda.',
  'That is more than is held.': 'Isso é mais do que o valor retido.',
  'At most {heldOf} is held': 'O máximo retido é {heldOf}',
  'Type {RESERVE_LOCK_CONFIRMATION} to lock the reserve for good.':
    'Digite {RESERVE_LOCK_CONFIRMATION} para bloquear a retenção em definitivo.',
  'Type {RESERVE_LOCK_CONFIRMATION}': 'Digite {RESERVE_LOCK_CONFIRMATION}',
  'This reserve is already locked.': 'Esta retenção já está bloqueada.',
  'This member has access you do not have yourself, so you cannot manage them.':
    'Este membro tem um acesso que você mesmo não tem, então você não pode gerenciá-lo.',
  'Staff member not found.': 'Membro da equipe interna não encontrado.',
  'You cannot disable your own account.': 'Você não pode desativar a sua própria conta.',
  'This is the last active admin: the console must always keep one.':
    'Este é o último administrador ativo: o console precisa sempre ter um.',
  'This is the last full-access member: the console must always keep one.':
    'Este é o último membro com acesso total: o console precisa sempre ter um.',
  'Application not found.': 'Solicitação não encontrada.',
  'Only an application that is under review can be approved.': 'Somente uma solicitação em análise pode ser aprovada.',
  'Campaign not found.': 'Campanha não encontrada.',
  'Only a draft can be deleted.': 'Somente um rascunho pode ser excluído.',
  'Type {CAMPAIGN_CONFIRM_WORD} to confirm.': 'Digite {CAMPAIGN_CONFIRM_WORD} para confirmar.',
  'Type {CAMPAIGN_CONFIRM_WORD}': 'Digite {CAMPAIGN_CONFIRM_WORD}',
  'Schedule it at least a minute from now and within 30 days.': 'Agende para daqui a pelo menos 1 minuto e em até 30 dias.',
  'Choose a time between 1 minute and 30 days from now': 'Escolha um horário entre 1 minuto e 30 dias a partir de agora',
  'This campaign was already started.': 'Esta campanha já foi iniciada.',
  'The audience changed: {now} recipient now. Review and confirm again.':
    'O público mudou: agora é {now} destinatário. Revise e confirme novamente.',
  'The audience changed: {now} recipients now. Review and confirm again.':
    'O público mudou: agora são {now} destinatários. Revise e confirme novamente.',
  'Nobody would receive this campaign.': 'Ninguém receberia esta campanha.',
  'A campaign that is {status} cannot be canceled.': 'Uma campanha com status {status} não pode ser cancelada.',
  'A campaign that is {status} cannot be paused.': 'Uma campanha com status {status} não pode ser pausada.',
  'A campaign that is {status} cannot be resumed.': 'Uma campanha com status {status} não pode ser retomada.',
  // campaign body problems (shared/src/campaign-markup.ts), sent as the message of a validation error
  'The link "{label}" must be a valid https:// address.': 'O link "{label}" deve ser um endereço https:// válido.',
  'The message is longer than {max} characters.': 'A mensagem tem mais de {max} caracteres.',
  'Use only one button per message.': 'Use apenas um botão por mensagem.',
  'The button address must be a valid https:// URL.': 'O endereço do botão deve ser uma URL https:// válida.',
  'The message is empty.': 'A mensagem está vazia.',
  'Only the account owner can create a key with the PIX OUT permission.':
    'Só o titular da conta pode criar uma chave com a permissão PIX OUT.',
  'Verify your email address first.': 'Verifique primeiro o seu endereço de e-mail.',
  'Switch PIX OUT on in Settings before creating a key with its permission.':
    'Ative o PIX OUT em Configurações antes de criar uma chave com essa permissão.',
  'This payout account is a Pix key.': 'Esta conta de saque é uma chave Pix.',
  'Choose a wallet': 'Escolha uma carteira',
  'This withdrawal is large and needs to be approved first.': 'Este saque é de valor alto e precisa ser aprovado antes.',
  'Enter a valid end-to-end id of the Pix payment.': 'Informe um id fim a fim válido do pagamento Pix.',
  'Not a valid end-to-end id': 'Id fim a fim inválido',
  'This withdrawal was already completed with a different end-to-end id.': 'Este saque já foi concluído com outro id fim a fim.',
  'This end-to-end id is already attached to another withdrawal.': 'Este id fim a fim já está ligado a outro saque.',
  'This withdrawal does not need an approval.': 'Este saque não precisa de aprovação.',
  'Only a pending withdrawal can be approved.': 'Só um saque pendente pode ser aprovado.',
  'Pix withdrawals are in BRL.': 'Os saques por Pix são em BRL.',
  'Pix withdrawals are in BRL': 'Os saques por Pix são em BRL',
  'This Pix key is already registered on your account (in review or approved).':
    'Esta chave Pix já está cadastrada na sua conta (em análise ou aprovada).',
  'You can have up to {MAX_PIX_KEYS} Pix keys at a time. Remove one to add another.':
    'Você pode ter até {MAX_PIX_KEYS} chaves Pix ao mesmo tempo. Remova uma para adicionar outra.',
  'The smallest amount a recipient can receive is {formatWithdrawalAmount}':
    'O menor valor que um destinatário pode receber é {formatWithdrawalAmount}',
  'The smallest amount a recipient can receive is {formatWithdrawalAmount}.':
    'O menor valor que um destinatário pode receber é {formatWithdrawalAmount}.',
  'This API key cannot request Pix withdrawals. Create a key with the PIX OUT permission in Developers.':
    'Esta chave de API não pode solicitar saques por Pix. Crie uma chave com a permissão PIX OUT em Desenvolvedores.',
  'This API key was created recently. For your security it can request Pix withdrawals from {utcText}.':
    'Esta chave de API foi criada há pouco. Para a sua segurança, ela pode solicitar saques por Pix a partir de {utcText}.',
  'The amount is not valid.': 'O valor não é válido.',
  'The amount is not valid': 'O valor não é válido',
  'The fee changed. Review the new amount and try again.': 'A taxa mudou. Confira o novo valor e tente de novo.',
  'Pix key not found.': 'Chave Pix não encontrada.',
  'This Pix key is still in review. Live withdrawals unlock once it is approved.':
    'Esta chave Pix ainda está em análise. Os saques em produção são liberados quando ela for aprovada.',
  'This Pix key was not approved: {rejection_reason}. Add a different one in Settings > Withdrawals.':
    'Esta chave Pix não foi aprovada: {rejection_reason}. Adicione outra em Configurações > Saques.',
  'This Pix key was not approved. Add a different one in Settings > Withdrawals.':
    'Esta chave Pix não foi aprovada. Adicione outra em Configurações > Saques.',
  'This Pix key was approved recently. For your security it can receive withdrawals from {utcText}.':
    'Esta chave Pix foi aprovada há pouco. Para a sua segurança, ela pode receber saques a partir de {utcText}.',
  'Add a Pix key in Settings > Withdrawals and choose it before requesting a withdrawal.':
    'Adicione uma chave Pix em Configurações > Saques e escolha-a antes de solicitar um saque.',
  'You can request up to {maxPerHour} Pix withdrawals per hour. Please wait a while and try again.':
    'Você pode solicitar até {maxPerHour} saques por Pix por hora. Aguarde um pouco e tente de novo.',
  'The same amount was just requested for the same Pix key. If you meant to send it again, try again in {minutes} minutes.':
    'O mesmo valor acabou de ser solicitado para a mesma chave Pix. Se você quis enviar de novo, tente outra vez em {minutes} minutos.',
  'Only the account owner can switch PIX OUT on or off.': 'Só o titular da conta pode ativar ou desativar o PIX OUT.',
  'PIX OUT is not enabled for this account. Contact support to ask for it.':
    'O PIX OUT não está liberado para esta conta. Fale com o suporte para pedir.',
  'PIX OUT is not switched on in Settings. The account owner has to switch it on.':
    'O PIX OUT não está ativado em Configurações. O titular da conta precisa ativá-lo.',
  'PIX OUT was switched on recently. For your security it starts working after a short waiting period.':
    'O PIX OUT foi ativado há pouco. Para a sua segurança, ele passa a funcionar após um curto período de espera.',
  'Withdrawals are paused because the password or two-factor authentication changed recently. This protects your money.':
    'Os saques estão pausados porque a senha ou a verificação em duas etapas mudou há pouco. Isso protege o seu dinheiro.',
  'PIX OUT needs two-factor authentication on the account owner’s sign-in.':
    'O PIX OUT exige verificação em duas etapas no acesso do titular da conta.',
  'Complete identity verification to use PIX OUT.': 'Conclua a verificação de identidade para usar o PIX OUT.',
  'This account is blocked.': 'Esta conta está bloqueada.',
  'The merchant has to complete identity verification before PIX OUT can be allowed.':
    'O lojista precisa concluir a verificação de identidade antes de o PIX OUT poder ser liberado.',
  'Account not found.': 'Conta não encontrada.',
  'Pix payout not found.': 'Saque por Pix não encontrado.',
  'Only a live key can carry PIX OUT': 'Só uma chave de produção pode ter o PIX OUT',
  'Enter the Pix key': 'Informe a chave Pix',
  'The amount is above the largest allowed': 'O valor está acima do máximo permitido',
  'The amount is below the smallest allowed': 'O valor está abaixo do mínimo permitido',
  'Amount must be an integer number of centavos': 'O valor deve ser um número inteiro de centavos',
  'Enter the end-to-end id': 'Informe o id fim a fim',
  'Enter a valid CPF': 'Informe um CPF válido',
  'Enter a valid CNPJ': 'Informe um CNPJ válido',
  'Enter a Brazilian phone number with area code, e.g. (11) 91234-5678':
    'Informe um telefone brasileiro com DDD, por exemplo (11) 91234-5678',
  'Enter the random key as it appears in your bank app (36 characters)':
    'Informe a chave aleatória como aparece no aplicativo do seu banco (36 caracteres)',
  'Person not found.': 'Pessoa não encontrada.',
  'This person was removed from the team and cannot sign in.': 'Esta pessoa foi removida da equipe e não pode entrar.',
  'A reset e-mail was already sent to this person several times in the last hour. Ask them to check the inbox and the spam folder, then try again later.':
    'Já foram enviados vários e-mails de redefinição para esta pessoa na última hora. Peça que verifique a caixa de entrada e o spam e tente de novo mais tarde.',
  'The e-mail could not be queued. Nothing was changed. Try again in a moment.':
    'Não foi possível colocar o e-mail na fila. Nada foi alterado. Tente de novo em instantes.',
  'Withdrawals are paused until you complete the face verification we e-mailed you. Open the link in that message to continue.':
    'Os saques estão pausados até você concluir a verificação facial que enviamos por e-mail. Abra o link da mensagem para continuar.',
  'This account is not waiting for a face verification.': 'Esta conta não está aguardando uma verificação facial.',
  'Only an approved account can be asked for a new face verification.':
    'Só uma conta aprovada pode receber um novo pedido de verificação facial.',
  'A face verification was already requested for this account.': 'Já foi pedida uma verificação facial para esta conta.',
  'This merchant owes a face verification. Wait for it or cancel it first, or fail the withdrawal to return the amount to its balance.':
    'Este lojista deve uma verificação facial. Aguarde a conclusão ou cancele o pedido antes, ou marque o saque como falho para devolver o valor ao saldo.',
  'The recording does not match the movements that were asked.': 'A gravação não corresponde aos movimentos pedidos.',
  'The recording does not show all the movements. Record it again and follow each instruction.':
    'A gravação não mostra todos os movimentos. Grave de novo e siga cada instrução.',
  'A movement was not completed': 'Um movimento não foi concluído',
  // Meet (ADR-0038)
  'This meeting does not exist or has ended.': 'Esta reunião não existe ou já terminou.',
  'Too many meetings are open right now. Try again in a few minutes.': 'Há reuniões demais abertas agora. Tente de novo em alguns minutos.',
  'You already have the most meetings open at once. End one first.':
    'Você já tem o máximo de reuniões abertas ao mesmo tempo. Encerre uma antes.',
  'This meeting is full.': 'Esta reunião está lotada.',
  'Only the person who started this meeting can end it.': 'Só quem iniciou esta reunião pode encerrá-la.',
  'This is not a meeting code': 'Isto não é um código de reunião',
  'Payout wallet not found.': 'Carteira de saque não encontrada.',
  'Only the address of an approved wallet can be shown.': 'Só o endereço de uma carteira aprovada pode ser mostrado.',
  'Only a member of the team can start a meeting.': 'Só um membro da equipe pode iniciar uma reunião.',
  'Only the person who started this meeting, or an administrator, can end it.':
    'Só quem iniciou esta reunião, ou um administrador, pode encerrá-la.',
  'Only an administrator can lock or unlock the others.': 'Só um administrador pode bloquear ou desbloquear os outros.',
  'That person is not in the meeting.': 'Essa pessoa não está na reunião.',
  'An administrator cannot be locked.': 'Um administrador não pode ser bloqueado.',
  'The chat is locked for you. An administrator can unlock it.': 'O chat está bloqueado para você. Um administrador pode desbloqueá-lo.',
  'You are sending messages too fast. Wait a moment.': 'Você está enviando mensagens rápido demais. Espere um instante.',
  'Only an administrator can invite people.': 'Só um administrador pode convidar pessoas.',
  'This meeting has the most invitations it can have.': 'Esta reunião já tem o máximo de convites possível.',
  'Only an administrator can do this.': 'Só um administrador pode fazer isto.',
  'Write a message': 'Escreva uma mensagem',
  'The minimum Pix payment is R$5.00.': 'O pagamento mínimo por Pix é R$ 5,00.',
  'The minimum Pix payment is R$5.00': 'O pagamento mínimo por Pix é R$ 5,00',
  'Write why the face verification is not needed': 'Escreva por que a verificação facial não é necessária',
  'Notifications are not available right now.': 'As notificações não estão disponíveis no momento.',
  'This browser’s notification service is not supported.': 'O serviço de notificações deste navegador não é compatível.',
  'Not supported': 'Não compatível',
};
export default catalogue;
