import type { Catalogue } from '../../runtime';

/** pt-BR: the staff console, area "Meet" (video meetings between members of the team). Keys are the English texts of the code. */
const ctx = (context: string, text: string) => `${context}${String.fromCharCode(4)}${text}`;

const catalogue: Catalogue = {
  // ── Audit log ──
  'Meeting started': 'Reunião iniciada',
  'Joined a meeting': 'Entrou em uma reunião',
  'Meeting ended for everyone': 'Reunião encerrada para todos',

  // ── Menu, page, start and join ──
  Meet: 'Reuniões',
  'Video meetings for the people of this console. Start one, or join with a code.':
    'Reuniões por vídeo para as pessoas deste console. Inicie uma ou entre com um código.',
  'Start a meeting': 'Iniciar uma reunião',
  'You get a link to share. People join from this console.': 'Você recebe um link para compartilhar. As pessoas entram por este console.',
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
  [ctx('people in a meeting', 'In a meeting with {count}')]: 'Em reunião com {count}',

  // ── Lobby ──
  'Ready to join?': 'Pronto para entrar?',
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
  'You are the only one here. Share the link to invite your team.':
    'Você é a única pessoa aqui. Compartilhe o link para convidar a equipe.',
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
  'Meeting in progress': 'Reunião em andamento',
  '{name} (you)': '{name} (você)',
  'Connecting…': 'Conectando…',
  'Could not connect to {name}': 'Não foi possível conectar com {name}',
  'Microphone off': 'Microfone desligado',
  'Sharing their screen': 'Compartilhando a tela',

  // ── Why a call ended, and device problems ──
  'The meeting was ended by the person who started it.': 'A reunião foi encerrada por quem a iniciou.',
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
  'This browser cannot use the microphone here. Open the console over https.':
    'Este navegador não pode usar o microfone aqui. Abra o console por https.',
  'The microphone could not be started.': 'Não foi possível iniciar o microfone.',
  'Camera blocked. Allow it in the address bar to be seen.': 'Câmera bloqueada. Libere-a na barra de endereço para ser visto.',
  'No camera found.': 'Nenhuma câmera encontrada.',
  'The camera is being used by another app.': 'A câmera está em uso por outro aplicativo.',
  'This browser cannot use the camera here. Open the console over https.':
    'Este navegador não pode usar a câmera aqui. Abra o console por https.',
  'The camera could not be started.': 'Não foi possível iniciar a câmera.',
};
export default catalogue;
