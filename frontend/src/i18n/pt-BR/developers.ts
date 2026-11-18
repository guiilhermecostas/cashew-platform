import type { Catalogue } from '../runtime';

/**
 * pt-BR: Developers (API keys, webhooks, the delivery log, the example project). Keys are the English texts of the code. API terms (event names, headers,
 * JSON fields, `test` / `live` in samples, status codes) stay untouched inside the sentences: only the prose around them is translated.
 */
const ctx = (context: string, text: string) => `${context}${String.fromCharCode(4)}${text}`;

const catalogue: Catalogue = {
  'Use at most 60 characters': 'Use no máximo 60 caracteres',
  'Give your key a name so you can recognise it later': 'Dê um nome à chave para reconhecê-la depois',
  'Verify your identity before creating a live key.': 'Verifique sua identidade antes de criar uma chave de produção.',
  'Something went wrong. Please try again.': 'Algo deu errado. Tente novamente.',
  'Create API key': 'Criar chave de API',
  'Keys let your server talk to Cash.ew. This key will be created in {mode} mode.':
    'As chaves permitem que seu servidor se comunique com a Cash.ew. Esta chave será criada no modo {mode}.',
  Cancel: 'Cancelar',
  'Creating…': 'Criando…',
  'Create key': 'Criar chave',
  'Key name': 'Nome da chave',
  'e.g. Production server': 'ex.: Servidor de produção',
  'Live keys move real money. We’ll ask you to confirm your password.':
    'Chaves de produção movimentam dinheiro de verdade. Vamos pedir que você confirme sua senha.',
  'Test keys never touch real money. To create a live key, switch to Live in the header.':
    'Chaves de teste nunca movimentam dinheiro de verdade. Para criar uma chave de produção, mude para Produção no cabeçalho.',
  'Creating a live key is a sensitive action. Confirm your password to continue.':
    'Criar uma chave de produção é uma ação sensível. Confirme sua senha para continuar.',
  'Enter your endpoint URL': 'Informe a URL do seu endpoint',
  'The URL must start with https://': 'A URL deve começar com https://',
  'Enter a full URL starting with https://, e.g. https://example.com/webhooks':
    'Informe uma URL completa começando com https://, por exemplo https://exemplo.com/webhooks',
  'Select at least one event': 'Selecione pelo menos um evento',
  'Verify your identity before adding a live endpoint.': 'Verifique sua identidade antes de adicionar um endpoint de produção.',
  'Add webhook endpoint': 'Adicionar endpoint de webhook',
  'We’ll send {mode} mode events to this HTTPS URL as they happen.':
    'Enviaremos eventos do modo {mode} para esta URL HTTPS assim que acontecerem.',
  'Adding…': 'Adicionando…',
  'Add endpoint': 'Adicionar endpoint',
  'Endpoint URL': 'URL do endpoint',
  'Must be a public https:// address. Private network addresses are blocked. Building locally? See Documentation → Webhooks.':
    'Deve ser um endereço https:// público. Endereços de rede privada são bloqueados. Desenvolvendo localmente? Veja Documentação → Webhooks.',
  'Advanced: retries': 'Avançado: novas tentativas',
  'This is a Live endpoint: it receives real events. We’ll ask you to confirm your password.':
    'Este é um endpoint de produção: ele recebe eventos reais. Vamos pedir que você confirme sua senha.',
  'This is a Test endpoint. To add a Live endpoint, switch to Live in the header.':
    'Este é um endpoint de teste. Para adicionar um endpoint de produção, mude para Produção no cabeçalho.',
  'Adding a live endpoint is a sensitive action. Confirm your password to continue.':
    'Adicionar um endpoint de produção é uma ação sensível. Confirme sua senha para continuar.',
  'Answer from your server (shown as plain text)': 'Resposta do seu servidor (exibida como texto simples)',
  'Response body of attempt {attempt}': 'Corpo da resposta da tentativa {attempt}',
  '(truncated)': '(truncado)',
  'Attempt {attempt}': 'Tentativa {attempt}',
  [ctx('delivery attempt', 'Succeeded')]: 'Bem-sucedida',
  [ctx('delivery attempt', 'Failed')]: 'Falhou',
  [ctx('delivery attempt', 'Accepted')]: 'Aceita',
  'Delivery details': 'Detalhes da entrega',
  Close: 'Fechar',
  'Loading the delivery': 'Carregando a entrega',
  'Attempt {attempt} of {max}': 'Tentativa {attempt} de {max}',
  'Next attempt {when}': 'Próxima tentativa {when}',
  Attempts: 'Tentativas',
  'Waiting to be sent: no attempt has been made yet.': 'Aguardando envio: nenhuma tentativa foi feita ainda.',
  'No attempt was recorded for this delivery.': 'Nenhuma tentativa foi registrada para esta entrega.',
  Request: 'Requisição',
  'Request headers': 'Cabeçalhos da requisição',
  'This is the exact JSON that is sent as the request body.': 'Este é exatamente o JSON enviado como corpo da requisição.',
  'Copy payload': 'Copiar payload',
  'Event payload JSON': 'JSON do payload do evento',
  Developers: 'Desenvolvedores',
  'API keys': 'Chaves de API',
  Webhooks: 'Webhooks',
  Documentation: 'Documentação',
  'Example project': 'Projeto de exemplo',
  'Loading the example project': 'Carregando o projeto de exemplo',
  'API keys, webhooks and documentation to connect Cash.ew to your product.':
    'Chaves de API, webhooks e documentação para conectar a Cash.ew ao seu produto.',
  'Developer sections': 'Seções para desenvolvedores',
  'Events to send': 'Eventos a enviar',
  'Clear all': 'Limpar tudo',
  'Select all': 'Selecionar tudo',
  'API key revoked': 'Chave de API revogada',
  'Could not revoke the key': 'Não foi possível revogar a chave',
  'Secret keys authenticate requests from your server. Keep them private and never put them in client-side code.':
    'As chaves secretas autenticam as requisições do seu servidor. Mantenha-as privadas e nunca as coloque em código do lado do cliente.',
  'We couldn’t load your keys': 'Não foi possível carregar suas chaves',
  'Try again': 'Tentar novamente',
  'No API keys yet': 'Nenhuma chave de API ainda',
  'Create a test key to start building. It takes a second.': 'Crie uma chave de teste para começar a desenvolver. Leva só um segundo.',
  Name: 'Nome',
  Mode: 'Modo',
  Live: 'Produção',
  Test: 'Teste',
  Key: 'Chave',
  [ctx('api key', 'Created')]: 'Criada em',
  'Last used': 'Último uso',
  Never: 'Nunca',
  Status: 'Status',
  'Revoked {date}': 'Revogada em {date}',
  [ctx('api key', 'Active')]: 'Ativa',
  Actions: 'Ações',
  'Revoke {name}': 'Revogar {name}',
  Revoke: 'Revogar',
  '{active} of 10 active keys used.': '{active} de 10 chaves ativas em uso.',
  'Your live API key': 'Sua chave de API de produção',
  'Your test API key': 'Sua chave de API de teste',
  'Your API key': 'Sua chave de API',
  '“{name}” was created.': '“{name}” foi criada.',
  'Copy your key now — you won’t see it again': 'Copie sua chave agora — você não a verá novamente',
  'For your security we only store a fingerprint of this key. If you lose it, revoke it and create a new one.':
    'Por segurança, guardamos apenas uma impressão digital desta chave. Se você a perder, revogue-a e crie uma nova.',
  'Secret key': 'Chave secreta',
  'Revoke key': 'Revogar chave',
  'Revoke this key?': 'Revogar esta chave?',
  'Anything using “{name}” ({key}) will stop working immediately. This can’t be undone.':
    'Tudo que usa “{name}” ({key}) deixará de funcionar imediatamente. Isso não pode ser desfeito.',
  Quickstart: 'Início rápido',
  'Create your first payment in under a minute.': 'Crie seu primeiro pagamento em menos de um minuto.',
  'Copy quickstart': 'Copiar início rápido',
  'Create a key above and use a <b>test</b> key while you build: no real money moves. Key authentication works on the <code>/v1</code> endpoints. See the <docs>Documentation tab</docs> for every endpoint, test cards and the going-live checklist.':
    'Crie uma chave acima e use uma chave de <b>teste</b> enquanto desenvolve: nenhum dinheiro real é movimentado. A autenticação por chave funciona nos endpoints <code>/v1</code>. Veja a <docs>aba Documentação</docs> para todos os endpoints, cartões de teste e o checklist para entrar em produção.',
  'Retry settings saved': 'Configurações de novas tentativas salvas',
  'Retry settings': 'Configurações de novas tentativas',
  'What happens when your endpoint does not answer with a 2xx.': 'O que acontece quando seu endpoint não responde com um 2xx.',
  'Saving…': 'Salvando…',
  Save: 'Salvar',
  'Could not save the retry settings.': 'Não foi possível salvar as configurações de novas tentativas.',
  'Changes apply to events sent from now on. Lowering the attempts also applies to deliveries that are still waiting.':
    'As alterações valem para os eventos enviados a partir de agora. Reduzir o número de tentativas também vale para entregas que ainda estão aguardando.',
  'A fixed wait is never shorter than 30 seconds.': 'Uma espera fixa nunca é menor que 30 segundos.',
  'Wait between attempts': 'Espera entre tentativas',
  'Send a test event': 'Enviar um evento de teste',
  'Sent now, signed like a real event, to this endpoint only. One attempt, no retries.':
    'Enviado agora, assinado como um evento real, somente para este endpoint. Uma tentativa, sem novas tentativas.',
  'Sending…': 'Enviando…',
  'Send test event': 'Enviar evento de teste',
  'Could not send the test event.': 'Não foi possível enviar o evento de teste.',
  'Event to send': 'Evento a enviar',
  'Sample events carry <code>"simulated": true</code>: nothing was charged and nothing was paid out. Ignore them in your own books.':
    'Eventos de exemplo trazem <code>"simulated": true</code>: nada foi cobrado e nenhum saque foi pago. Ignore-os na sua contabilidade.',
  'Samples of payments and withdrawals are only sent to Test endpoints, so a live endpoint is never given an event that looks real.':
    'Exemplos de pagamentos e saques são enviados apenas a endpoints de teste, para que um endpoint de produção nunca receba um evento que pareça real.',
  'Event resent and delivered': 'Evento reenviado e entregue',
  'Event resent, your endpoint did not accept it': 'Evento reenviado, mas seu endpoint não o aceitou',
  'Could not resend the event': 'Não foi possível reenviar o evento',
  'Recent deliveries for {url}': 'Entregas recentes para {url}',
  'Delivery log': 'Log de entregas',
  'Event type': 'Tipo de evento',
  'All event types': 'Todos os tipos de evento',
  'We couldn’t load the deliveries': 'Não foi possível carregar as entregas',
  'No deliveries match these filters.': 'Nenhuma entrega corresponde a esses filtros.',
  'Nothing has been sent to this endpoint yet.': 'Nada foi enviado a este endpoint ainda.',
  'Use “Send test event” to try it.': 'Use “Enviar evento de teste” para experimentar.',
  'Waiting to be sent': 'Aguardando envio',
  'View request and response': 'Ver requisição e resposta',
  'Resend {type} {id}': 'Reenviar {type} {id}',
  Resend: 'Reenviar',
  'Load more': 'Carregar mais',
  'Endpoint enabled': 'Endpoint ativado',
  'Endpoint disabled': 'Endpoint desativado',
  'Could not update the endpoint': 'Não foi possível atualizar o endpoint',
  [ctx('endpoint', 'Active')]: 'Ativo',
  'Disabled (failing)': 'Desativado (com falhas)',
  [ctx('endpoint', 'Disabled')]: 'Desativado',
  'Subscribed events': 'Eventos assinados',
  'Added {date}': 'Adicionado em {date}',
  'Retries: {policy}': 'Novas tentativas: {policy}',
  'Last delivery: {state} · {when}': 'Última entrega: {state} · {when}',
  'No deliveries yet': 'Nenhuma entrega ainda',
  'Previous secret still valid until {date}': 'O segredo anterior continua válido até {date}',
  [ctx('endpoint', 'Enabled')]: 'Ativado',
  'for {host}': 'para {host}',
  'Disabled after repeated failures': 'Desativado após falhas repetidas',
  'Re-enable': 'Reativar',
  '{n} delivery in a row failed after all retries, so we stopped sending. Fix your endpoint, send a test event, then re-enable it.|{n} deliveries in a row failed after all retries, so we stopped sending. Fix your endpoint, send a test event, then re-enable it.':
    '{n} entrega seguida falhou após todas as novas tentativas, então paramos de enviar. Corrija seu endpoint, envie um evento de teste e reative-o.|{n} entregas seguidas falharam após todas as novas tentativas, então paramos de enviar. Corrija seu endpoint, envie um evento de teste e reative-o.',
  'Test event delivered': 'Evento de teste entregue',
  'Test event failed': 'Falha no evento de teste',
  'Your endpoint accepted the request.': 'Seu endpoint aceitou a requisição.',
  'Send test event to {host}': 'Enviar evento de teste para {host}',
  'Retry settings of {host}': 'Configurações de novas tentativas de {host}',
  'Roll signing secret of {host}': 'Rotacionar o segredo de assinatura de {host}',
  'Roll secret': 'Rotacionar segredo',
  'Delete endpoint {host}': 'Excluir endpoint {host}',
  Delete: 'Excluir',
  'Hide delivery log': 'Ocultar log de entregas',
  'Endpoint deleted': 'Endpoint excluído',
  'Could not delete the endpoint': 'Não foi possível excluir o endpoint',
  'Your new signing secret': 'Seu novo segredo de assinatura',
  'Could not roll the secret': 'Não foi possível rotacionar o segredo',
  'Webhook endpoints get a signed HTTPS request when something happens in your account, such as a payment succeeding. These are your <strong>{mode}</strong> mode endpoints; switch to Live in the header for live ones.':
    'Os endpoints de webhook recebem uma requisição HTTPS assinada quando algo acontece na sua conta, como um pagamento aprovado. Estes são seus endpoints do modo <strong>{mode}</strong>; mude para Produção no cabeçalho para ver os de produção.',
  'Webhook endpoints get a signed HTTPS request when something happens in your account, such as a payment succeeding. These are your <strong>{mode}</strong> mode endpoints.':
    'Os endpoints de webhook recebem uma requisição HTTPS assinada quando algo acontece na sua conta, como um pagamento aprovado. Estes são seus endpoints do modo <strong>{mode}</strong>.',
  'You’ve reached the limit of {max} {mode} endpoints. Delete one to add another.':
    'Você atingiu o limite de {max} endpoints de {mode}. Exclua um para adicionar outro.',
  'We couldn’t load your endpoints': 'Não foi possível carregar seus endpoints',
  'No {mode} webhook endpoints': 'Nenhum endpoint de webhook de {mode}',
  'Add an endpoint to be notified about payments and payouts.': 'Adicione um endpoint para ser notificado sobre pagamentos e saques.',
  'Endpoints are added by people whose role includes managing webhooks.':
    'Endpoints são adicionados por pessoas cuja função inclui gerenciar webhooks.',
  '{mode} webhook endpoints': 'Endpoints de webhook de {mode}',
  'Your signing secret': 'Seu segredo de assinatura',
  'Use it to verify the signature of every request sent to {url}.':
    'Use-o para verificar a assinatura de cada requisição enviada para {url}.',
  'Copy your signing secret now — you won’t see it again': 'Copie seu segredo de assinatura agora — você não o verá novamente',
  'Your previous secret keeps signing until {date}, next to this one, so you can deploy without downtime.':
    'Seu segredo anterior continua assinando até {date}, junto com este, para que você faça o deploy sem indisponibilidade.',
  'Store it in your server’s secret manager, like a password. If it leaks, roll it from the endpoint.':
    'Guarde-o no gerenciador de segredos do seu servidor, como uma senha. Se ele vazar, rotacione-o no endpoint.',
  'Signing secret': 'Segredo de assinatura',
  'Roll the signing secret?': 'Rotacionar o segredo de assinatura?',
  'We’ll create a new secret for {url}. The current one keeps working for {hours} hours, so you can update your server without dropping events.':
    'Vamos criar um novo segredo para {url}. O atual continua funcionando por {hours} horas, para você atualizar seu servidor sem perder eventos.',
  'Rolling a signing secret is a sensitive action. Confirm your password to continue.':
    'Rotacionar um segredo de assinatura é uma ação sensível. Confirme sua senha para continuar.',
  'Delete endpoint': 'Excluir endpoint',
  'Delete this endpoint?': 'Excluir este endpoint?',
  '{url} will stop receiving events and its delivery history is removed. This can’t be undone.':
    '{url} deixará de receber eventos e o histórico de entregas será removido. Isso não pode ser desfeito.',
  'HTTP {status} (redirect not followed)': 'HTTP {status} (redirecionamento não seguido)',
  'No request was sent.': 'Nenhuma requisição foi enviada.',
  'Your server did not answer.': 'Seu servidor não respondeu.',
  'The response was not text.': 'A resposta não era texto.',
  'No response body.': 'Sem corpo de resposta.',
  'All statuses': 'Todos os status',
  [ctx('delivery', 'Delivered')]: 'Entregue',
  [ctx('delivery', 'Failed')]: 'Falhou',
  'Retrying or waiting': 'Em nova tentativa ou aguardando',
  'Download project (.zip)': 'Baixar projeto (.zip)',
  '{n} file|{n} files': '{n} arquivo|{n} arquivos',
  'built in your browser': 'montado no seu navegador',
  'Why there is a server file': 'Por que existe um arquivo de servidor',
  'Creating a payment needs your <b>secret key</b>, and a secret key must never reach a browser: anyone who opens the page could read it. So the page (<code>public/</code>) only talks to <code>server.js</code>, and that small server talks to Cash.ew with the key. The server also decides the price and reads the payment result, so a customer cannot change either.':
    'Criar um pagamento exige sua <b>chave secreta</b>, e uma chave secreta nunca pode chegar a um navegador: qualquer pessoa que abrir a página poderia lê-la. Por isso a página (<code>public/</code>) só conversa com o <code>server.js</code>, e esse pequeno servidor conversa com a Cash.ew usando a chave. O servidor também define o preço e lê o resultado do pagamento, então o cliente não pode alterar nenhum dos dois.',
  'Secret keys go in .env, never in the browser': 'Chaves secretas ficam no .env, nunca no navegador',
  'Put your key only in the <code>.env</code> file next to <code>server.js</code> (it is never committed or sent anywhere). Do not paste it into HTML, JavaScript that runs in the page, a screenshot or a chat.':
    'Coloque sua chave apenas no arquivo <code>.env</code> ao lado do <code>server.js</code> (ele nunca é versionado nem enviado a lugar nenhum). Não a cole em HTML, em JavaScript executado na página, em captura de tela ou em um chat.',
  'Test or Live? The key decides': 'Teste ou Produção? A chave decide',
  'The Test / Live switch in the header does not matter here. This project uses whichever mode the key belongs to: <code>sk_test_…</code> for test (no real money), <code>sk_live_…</code> for live.':
    'A chave Teste / Produção no cabeçalho não importa aqui. Este projeto usa o modo ao qual a chave pertence: <code>sk_test_…</code> para teste (sem dinheiro real), <code>sk_live_…</code> para produção.',
  'Run it in 4 steps': 'Execute em 4 passos',
  'You need Node.js 18 or newer.': 'Você precisa do Node.js 18 ou superior.',
  '<b>Create a test key.</b> Switch the header to <b>Test</b>, then create a key under <keys>Developers > API keys</keys>. Copy it when it is shown: you will not see it again.':
    '<b>Crie uma chave de teste.</b> Mude o cabeçalho para <b>Teste</b> e crie uma chave em <keys>Desenvolvedores > Chaves de API</keys>. Copie-a quando ela for exibida: você não a verá novamente.',
  '<b>Unpack the project and add your key.</b> Download the zip above, then:':
    '<b>Descompacte o projeto e adicione sua chave.</b> Baixe o zip acima e depois:',
  'Copy setup commands': 'Copiar comandos de configuração',
  '<code>CASHEW_BASE_URL</code> is already set to {base}. In production use your Cash.ew API domain.':
    '<code>CASHEW_BASE_URL</code> já está definida como {base}. Em produção, use o domínio da API da Cash.ew.',
  '<b>Start the server.</b>': '<b>Inicie o servidor.</b>',
  'Copy start command': 'Copiar comando de início',
  '<b>Open the shop and pay.</b> Go to <shop>{url}</shop>, choose a product and press <b>Pay with Cash.ew</b>. On the checkout use the test card <code>4242 4242 4242 4242</code> (any future expiry, any CVC and ZIP), or pick an outcome if you see a Simulated checkout. See <cards>Test mode & test cards</cards>.':
    '<b>Abra a loja e pague.</b> Acesse <shop>{url}</shop>, escolha um produto e clique em <b>Pay with Cash.ew</b>. No checkout, use o cartão de teste <code>4242 4242 4242 4242</code> (qualquer validade futura, qualquer CVC e CEP), ou escolha um resultado se aparecer um checkout simulado. Veja <cards>Modo de teste e cartões de teste</cards>.',
  'How it works': 'Como funciona',
  'Five calls, and the key never leaves the server.': 'Cinco chamadas, e a chave nunca sai do servidor.',
  'Example project flow': 'Fluxo do projeto de exemplo',
  '<code>public/app.js</code> sends only the product and the quantity to <code>POST /api/checkout</code>.':
    'O <code>public/app.js</code> envia apenas o produto e a quantidade para <code>POST /api/checkout</code>.',
  '<code>server.js</code> looks the price up in its own catalogue and creates the payment session with your key and an <code>Idempotency-Key</code> built from the order id. It returns only the <code>checkoutUrl</code> and the order id.':
    'O <code>server.js</code> consulta o preço no próprio catálogo e cria a sessão de pagamento com sua chave e um <code>Idempotency-Key</code> montado a partir do id do pedido. Ele devolve apenas o <code>checkoutUrl</code> e o id do pedido.',
  'The browser goes to the checkout. The customer pays on the Cash.ew page; card details never touch this project.':
    'O navegador vai para o checkout. O cliente paga na página da Cash.ew; os dados do cartão nunca passam por este projeto.',
  'The customer returns to <code>complete.html</code>, which polls <code>/api/orders/:id</code> every 2 seconds for up to a minute.':
    'O cliente volta para <code>complete.html</code>, que consulta <code>/api/orders/:id</code> a cada 2 segundos por até um minuto.',
  '<code>server.js</code> reads <code>GET /v1/payment-sessions/:id</code> and answers <code>{ status, amount, currency }</code>. The page shows paid, declined, expired or still waiting.':
    'O <code>server.js</code> lê <code>GET /v1/payment-sessions/:id</code> e responde <code>{ status, amount, currency }</code>. A página mostra pago, recusado, expirado ou ainda aguardando.',
  'Project files': 'Arquivos do projeto',
  'Exactly what the zip contains. Copy any file with its button.':
    'Exatamente o que o zip contém. Copie qualquer arquivo com o botão dele.',
  'Source of {path}': 'Arquivo {path}',
  'Copy {path}': 'Copiar {path}',
  'Source code of {path}': 'Código-fonte de {path}',
  'Looking for the API reference? Open the <docs>Documentation tab</docs>.':
    'Procurando a referência da API? Abra a <docs>aba Documentação</docs>.',
  'Node.js server (no dependencies). Holds the secret key and talks to the Cash.ew API.':
    'Servidor Node.js (sem dependências). Guarda a chave secreta e conversa com a API da Cash.ew.',
  'npm start runs the server. No dependencies to install.': 'O npm start executa o servidor. Não há dependências para instalar.',
  'Copy to .env and add your TEST key. Never commit .env.': 'Copie para .env e adicione sua chave de TESTE. Nunca faça commit do .env.',
  'Setup, how it works and what to change before production.': 'Configuração, como funciona e o que mudar antes de ir para produção.',
  'The shop page.': 'A página da loja.',
  'Lists products and sends the customer to the Cash.ew checkout.': 'Lista os produtos e leva o cliente ao checkout da Cash.ew.',
  'Where the customer lands after paying.': 'Onde o cliente chega depois de pagar.',
  'Polls the server and shows the verified result.': 'Consulta o servidor e mostra o resultado verificado.',
  'Styles: small, accessible, light and dark.': 'Estilos: pequenos, acessíveis, claro e escuro.',
  Browser: 'Navegador',
  Customer: 'Cliente',
  'pays on /pay/:id': 'paga em /pay/:id',
  'The browser asks the example server to start a checkout. The server creates a payment session with the secret key and returns only the checkout address. The customer pays on the Cash.ew hosted page and comes back to the shop. The shop page asks the server for the order status every two seconds, and the server reads it from the Cash.ew API.':
    'O navegador pede ao servidor de exemplo para iniciar um checkout. O servidor cria uma sessão de pagamento com a chave secreta e devolve apenas o endereço do checkout. O cliente paga na página hospedada da Cash.ew e volta para a loja. A página da loja pergunta ao servidor o status do pedido a cada dois segundos, e o servidor o lê na API da Cash.ew.',
  'The secret key only exists in server.js. The browser never sees it, never sends an amount, and never decides whether an order was paid.':
    'A chave secreta só existe no server.js. O navegador nunca a vê, nunca envia um valor e nunca decide se um pedido foi pago.',
  [ctx('mode in a sentence', 'Live')]: 'produção',
  [ctx('mode in a sentence', 'Test')]: 'teste',
  '{n} second|{n} seconds': '{n} segundo|{n} segundos',
  '{n} minute|{n} minutes': '{n} minuto|{n} minutos',
  '{n} hour|{n} hours': '{n} hora|{n} horas',
  'Progressive ({waits})': 'Progressiva ({waits})',
  '{wait}, every time': '{wait}, sempre',
  '1 (never retry)': '1 (nunca tentar de novo)',
  'A failed delivery is not retried: 1 attempt in total.': 'Uma entrega com falha não é tentada de novo: 1 tentativa no total.',
  'If a delivery fails we try again after {w1}, up to {max} attempts in total.':
    'Se uma entrega falhar, tentamos de novo após {w1}, com até {max} tentativas no total.',
  'If a delivery fails we try again after {w1}, then {w2}, up to {max} attempts in total.':
    'Se uma entrega falhar, tentamos de novo após {w1} e depois {w2}, com até {max} tentativas no total.',
  'If a delivery fails we try again after {w1}, then {w2}, then {w3}, up to {max} attempts in total.':
    'Se uma entrega falhar, tentamos de novo após {w1}, depois {w2} e depois {w3}, com até {max} tentativas no total.',
  'If a delivery fails we try again after {w1}, then {w2}, then {w3}, and so on, up to {max} attempts in total.':
    'Se uma entrega falhar, tentamos de novo após {w1}, depois {w2}, depois {w3} e assim por diante, com até {max} tentativas no total.',
  '1 attempt, no retries': '1 tentativa, sem novas tentativas',
  '{max} attempts, progressive': '{max} tentativas, progressivo',
  '{max} attempts, every {wait}': '{max} tentativas, a cada {wait}',
  'Your endpoint answered with an error': 'Seu endpoint respondeu com um erro',
  'Redirect (we never follow redirects)': 'Redirecionamento (nunca seguimos redirecionamentos)',
  'Timed out': 'Tempo esgotado',
  'Could not connect': 'Não foi possível conectar',
  'DNS lookup failed': 'Falha na consulta DNS',
  'TLS / certificate error': 'Erro de TLS / certificado',
  'Address not allowed': 'Endereço não permitido',
  'URL not allowed': 'URL não permitida',
  'Payload too large': 'Payload grande demais',
  'Endpoint was disabled': 'O endpoint foi desativado',
  'Internal error, will retry': 'Erro interno, tentaremos de novo',
  'A payment succeeded': 'Um pagamento foi aprovado',
  'A payment failed': 'Um pagamento falhou',
  'A payment was refunded': 'Um pagamento foi reembolsado',
  'A payout was paid': 'Um saque foi pago',
  'A payout failed': 'Um saque falhou',
  [ctx('delivery', 'Scheduled')]: 'Agendada',
  [ctx('delivery', 'Retrying')]: 'Em nova tentativa',
  'Connection test': 'Teste de conexão',
  'A short message (webhook.test). Checks that we can reach your server and that your signature check accepts our request.':
    'Uma mensagem curta (webhook.test). Verifica se conseguimos alcançar seu servidor e se a sua verificação de assinatura aceita nossa requisição.',
  'Sample of the event you get when a payment succeeds.': 'Exemplo do evento que você recebe quando um pagamento é aprovado.',
  'Sample of the event you get when a card is declined.': 'Exemplo do evento que você recebe quando um cartão é recusado.',
  'Sample of the event you get when a refund is booked.': 'Exemplo do evento que você recebe quando um reembolso é registrado.',
  'Sample of the event you get when a withdrawal is paid.': 'Exemplo do evento que você recebe quando um saque é pago.',
  'Sample of the event you get when a withdrawal fails.': 'Exemplo do evento que você recebe quando um saque falha.',
  'Documentation sections': 'Seções da documentação',
  'Public link': 'Link público',
  'Copy the public documentation link': 'Copiar o link público da documentação',
  'Anyone can open the documentation and the example project with it, without an account.':
    'Qualquer pessoa pode abrir a documentação e o projeto de exemplo com ele, sem conta.',
  '<b>Open the shop and pay.</b> Go to <shop>{url}</shop>, choose a product and press <b>Pay with Cash.ew</b>. On the checkout use the test card <code>4242 4242 4242 4242</code> (any future expiry, any CVC and ZIP), or pick an outcome if you see a Simulated checkout. Safari with a card in Apple Wallet also shows Apple Pay, and Chrome with a saved card shows Google Pay. See <cards>Test mode & test cards</cards>.':
    '<b>Abra a loja e pague.</b> Acesse <shop>{url}</shop>, escolha um produto e clique em <b>Pay with Cash.ew</b>. No checkout, use o cartão de teste <code>4242 4242 4242 4242</code> (qualquer validade futura, qualquer CVC e CEP), ou escolha um resultado se aparecer um checkout simulado. O Safari com um cartão na Apple Wallet também mostra o Apple Pay, e o Chrome com um cartão salvo mostra o Google Pay. Veja <cards>Modo de teste e cartões de teste</cards>.',
  '<b>Open the shop and pay.</b> Go to <shop>{url}</shop>, enter any name, the test number <code>910000001</code> and the NIF <code>123456789</code>, choose a product and press <b>Pay with MB WAY</b>. The checkout waits for the approval, which the test simulator gives after about 5 seconds. See <cards>Test mode & test cards</cards>.':
    '<b>Abra a loja e pague.</b> Acesse <shop>{url}</shop>, informe qualquer nome, o número de teste <code>910000001</code> e o NIF <code>123456789</code>, escolha um produto e clique em <b>Pay with MB WAY</b>. O checkout aguarda a aprovação, que o simulador de teste dá após cerca de 5 segundos. Veja <cards>Modo de teste e cartões de teste</cards>.',
  'Example projects: shops that take payments': 'Projetos de exemplo: lojas que recebem pagamentos',
  'Three small, complete projects that already use the Cash.ew payment API: card, card with Apple Pay and Google Pay, and MB WAY. The customer picks a product, pays on the Cash.ew hosted checkout and comes back to a page that shows the <b>verified</b> result. Plain HTML and JavaScript in the browser, plus a small Node.js server (no dependencies, Node 18 or newer) that holds your secret key.':
    'Três projetos pequenos e completos que já usam a API de pagamentos da Cash.ew: cartão, cartão com Apple Pay e Google Pay, e MB WAY. O cliente escolhe um produto, paga no checkout hospedado da Cash.ew e volta para uma página que mostra o resultado <b>verificado</b>. HTML e JavaScript simples no navegador, mais um pequeno servidor Node.js (sem dependências, Node 18 ou superior) que guarda sua chave secreta.',
  'Example checkout': 'Checkout de exemplo',
  '<code>public/app.js</code> checks the name, phone number and NIF for quick feedback and sends them with the product and the quantity (never an amount) to <code>POST /api/checkout</code>.':
    'O <code>public/app.js</code> confere nome, telefone e NIF para dar um retorno rápido e os envia, com o produto e a quantidade (nunca um valor), para <code>POST /api/checkout</code>.',
  '<code>server.js</code> checks the details again, looks the price up in its own catalogue and creates the payment session with <code>paymentMethod: "mbway"</code>, the <code>customer</code>, the amount in euro cents, your key and an <code>Idempotency-Key</code> built from the order id. Cash.ew asks the customer in the MB WAY app right away. It returns only the <code>checkoutUrl</code> and the order id.':
    'O <code>server.js</code> confere os dados de novo, consulta o preço no próprio catálogo e cria a sessão de pagamento com <code>paymentMethod: "mbway"</code>, o <code>customer</code>, o valor em centavos de euro, sua chave e um <code>Idempotency-Key</code> montado a partir do id do pedido. A Cash.ew pede ao cliente, no app MB WAY, na mesma hora. Ele devolve apenas o <code>checkoutUrl</code> e o id do pedido.',
  'The browser goes to the checkout, which waits for the customer to approve in the MB WAY app. The customer pays the price plus 23% VAT.':
    'O navegador vai para o checkout, que aguarda o cliente aprovar no app MB WAY. O cliente paga o preço mais 23% de IVA.',
  'The test payment link could not be created. Try again.': 'Não foi possível criar o link de pagamento de teste. Tente novamente.',
  'Too many attempts. Wait {seconds} seconds and try again.': 'Muitas tentativas. Aguarde {seconds} segundos e tente novamente.',
  'Too many attempts. Wait a minute and try again.': 'Muitas tentativas. Aguarde um minuto e tente novamente.',
  'Your role cannot create payments. Ask the account owner for the Create payments permission.':
    'Sua função não pode criar pagamentos. Peça ao titular da conta a permissão Criar pagamentos.',
  'This payment method is not available right now. Try again in a moment, or contact support if it continues.':
    'Este meio de pagamento não está disponível agora. Tente novamente em instantes ou fale com o suporte se continuar.',
  'Try this checkout in test mode': 'Experimente este checkout em modo de teste',
  'Creates a test payment link in your account and opens the Cash.ew checkout in a new tab. No real money moves.':
    'Cria um link de pagamento de teste na sua conta e abre o checkout da Cash.ew em uma nova aba. Nenhum dinheiro real é movimentado.',
  'Sign in to try it in test mode': 'Entre para experimentar em modo de teste',
  'It needs a Cash.ew account. Nothing is sent from this page.': 'É preciso ter uma conta Cash.ew. Nada é enviado a partir desta página.',
  'The checkout address was not valid, so it was not opened.': 'O endereço do checkout não era válido, por isso não foi aberto.',
  'Test mode only': 'Somente modo de teste',
  'The example checkouts work only in test mode. Use the Test / Live switch in the header to go back to <b>Test</b>: nothing is ever created in live mode from this page.':
    'Os checkouts de exemplo funcionam somente em modo de teste. Use a chave Teste / Produção no cabeçalho para voltar a <b>Teste</b>: nada é criado em modo de produção a partir desta página.',
  'Your role cannot create payments, so this button is off. Ask the account owner for the Create payments permission.':
    'Sua função não pode criar pagamentos, por isso este botão está desativado. Peça ao titular da conta a permissão Criar pagamentos.',
  'Creating the test payment link': 'Criando o link de pagamento de teste',
  'Open the test checkout': 'Abrir o checkout de teste',
  'Could not open the test checkout': 'Não foi possível abrir o checkout de teste',
  'Test payment link created': 'Link de pagamento de teste criado',
  'The checkout should have opened in a new tab. If it did not, <open>open the checkout</open>. The payment appears in Payments (Test) once someone pays it.':
    'O checkout deve ter aberto em uma nova aba. Se não abriu, <open>abra o checkout</open>. O pagamento aparece em Pagamentos (Teste) quando alguém o pagar.',
  'Payment methods on the checkout': 'Meios de pagamento no checkout',
  'MB WAY only': 'Somente MB WAY',
  'Card or MB WAY': 'Cartão ou MB WAY',
  'The request carries the sample customer, with the test number that gets approved.':
    'A requisição leva o cliente de exemplo, com o número de teste que é aprovado.',
  'The customer chooses on the checkout and types their phone number and NIF there. Use a test number from the list.':
    'O cliente escolhe no checkout e informa lá o telefone e o NIF. Use um número de teste da lista.',
  'The request that is sent: <code>POST /api/payment-sessions</code>, made with your signed-in session (no API key). Your example server sends this same body, without <code>mode</code>, to <code>POST /v1/payment-sessions</code> with your secret key.':
    'A requisição enviada: <code>POST /api/payment-sessions</code>, feita com a sua sessão (sem chave de API). Seu servidor de exemplo envia este mesmo corpo, sem <code>mode</code>, para <code>POST /v1/payment-sessions</code> com a sua chave secreta.',
  'Copy the request': 'Copiar a requisição',
  'The request that is sent': 'A requisição enviada',
  'What you will see': 'O que você vai ver',
  'Safari (iPhone, iPad or Mac) with a card in Apple Wallet: an Apple Pay button above the card form.':
    'Safari (iPhone, iPad ou Mac) com um cartão na Apple Wallet: um botão Apple Pay acima do formulário do cartão.',
  'Chrome with a card saved in your Google account: a Google Pay button above the card form.':
    'Chrome com um cartão salvo na sua conta Google: um botão Google Pay acima do formulário do cartão.',
  'Any other browser or device: the card form only. That is correct, not a bug.':
    'Qualquer outro navegador ou dispositivo: apenas o formulário do cartão. Isso é o esperado, não é um erro.',
  'A Simulated checkout has no card form, so it has no wallet buttons either.':
    'Um checkout simulado não tem formulário de cartão, então também não tem botões de carteira.',
  'The card form. Pay with the test card <code>4242 4242 4242 4242</code> (any future expiry, any CVC and ZIP).':
    'O formulário do cartão. Pague com o cartão de teste <code>4242 4242 4242 4242</code> (qualquer validade futura, qualquer CVC e CEP).',
  'In some test environments the checkout is a Simulated checkout instead: pick an outcome rather than typing a card.':
    'Em alguns ambientes de teste o checkout é simulado: escolha um resultado em vez de digitar um cartão.',
  'Other test cards simulate declines and 3-D Secure; they are listed below.':
    'Outros cartões de teste simulam recusas e 3-D Secure; eles estão listados abaixo.',
  'Cash.ew asks the customer in the MB WAY app right away. In test mode nothing is sent to a phone: the checkout says "Approve in the MB WAY app" and the test number decides the outcome.':
    'A Cash.ew pede ao cliente, no app MB WAY, na mesma hora. Em modo de teste nada é enviado a um telefone: o checkout diz "Aprove no app MB WAY" e o número de teste define o resultado.',
  'With <code>{phone}</code> in the request the payment is approved after about 5 seconds. The other test numbers simulate a decline, no answer, a rejection and an MB WAY outage. The test NIF is <code>{nif}</code>.':
    'Com <code>{phone}</code> na requisição, o pagamento é aprovado após cerca de 5 segundos. Os outros números de teste simulam recusa, ausência de resposta, rejeição e indisponibilidade do MB WAY. O NIF de teste é <code>{nif}</code>.',
  'The customer pays {total} (the price {price} plus 23% VAT {vat}). You receive {price}.':
    'O cliente paga {total} (o preço {price} mais 23% de IVA {vat}). Você recebe {price}.',
  'Collects the MB WAY details and sends the customer to the Cash.ew checkout.':
    'Coleta os dados do MB WAY e leva o cliente ao checkout da Cash.ew.',
  'The rules for the MB WAY details and the VAT, used by the page and by server.js.':
    'As regras dos dados do MB WAY e do IVA, usadas pela página e pelo server.js.',
  'The customer pays by card on the Cash.ew hosted checkout. The shop sends no <code>paymentMethod</code>: card is the default. The checkout shows the card form; you never build one.':
    'O cliente paga com cartão no checkout hospedado da Cash.ew. A loja não envia <code>paymentMethod</code>: cartão é o padrão. O checkout mostra o formulário do cartão; você nunca precisa criar um.',
  'Card, Apple Pay and Google Pay': 'Cartão, Apple Pay e Google Pay',
  'The same API call as the card project, so <b>no extra code is needed</b>: Apple Pay and Google Pay are part of the card form of the Cash.ew checkout, which shows them by itself where the customer’s browser and wallet support them. This project is a separate, minimal variant with its own page copy and a wallet checklist in its README.':
    'A mesma chamada de API do projeto de cartão, então <b>nenhum código extra é necessário</b>: Apple Pay e Google Pay fazem parte do formulário de cartão do checkout da Cash.ew, que os mostra sozinho onde o navegador e a carteira do cliente os aceitam. Este projeto é uma variante própria e mínima, com texto de página próprio e uma lista de verificação das carteiras no README.',
  'For customers in Portugal, in euros only. The shop page collects name, Portuguese mobile number and NIF, and the server sends <code>paymentMethod: "mbway"</code> with the <code>customer</code>. The customer approves in the MB WAY app. Portuguese VAT of 23% is added on top of the price and paid by the customer; you receive the price. Set <code>PAYMENT_METHODS=card,mbway</code> to let the customer choose on the checkout instead.':
    'Para clientes em Portugal, somente em euros. A página da loja coleta nome, celular português e NIF, e o servidor envia <code>paymentMethod: "mbway"</code> com o <code>customer</code>. O cliente aprova no app MB WAY. O IVA português de 23% é somado ao preço e pago pelo cliente; você recebe o preço. Defina <code>PAYMENT_METHODS=card,mbway</code> para que o cliente escolha no checkout.',
};
export default catalogue;
