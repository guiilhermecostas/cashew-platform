import type { Catalogue } from '../../runtime';

/** pt-BR: the staff console, area "Meet" (video meetings between members of the team). Keys are the English texts of the code. */
const ctx = (context: string, text: string) => `${context}${String.fromCharCode(4)}${text}`;

const catalogue: Catalogue = {
  'Ready to join?': 'Pronto para entrar?',
  // ── Audit log ──
  'Meeting started': 'Reunião iniciada',
  'Joined a meeting': 'Entrou em uma reunião',
  'Meeting ended for everyone': 'Reunião encerrada para todos',

  // ── Menu, page, start and join ──
  Meet: 'Reuniões',
  'Start a meeting': 'Iniciar uma reunião',
  'Title (optional)': 'Título (opcional)',
  'Show it to the whole team': 'Mostrar para toda a equipe',
  'It appears under “Open to the team” and anyone can join without the code.':
    'Ela aparece em “Abertas para a equipe” e qualquer pessoa pode entrar sem o código.',
  'Starting…': 'Iniciando…',
  'We could not start the meeting. Try again.': 'Não foi possível iniciar a reunião. Tente de novo.',
  'Join with a code': 'Entrar com um código',
  'Paste the code or the whole link.': 'Cole o código ou o link inteiro.',
  'Meeting code or link': 'Código ou link da reunião',
  'That is not a meeting code. It looks like abcd-efgh-jkmn-pqrs.':
    'Isto não é um código de reunião. Ele é parecido com abcd-efgh-jkmn-pqrs.',
  'Open to the team': 'Abertas para a equipe',
  'Meetings someone chose to show here. Anyone in the console can join.':
    'Reuniões que alguém escolheu mostrar aqui. Qualquer pessoa do console pode entrar.',
  'Could not load the open meetings.': 'Não foi possível carregar as reuniões abertas.',
  'No open meetings': 'Nenhuma reunião aberta',
  'When someone starts one for the team, it shows up here.': 'Quando alguém iniciar uma para a equipe, ela aparece aqui.',
  'Started by {name}': 'Iniciada por {name}',
  'Nobody yet': 'Ninguém ainda',
  Full: 'Lotada',
  Join: 'Entrar',
  'Team meeting': 'Reunião da equipe',
  [ctx('people in a meeting', '{count} in it')]: '{count} na reunião',
  [ctx('people in a meeting', '{count} in this meeting')]: '{count} nesta reunião',
  'Only the people in the meeting will see and hear you. Everything goes straight between your browsers.':
    'Só quem está na reunião vê e ouve você. Tudo vai direto entre os navegadores.',
  'Waiting for your camera and microphone…': 'Aguardando sua câmera e seu microfone…',
  'You can still join': 'Você ainda pode entrar',
  'Join now': 'Entrar agora',
  'Joining…': 'Entrando…',
  'Meeting code': 'Código da reunião',
  'Copy link': 'Copiar link',
  'Link copied': 'Link copiado',
  'Could not copy. Select the code and copy it by hand.': 'Não foi possível copiar. Selecione o código e copie à mão.',

  // ── Call ──
  'People in the meeting': 'Pessoas na reunião',
  'Reconnecting…': 'Reconectando…',
  'Your call goes on while the connection to the console comes back.': 'Sua chamada continua enquanto a conexão com o console volta.',
  'Call controls': 'Controles da chamada',
  'Turn off microphone': 'Desligar o microfone',
  'Turn on microphone': 'Ligar o microfone',
  'Turn off camera': 'Desligar a câmera',
  'Turn on camera': 'Ligar a câmera',
  'Share your screen': 'Compartilhar sua tela',
  'Stop sharing your screen': 'Parar de compartilhar a tela',
  'Leave the meeting': 'Sair da reunião',
  'End for everyone': 'Encerrar para todos',
  'End the meeting for everyone?': 'Encerrar a reunião para todos?',
  'Everybody in it is taken out right away. Nobody can come back with the same code.':
    'Todos saem na hora. Ninguém consegue voltar com o mesmo código.',
  '{name} (you)': '{name} (você)',
  'Connecting…': 'Conectando…',
  'Could not connect to {name}': 'Não foi possível conectar com {name}',
  'Microphone off': 'Microfone desligado',
  'Sharing their screen': 'Compartilhando a tela',
  'Full screen': 'Tela cheia',
  'Full screen: {name}': 'Tela cheia: {name}',
  'Exit full screen': 'Sair da tela cheia',

  // ── Why a call ended, and device problems ──
  'The meeting reached its time limit and was closed.': 'A reunião chegou ao limite de tempo e foi encerrada.',
  'You joined this meeting from another tab or device, so this one was closed.':
    'Você entrou nesta reunião por outra aba ou outro aparelho, então esta foi encerrada.',
  'Your session ended, so you left the meeting. Sign in again to join.':
    'Sua sessão terminou, então você saiu da reunião. Entre de novo para participar.',
  'The server is restarting, so the meeting ended. Start a new one in a moment.':
    'O servidor está reiniciando, então a reunião terminou. Inicie outra em instantes.',
  'You are no longer in this meeting.': 'Você não está mais nesta reunião.',
  'The connection to the meeting was lost.': 'A conexão com a reunião foi perdida.',
  'Microphone blocked. Allow it in the address bar to be heard.': 'Microfone bloqueado. Libere-o na barra de endereço para ser ouvido.',
  'No microphone found.': 'Nenhum microfone encontrado.',
  'The microphone is being used by another app.': 'O microfone está em uso por outro aplicativo.',
  'The microphone could not be started.': 'Não foi possível iniciar o microfone.',
  'Camera blocked. Allow it in the address bar to be seen.': 'Câmera bloqueada. Libere-a na barra de endereço para ser visto.',
  'No camera found.': 'Nenhuma câmera encontrada.',
  'The camera is being used by another app.': 'A câmera está em uso por outro aplicativo.',
  'The camera could not be started.': 'Não foi possível iniciar a câmera.',
  // ── Meet v2 (ADR-0039): its own page, guests, locks, chat, invitations ──
  '(opens in a new tab)': '(abre em uma nova aba)',
  'Sign in to join': 'Entre para participar',
  'Meetings are for members of the Cash.ew team and for people they invite. Sign in with your own account.':
    'As reuniões são para a equipe da Cash.ew e para quem ela convida. Entre com a sua própria conta.',
  'Your console account needs a new password first.': 'Sua conta do console precisa de uma nova senha primeiro.',
  'I have a Cash.ew account': 'Tenho uma conta Cash.ew',
  'I am on the team': 'Sou da equipe',
  Team: 'Equipe',
  Guest: 'Convidado',
  Admin: 'Administrador',
  'Video meetings for your team. Start one, or join with a code.':
    'Reuniões por vídeo para a sua equipe. Inicie uma ou entre com um código.',
  'The meetings you were invited to. You can also join with a code.':
    'As reuniões para as quais você foi convidado. Você também pode entrar com um código.',
  'Your invitations': 'Seus convites',
  'Meetings someone from Cash.ew invited you to.': 'Reuniões para as quais alguém da Cash.ew convidou você.',
  'Could not load your invitations.': 'Não foi possível carregar os seus convites.',
  'No invitations right now': 'Nenhum convite no momento',
  'When you are invited to a meeting it shows up here, and in your e-mail.':
    'Quando você for convidado para uma reunião, ela aparece aqui e no seu e-mail.',
  'You get a link to share. Administrators can also invite platform users.':
    'Você recebe um link para compartilhar. Administradores também podem convidar usuários da plataforma.',
  'You are the only one here. Share the link or invite people to start.':
    'Você é a única pessoa aqui. Compartilhe o link ou convide pessoas para começar.',
  'You are the only one here for now.': 'Você é a única pessoa aqui por enquanto.',
  'The meeting was ended by an administrator or by the person who started it.':
    'A reunião foi encerrada por um administrador ou por quem a iniciou.',
  'This browser cannot use the microphone here. Open the page over https.':
    'Este navegador não pode usar o microfone aqui. Abra a página por https.',
  'This browser cannot use the camera here. Open the page over https.':
    'Este navegador não pode usar a câmera aqui. Abra a página por https.',

  // ── Chat ──
  Chat: 'Chat',
  'No messages yet. Say hello.': 'Nenhuma mensagem ainda. Diga olá.',
  'Write a message': 'Escreva uma mensagem',
  'Send message': 'Enviar mensagem',
  You: 'Você',
  [ctx('unread messages', '{count} unread')]: '{count} não lidas',

  // ── Locks ──
  'Lock for everybody': 'Bloquear para todos',
  'Lock for everybody. Administrators are never locked, and only an administrator can unlock.':
    'Bloquear para todos. Administradores nunca são bloqueados, e só um administrador pode desbloquear.',
  'Locks for {name}': 'Bloqueios de {name}',
  'Locked by an administrator': 'Bloqueado por um administrador',
  'Your microphone is locked by an administrator.': 'Seu microfone foi bloqueado por um administrador.',
  'Your camera is locked by an administrator.': 'Sua câmera foi bloqueada por um administrador.',
  'Screen sharing is locked for you by an administrator.': 'O compartilhamento de tela foi bloqueado para você por um administrador.',
  'The chat is locked for you by an administrator.': 'O chat foi bloqueado para você por um administrador.',
  'Lock everyone\u2019s microphone': 'Bloquear o microfone de todos',
  'Unlock everyone\u2019s microphone': 'Desbloquear o microfone de todos',
  'Lock everyone\u2019s camera': 'Bloquear a câmera de todos',
  'Unlock everyone\u2019s camera': 'Desbloquear a câmera de todos',
  'Lock everyone\u2019s screen sharing': 'Bloquear o compartilhamento de tela de todos',
  'Unlock everyone\u2019s screen sharing': 'Desbloquear o compartilhamento de tela de todos',
  'Lock everyone\u2019s chat': 'Bloquear o chat de todos',
  'Unlock everyone\u2019s chat': 'Desbloquear o chat de todos',
  'Lock the microphone of {name}': 'Bloquear o microfone de {name}',
  'Unlock the microphone of {name}': 'Desbloquear o microfone de {name}',
  'Lock the camera of {name}': 'Bloquear a câmera de {name}',
  'Unlock the camera of {name}': 'Desbloquear a câmera de {name}',
  'Lock the screen sharing of {name}': 'Bloquear o compartilhamento de tela de {name}',
  'Unlock the screen sharing of {name}': 'Desbloquear o compartilhamento de tela de {name}',
  'Lock the chat of {name}': 'Bloquear o chat de {name}',
  'Unlock the chat of {name}': 'Desbloquear o chat de {name}',
  Microphones: 'Microfones',
  Cameras: 'Câmeras',
  'Screen sharing': 'Compartilhamento de tela',

  // ── Invitations ──
  'Invite people': 'Convidar pessoas',
  'They join this meeting only. They get no access to the console.': 'Elas entram só nesta reunião. Não recebem acesso ao console.',
  'Find a user by name or e-mail': 'Buscar um usuário por nome ou e-mail',
  'The search did not work. Try again.': 'A busca não funcionou. Tente de novo.',
  Chosen: 'Escolhidos',
  [ctx('send invitations', 'Send {count} invitation(s)')]: 'Enviar {count} convite(s)',
  'They were already invited.': 'Elas já tinham sido convidadas.',
  [ctx('invitations sent', '{count} invited. Each person got an e-mail with the link.')]:
    '{count} convidado(s). Cada pessoa recebeu um e-mail com o link.',
  'Invite every user': 'Convidar todos os usuários',
  'Invite every user of the platform?': 'Convidar todos os usuários da plataforma?',
  'Anyone who is signed in to Cash.ew will be able to join with the link, and every dashboard gets a notice. You can lock their microphones, cameras, screens and chat afterwards.':
    'Qualquer pessoa conectada à Cash.ew poderá entrar com o link, e todo painel recebe um aviso. Depois você pode bloquear microfones, câmeras, telas e chat deles.',
  'Yes, invite everybody': 'Sim, convidar todos',
  'Everybody who is signed in can join now. A notice is in every dashboard.':
    'Qualquer pessoa conectada já pode entrar. Há um aviso em todos os painéis.',

  // ── Showing the address of an approved wallet (ADR-0040) ──
  'Show address': 'Mostrar endereço',
  'Show Pix key': 'Mostrar chave Pix',
  'Show the address of {name}': 'Mostrar o endereço de {name}',
  'Show the Pix key of {name}': 'Mostrar a chave Pix de {name}',
  'Showing the full address of {name} is recorded in the audit log. Use it to send the money by hand.':
    'Mostrar o endereço completo de {name} fica registrado no registro de auditoria. Use-o para enviar o dinheiro manualmente.',
  'Wallet address of {name}': 'Endereço da carteira de {name}',
  'Pix key of {name}': 'Chave Pix de {name}',
  'Close this window when you are done: the address is not kept.': 'Feche esta janela quando terminar: o endereço não fica guardado.',

  // ── Sound and camera: choosing the devices, the microphone level, blocked sound ──
  'Sound and camera': 'Som e câmera',
  'Sound and camera settings': 'Configurações de som e câmera',
  'Pick the microphone, the speaker and the camera. The change takes effect right away, without leaving the meeting.':
    'Escolha o microfone, o alto-falante e a câmera. A mudança vale na hora, sem sair da reunião.',
  Microphone: 'Microfone',
  Speaker: 'Alto-falante',
  Camera: 'Câmera',
  'Microphone {n}': 'Microfone {n}',
  'Speaker {n}': 'Alto-falante {n}',
  'Camera {n}': 'Câmera {n}',
  'Same as the system': 'Igual ao do sistema',
  'No sound is coming from this microphone. Speak, or pick another microphone above.':
    'Nenhum som está chegando deste microfone. Fale, ou escolha outro microfone acima.',
  'Test the speaker': 'Testar o alto-falante',
  'The sound could not be played on this speaker.': 'Não foi possível tocar o som neste alto-falante.',
  'This browser plays the call on the speaker the system uses. Change it in the system’s sound settings.':
    'Este navegador toca a chamada no alto-falante que o sistema usa. Mude isso nas configurações de som do sistema.',
  'Sound is blocked': 'O som está bloqueado',
  'Your browser is not playing the others’ voices yet.': 'Seu navegador ainda não está tocando a voz dos outros.',
  'Turn on sound': 'Ativar o som',
  // files in the chat (ADR-0043)
  'Sending the file… {percent}%': 'Enviando o arquivo… {percent}%',
  'Sending the file': 'Enviando o arquivo',
  'Share a file': 'Compartilhar um arquivo',
  'Stop {name} from sharing files': 'Impedir {name} de compartilhar arquivos',
  'Allow {name} to share files': 'Permitir que {name} compartilhe arquivos',
  'The file is larger than {size} MB.': 'O arquivo é maior que {size} MB.',
  'The file is empty.': 'O arquivo está vazio.',
  'Download {name}': 'Baixar {name}',
  Download: 'Baixar',
  'This kind of file cannot be shared here. Documents, spreadsheets, presentations, pictures, videos, text files and zip archives can.':
    'Este tipo de arquivo não pode ser compartilhado aqui. Documentos, planilhas, apresentações, imagens, vídeos, arquivos de texto e arquivos zip podem.',
};
export default catalogue;
