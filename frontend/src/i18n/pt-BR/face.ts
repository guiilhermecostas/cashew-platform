import type { Catalogue } from '../runtime';

/**
 * pt-BR: face verification (ADR-0031): the page the e-mailed link opens (features/face) and the pop-up and status card of the identity verification
 * (features/onboarding). Keys are the English texts of the code. The e-mail itself is written in Portuguese by the server.
 */
const catalogue: Catalogue = {
  // ── the capture page (/face) ──────────────────────────────────────────────────────────────────────────────────
  'Identity video': 'Vídeo de identidade',
  'Opening your link…': 'Abrindo o seu link…',
  'This link is not valid or has expired.': 'Este link não é válido ou expirou.',
  'Open the identity verification in your Cash.ew account and ask for a new e-mail.':
    'Abra a verificação de identidade na sua conta Cash.ew e peça um novo e-mail.',
  'The link has expired': 'O link expirou',
  'The time ran out before the video was sent, so nothing was saved. Ask for a new e-mail in your Cash.ew account.':
    'O tempo acabou antes de o vídeo ser enviado, então nada foi salvo. Peça um novo e-mail na sua conta Cash.ew.',
  'Too many attempts': 'Muitas tentativas',
  'We could not open your link': 'Não foi possível abrir o seu link',
  'Wait a minute and try again.': 'Aguarde um minuto e tente novamente.',
  'Try again': 'Tentar novamente',

  'Record a short video to confirm your identity': 'Grave um vídeo curto para confirmar sua identidade',
  'Before you start': 'Antes de começar',
  'The camera turns on and records a video of your face. The microphone is not used: there is no sound.':
    'A câmera é ligada e grava um vídeo do seu rosto. O microfone não é usado: o vídeo não tem som.',
  'A person on our team watches the video to compare your face with your documents. Nobody else sees it.':
    'Uma pessoa da nossa equipe assiste ao vídeo para comparar o seu rosto com os seus documentos. Ninguém mais o vê.',
  'The video is stored encrypted and handled as described in our <link>Privacy Policy</link>.':
    'O vídeo é armazenado com criptografia e tratado conforme descrito na nossa <link>Política de Privacidade</link>.',
  'I have read this and agree to be recorded on video for this verification.':
    'Li este aviso e concordo em ser gravado(a) em vídeo para esta verificação.',
  'Turn on the camera': 'Ligar a câmera',
  'This link expires in {time}.': 'Este link expira em {time}.',
  'The link in the e-mail expires in {time}.': 'O link no e-mail expira em {time}.',

  'Allow the camera': 'Permita o uso da câmera',
  'Your browser is asking for permission to use the camera. Choose “Allow” to continue.':
    'O navegador está pedindo permissão para usar a câmera. Escolha “Permitir” para continuar.',
  'The camera is blocked': 'A câmera está bloqueada',
  'This page cannot use the camera. Allow it for this page in your browser settings, then try again.':
    'Esta página não pode usar a câmera. Permita o acesso nas configurações do navegador e tente novamente.',
  'No camera found': 'Nenhuma câmera encontrada',
  'This device has no camera we can use. Open the link on a device that has a camera, such as a phone.':
    'Este dispositivo não tem uma câmera que possamos usar. Abra o link em um dispositivo com câmera, como um celular.',
  'The camera could not start': 'Não foi possível iniciar a câmera',
  'Close any other app that is using the camera, then try again.': 'Feche qualquer outro app que esteja usando a câmera e tente novamente.',
  'This browser cannot record video': 'Este navegador não consegue gravar vídeo',
  'Open the link in the current version of Safari, Chrome, Edge or Firefox.':
    'Abra o link na versão atual do Safari, do Chrome, do Edge ou do Firefox.',
  'The recording failed': 'A gravação falhou',
  'Nothing was sent. Try again.': 'Nada foi enviado. Tente novamente.',
  'The recording was interrupted': 'A gravação foi interrompida',
  'The page was hidden while recording. Nothing was sent. Keep this page open and try again.':
    'A página ficou oculta durante a gravação. Nada foi enviado. Mantenha esta página aberta e tente novamente.',

  'Get ready': 'Prepare-se',
  'Camera preview': 'Pré-visualização da câmera',
  'Camera on, not recording': 'Câmera ligada, sem gravar',
  'Hold the device at eye level, with your face inside the frame and good light on it. Then press the button: the recording starts.':
    'Segure o dispositivo na altura dos olhos, com o rosto dentro do quadro e bem iluminado. Depois toque no botão: a gravação começa.',
  'Start recording': 'Iniciar gravação',

  'Recording in progress': 'Gravação em andamento',
  Recording: 'Gravando',
  'Smile at the camera': 'Sorria para a câmera',
  'Movement {current} of {total}': 'Movimento {current} de {total}',
  'The first movement is next.': 'O primeiro movimento vem a seguir.',
  'Stop and start over': 'Parar e recomeçar',

  'Sending your video': 'Enviando o seu vídeo',
  'Upload progress': 'Progresso do envio',
  '{percent}% sent. Keep this page open.': '{percent}% enviado. Mantenha esta página aberta.',
  'The video was not sent': 'O vídeo não foi enviado',
  'We could not reach Cash.ew. Check your connection and send the video again.':
    'Não foi possível acessar a Cash.ew. Verifique sua conexão e envie o vídeo novamente.',
  'Something went wrong on our side. Send the video again in a moment.':
    'Algo deu errado do nosso lado. Envie o vídeo novamente em instantes.',
  'Too many attempts. Wait a minute and send the video again.': 'Muitas tentativas. Aguarde um minuto e envie o vídeo novamente.',
  'The video is too large to send. Record it again.': 'O vídeo é grande demais para ser enviado. Grave-o novamente.',
  'We could not accept this video. Record it again.': 'Não foi possível aceitar este vídeo. Grave-o novamente.',
  'Send again': 'Enviar novamente',
  'Send the e-mail again': 'Enviar o e-mail novamente',
  'Record again': 'Gravar novamente',
  'Video received': 'Vídeo recebido',
  'Thank you. You can close this page and go back to Cash.ew. We will e-mail you when your application has a decision.':
    'Obrigado. Você pode fechar esta página e voltar para a Cash.ew. Enviaremos um e-mail quando o seu cadastro tiver uma decisão.',

  // ── identity verification: the pop-up after submitting and the status card ───────────────────────────────────
  'Check your e-mail': 'Confira seu e-mail',
  'Thank you. Our team will review the video together with your documents. We’ll email you as soon as there’s a decision.':
    'Obrigado. Nossa equipe vai analisar o vídeo junto com os seus documentos. Avisaremos por e-mail assim que houver uma decisão.',
  'The link we sent to <b>{email}</b> expired before the video was recorded. Send a new e-mail to get a new link.':
    'O link enviado para <b>{email}</b> expirou antes de o vídeo ser gravado. Envie um novo e-mail para receber um novo link.',
  'The link expired before the video was recorded. Send a new e-mail to get a new link.':
    'O link expirou antes de o vídeo ser gravado. Envie um novo e-mail para receber um novo link.',
  'The e-mail with the link has not been sent yet. Send it to the e-mail address of your account.':
    'O e-mail com o link ainda não foi enviado. Envie-o para o endereço de e-mail da sua conta.',
  'We sent an e-mail to <b>{email}</b> with a link to record a short video. Open it, on your phone for the best result.':
    'Enviamos um e-mail para <b>{email}</b> com um link para gravar um vídeo curto. Abra-o, de preferência no celular.',
  'The link was opened. Finish the recording on the page that opened.': 'O link foi aberto. Termine a gravação na página que foi aberta.',
  'Your application is already in review, but our team can only approve it after the video is recorded.':
    'Seu cadastro já está em análise, mas nossa equipe só poderá aprová-lo depois que o vídeo for gravado.',
  'Could not send the e-mail. Please try again.': 'Não foi possível enviar o e-mail. Tente novamente.',
  'Send the e-mail': 'Enviar o e-mail',
  'Not there yet? Check your spam folder.': 'Ainda não chegou? Confira a pasta de spam.',
  'Send again in {seconds}s': 'Enviar novamente em {seconds}s',
  'A new e-mail is on its way. The previous link no longer works.': 'Um novo e-mail está a caminho. O link anterior deixou de funcionar.',
  'Face verification': 'Verificação facial',
  'Video received on {date}. Our team will review it together with your documents.':
    'Vídeo recebido em {date}. Nossa equipe vai analisá-lo junto com os seus documentos.',
  'Video received. Our team will review it together with your documents.':
    'Vídeo recebido. Nossa equipe vai analisá-lo junto com os seus documentos.',
  'An e-mail with a link was sent to <b>{email}</b>. Open it, on your phone for the best result, to record a short video.':
    'Um e-mail com um link foi enviado para <b>{email}</b>. Abra-o, de preferência no celular, para gravar um vídeo curto.',
  'The link sent to <b>{email}</b> expired before the video was recorded. Send a new e-mail to continue.':
    'O link enviado para <b>{email}</b> expirou antes de o vídeo ser gravado. Envie um novo e-mail para continuar.',
  'The link expired before the video was recorded. Send a new e-mail to continue.':
    'O link expirou antes de o vídeo ser gravado. Envie um novo e-mail para continuar.',
  'Your application stays in review until the video is recorded.': 'Seu cadastro continua em análise até que o vídeo seja gravado.',
  'One step is left on your side: the face verification below. Your application can’t be edited while it is being reviewed.':
    'Falta uma etapa da sua parte: a verificação facial abaixo. Seu cadastro não pode ser editado enquanto está em análise.',
  'Confirm your identity to release withdrawals': 'Confirme sua identidade para liberar os saques',
  'Withdrawals are paused until you record a short video. We e-mailed a link to {email}: it works for 5 minutes and only once. Receiving payments is not affected.':
    'Os saques estão pausados até você gravar um vídeo curto. Enviamos um link para {email}: ele vale por 5 minutos e só pode ser usado uma vez. O recebimento de pagamentos não é afetado.',
  'Withdrawals are paused until you record a short video. Open the link we e-mailed you. Receiving payments is not affected.':
    'Os saques estão pausados até você gravar um vídeo curto. Abra o link que enviamos por e-mail. O recebimento de pagamentos não é afetado.',
  'The link we e-mailed {email} has expired. Ask for a new e-mail to continue.':
    'O link que enviamos para {email} expirou. Peça um novo e-mail para continuar.',
  'The link we e-mailed you has expired. Ask for a new e-mail to continue.':
    'O link que enviamos por e-mail expirou. Peça um novo e-mail para continuar.',
  'E-mail sent': 'E-mail enviado',
  'Open the link in it to continue.': 'Abra o link dele para continuar.',
  'Withdrawals are paused until you finish the face verification we e-mailed you.':
    'Os saques estão pausados até você concluir a verificação facial que enviamos por e-mail.',
  'The movement check could not start': 'A verificação dos movimentos não pôde começar',
  'This device or connection could not load the check that confirms your movements. Try again, or open the link in the current version of Chrome, Safari or Edge on a phone or computer.':
    'Este aparelho ou esta conexão não conseguiu carregar a verificação que confirma seus movimentos. Tente de novo ou abra o link na versão atual do Chrome, Safari ou Edge, em um celular ou computador.',
  'We need to see that you are the person who owns this account. It takes about a minute.':
    'Precisamos ver que você é a pessoa dona desta conta. Leva cerca de um minuto.',
  'You look to one side, then to the other side, then up, then down, and then you smile. Each movement is checked on your device while you make it.':
    'Você olha para um lado, depois para o outro, depois para cima, depois para baixo e então sorri. Cada movimento é verificado no seu aparelho enquanto você o faz.',
  'If a movement is missed, nothing is sent and you start again. The check is done by the page on your device: the picture is not sent anywhere to be analysed.':
    'Se um movimento não for percebido, nada é enviado e você recomeça. A verificação é feita pela página, no seu aparelho: a imagem não é enviada a nenhum lugar para ser analisada.',
  'Getting the check ready': 'Preparando a verificação',
  'The camera is on. We are loading the check that confirms your movements. This can take a moment on a slow connection.':
    'A câmera está ligada. Estamos carregando a verificação que confirma seus movimentos. Isso pode levar um instante em uma conexão lenta.',
  'Looking for your face…': 'Procurando o seu rosto…',
  'We can see you. Press the button when you are ready.': 'Estamos vendo você. Toque no botão quando estiver pronto.',
  Movements: 'Movimentos',
  '(done)': '(feito)',
  'Look straight at the camera and hold still': 'Olhe direto para a câmera e fique parado',
  'How far along this movement is': 'Quanto falta para concluir este movimento',
  'We could not confirm your movements': 'Não conseguimos confirmar seus movimentos',
  'We did not see you {movement}. Nothing was sent.': 'Não vimos você {movement}. Nada foi enviado.',
  'We could not see your face clearly enough. Nothing was sent. Check the light and hold the device at eye level.':
    'Não conseguimos ver seu rosto com clareza. Nada foi enviado. Confira a iluminação e segure o aparelho na altura dos olhos.',
  'Make each movement slowly and clearly, and keep your whole face in the frame. Then try again.':
    'Faça cada movimento devagar e com clareza, mantendo o rosto inteiro no quadro. Depois tente de novo.',
  'Thank you. Your identity is confirmed and withdrawals work as usual again. You can close this page and go back to Cash.ew.':
    'Obrigado. Sua identidade foi confirmada e os saques voltam a funcionar normalmente. Você pode fechar esta página e voltar à Cash.ew.',
  'Turn your head slowly to one side': 'Vire a cabeça devagar para um lado',
  'Now turn it to the other side': 'Agora vire para o outro lado',
  'Look up': 'Olhe para cima',
  'Now look down': 'Agora olhe para baixo',
  'turn to one side': 'virar para um lado',
  'turn to the other side': 'virar para o outro lado',
  'look up': 'olhar para cima',
  'look down': 'olhar para baixo',
  smile: 'sorrir',
  'We cannot see your face. Move into the frame and look at the camera.':
    'Não conseguimos ver seu rosto. Entre no quadro e olhe para a câmera.',
  'Move a little closer to the camera.': 'Aproxime-se um pouco da câmera.',
  'Move a little farther from the camera.': 'Afaste-se um pouco da câmera.',
  'Center your face in the frame.': 'Centralize o rosto no quadro.',
  'Hold still and look straight at the camera.': 'Fique parado e olhe direto para a câmera.',
  'The video takes about a minute, with no sound. You will be asked to:':
    'O vídeo leva cerca de um minuto, sem som. Você será convidado a:',
};
export default catalogue;
