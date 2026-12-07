import type { Catalogue } from '../../runtime';

/**
 * pt-BR: the PROSE of the documentation, in reading order, keyed by the English text exactly as the content data (and `content/i18n.ts`) has it.
 * Code spans, link targets and {placeholders} are identical to the English: `docs.i18n.test.tsx` fails if a translation changes one of them, so an API
 * term can never be altered here. Edit the Portuguese freely; never edit a key (change the English in `content/` and the key follows).
 */
const catalogue: Catalogue = {
  'Get started': 'Primeiros passos',
  Overview: 'Visão geral',
  'Base URL': 'URL base',
  Format: 'Formato',
  'JSON requests and responses over HTTPS. Amounts are integers in minor units (cents).':
    'Requisições e respostas JSON sobre HTTPS. Os valores são números inteiros em unidades menores (centavos).',
  Currencies: 'Moedas',
  'Ways to pay': 'Formas de pagamento',
  Modes: 'Modos',
  '**Test** (`sk_test_` keys, simulated money) and **Live** (`sk_live_` keys, real money). The key decides the mode; they never mix.':
    '**Teste** (chaves `sk_test_`, dinheiro simulado) e **Produção** (chaves `sk_live_`, dinheiro real). A chave define o modo; eles nunca se misturam.',
  Endpoints: 'Endpoints',
  'The examples use the address of this app as the base URL. In production, use the API domain you were given when you deployed Cash.ew; the paths after it are the same.':
    'Os exemplos usam o endereço deste app como URL base. Em produção, use o domínio da API que você recebeu quando publicou a Cash.ew; os caminhos depois dele são os mesmos.',
  'First payment in 5 minutes': 'Primeiro pagamento em 5 minutos',
  'The shortest path from nothing to a paid test payment, using the dashboard.':
    'O caminho mais curto de nada até um pagamento de teste aprovado, usando o painel.',
  'Pick Test mode': 'Escolha o modo de teste',
  'Use the Test / Live switch in the header. Test mode uses simulated money, so you can experiment freely.':
    'Use a chave Teste / Produção no cabeçalho. O modo de teste usa dinheiro simulado, então você pode experimentar à vontade.',
  'Create an API key': 'Crie uma chave de API',
  'Keys are created in the mode selected in the header. Copy the secret when it is shown: you will not see it again.':
    'As chaves são criadas no modo selecionado no cabeçalho. Copie o segredo quando ele aparecer: você não poderá vê-lo de novo.',
  'Open API keys': 'Abrir chaves de API',
  'Create a payment': 'Criar um pagamento',
  'Create a payment in the dashboard (or call the API from the Quickstart below). You get a checkout link.':
    'Crie um pagamento no painel (ou chame a API a partir do Início rápido abaixo). Você recebe um link de checkout.',
  'Create payment': 'Criar pagamento',
  'Open the checkout and pay with a test card': 'Abra o checkout e pague com um cartão de teste',
  'Open the link, then pay with `4242 4242 4242 4242`, any future expiry, any CVC and any ZIP. If the checkout shows a Simulated checkout, pick an outcome there instead.':
    'Abra o link e pague com `4242 4242 4242 4242`, qualquer validade futura, qualquer CVC e qualquer CEP. Se o checkout mostrar um Checkout simulado, escolha um resultado nele.',
  'Go to Payments': 'Ir para Pagamentos',
  'Read the result from your server': 'Leia o resultado a partir do seu servidor',
  'Call `GET /v1/payment-sessions/:id` with your key and wait until `status` is no longer `open`. See [Getting the result](#webhooks).':
    'Chame `GET /v1/payment-sessions/:id` com a sua chave e aguarde até que `status` deixe de ser `open`. Veja [Como obter o resultado](#webhooks).',
  Authentication: 'Autenticação',
  'Authenticate server-to-server requests with a secret API key in the Authorization header.':
    'Autentique as requisições entre servidores com uma chave de API secreta no cabeçalho Authorization.',
  Header: 'Cabeçalho',
  'Keys are created under **Developers > API keys**, in the mode selected in the header: a **test** key (`sk_test_…`) works with simulated money; a **live** key (`sk_live_…`) moves real money and needs an approved account.':
    'As chaves são criadas em **Desenvolvedores > Chaves de API**, no modo selecionado no cabeçalho: uma chave de **teste** (`sk_test_…`) funciona com dinheiro simulado; uma chave de **produção** (`sk_live_…`) movimenta dinheiro real e exige uma conta aprovada.',
  'The secret is shown **once** when you create the key. Store it in an environment variable or a secrets manager.':
    'O segredo é exibido **uma única vez**, quando você cria a chave. Guarde-o em uma variável de ambiente ou em um gerenciador de segredos.',
  '**Never put a secret key in client-side code** (browsers, mobile apps, public repositories) and never paste one into a web page. Only your server should call `/v1`. Browsers only ever receive the hosted `checkoutUrl` of a payment session.':
    '**Nunca coloque uma chave secreta em código do lado do cliente** (navegadores, apps móveis, repositórios públicos) e nunca a cole em uma página web. Somente o seu servidor deve chamar `/v1`. Os navegadores só recebem o `checkoutUrl` hospedado de uma sessão de pagamento.',
  'Always send the key in the `Authorization` header. A key in a URL or query string is refused, because URLs end up in logs and browser history.':
    'Envie sempre a chave no cabeçalho `Authorization`. Uma chave em uma URL ou query string é recusada, porque URLs vão parar em logs e no histórico do navegador.',
  '**Rotate** by creating a new key, deploying it, then **revoking** the old one. A revoked key stops working immediately (401 `invalid_api_key`).':
    '**Troque** criando uma chave nova, publicando-a e, depois, **revogando** a antiga. Uma chave revogada deixa de funcionar imediatamente (401 `invalid_api_key`).',
  'Using a test key against live data (or the reverse): each key only sees its own mode, so you get `404 not_found`.':
    'Usar uma chave de teste com dados de produção (ou o contrário): cada chave enxerga apenas o próprio modo, então você recebe `404 not_found`.',
  'Sending the key as `?api_key=…` or in a cookie. Only the `Authorization: Bearer` header works.':
    'Enviar a chave como `?api_key=…` ou em um cookie. Somente o cabeçalho `Authorization: Bearer` funciona.',
  'Committing the key to git. Use an environment variable.': 'Versionar a chave no git. Use uma variável de ambiente.',
  Quickstart: 'Início rápido',
  'Three steps from zero to a paid test payment.': 'Três passos, do zero a um pagamento de teste aprovado.',
  '1. Create a session on your server': '1. Crie uma sessão no seu servidor',
  'Send the amount and currency. Add an `Idempotency-Key` so a retry never creates a second session.':
    'Envie o valor e a moeda. Adicione um `Idempotency-Key` para que uma nova tentativa nunca crie uma segunda sessão.',
  'Create a payment session (USD)': 'Criar uma sessão de pagamento (USD)',
  '2. Send the customer to checkoutUrl': '2. Envie o cliente para o checkoutUrl',
  'Redirect the browser to `checkoutUrl` from the response. The customer pays on the hosted page; you never handle card details. In test mode use a [test card](#test-mode).':
    'Redirecione o navegador para o `checkoutUrl` da resposta. O cliente paga na página hospedada; você nunca lida com dados de cartão. No modo de teste, use um [cartão de teste](#test-mode).',
  '3. Handle the result': '3. Trate o resultado',
  'Read the final `status` from your server with `GET /v1/payment-sessions/:id` (see [Getting the result](#webhooks)), then fulfil the order only when it is `succeeded`. Never trust the browser alone.':
    'Leia o `status` final no seu servidor com `GET /v1/payment-sessions/:id` (veja [Como obter o resultado](#webhooks)) e só então conclua o pedido, quando ele for `succeeded`. Nunca confie apenas no navegador.',
  'Example project': 'Projeto de exemplo',
  'A complete, runnable shop (HTML + JavaScript in the browser, a tiny Node.js server that holds the key) that already uses the payment API.':
    'Uma loja completa e executável (HTML + JavaScript no navegador, um pequeno servidor Node.js que guarda a chave) que já usa a API de pagamentos.',
  'The customer picks a product, is sent to the hosted checkout, pays there and comes back to a page that shows the **verified** result read from the API. It follows every rule of this guide: the secret key lives only on the server, the amount is decided by the server, every order has its own `Idempotency-Key`, and the status is never taken from the URL.':
    'O cliente escolhe um produto, é enviado ao checkout hospedado, paga lá e volta para uma página que mostra o resultado **verificado**, lido da API. Ele segue todas as regras deste guia: a chave secreta fica somente no servidor, o valor é definido pelo servidor, cada pedido tem o seu próprio `Idempotency-Key` e o status nunca é lido da URL.',
  'Needs Node.js 18 or newer and a **test** key. No npm dependencies to install.':
    'Requer Node.js 18 ou mais recente e uma chave de **teste**. Não há dependências npm para instalar.',
  'Run it in four steps: create a test key, copy `.env.example` to `.env`, run `node server.js`, open `http://localhost:3000`.':
    'Rode em quatro passos: crie uma chave de teste, copie `.env.example` para `.env`, execute `node server.js` e abra `http://localhost:3000`.',
  'There are three examples: card, card with Apple Pay and Google Pay (no extra code is needed), and MB WAY. Read every file, copy it, or download a project as one zip, and open a test checkout of each one in test mode.':
    'Há três exemplos: cartão, cartão com Apple Pay e Google Pay (nenhum código extra é necessário) e MB WAY. Leia cada arquivo, copie-o ou baixe um projeto em um único zip, e abra um checkout de teste de cada um em modo de teste.',
  'The documentation and the example projects can also be opened without an account, at `/docs` on this site: share that link with your team.':
    'A documentação e os projetos de exemplo também podem ser abertos sem conta, em `/docs` neste site: compartilhe esse link com a sua equipe.',
  'Open the Example project tab to read, copy and download the project.':
    'Abra a aba Projeto de exemplo para ler, copiar e baixar o projeto.',
  'Open Example project': 'Abrir Projeto de exemplo',
  'A payment session is a checkout link waiting for your customer. Creating one returns the hosted checkout link; no payment exists until the customer’s card is charged or declined.':
    'Uma sessão de pagamento é um link de checkout à espera do seu cliente. Criar uma devolve o link do checkout hospedado; nenhum pagamento existe até que o cartão do cliente seja cobrado ou recusado.',
  'Create a payment session and get its checkout link.': 'Crie uma sessão de pagamento e obtenha o link de checkout.',
  '30 requests/min per key': '30 requisições/min por chave',
  'Send the key as `Authorization: Bearer YOUR_SECRET_KEY` and the body as JSON (`Content-Type: application/json`). Unknown properties are rejected.':
    'Envie a chave como `Authorization: Bearer YOUR_SECRET_KEY` e o corpo como JSON (`Content-Type: application/json`). Propriedades desconhecidas são rejeitadas.',
  Parameters: 'Parâmetros',
  'Request body': 'Corpo da requisição',
  'Amount in minor units (cents): 2500 = 25.00. Whole numbers only, from 50 (0.50) to 99,999,999.':
    'Valor em unidades menores (centavos): 2500 = 25,00. Somente números inteiros, de 50 (0,50) a 99.999.999.',
  'Up to 200 characters. Shown to the customer on the checkout page. Name the product or service you really sell: the Terms of Service require it.':
    'Até 200 caracteres. Exibida ao cliente na página de checkout. Informe o produto ou serviço que você realmente vende: os Termos de Serviço exigem isso.',
  'A valid email address, up to 254 characters. Stored lower-cased.':
    'Um endereço de e-mail válido, com até 254 caracteres. Armazenado em minúsculas.',
  'Your own data, echoed back on the session. At most 10 keys; keys are 1-40 characters of letters, numbers, "_", "." or "-"; values are strings up to 200 characters. Never put secrets in it.':
    'Seus próprios dados, devolvidos na sessão. No máximo 10 chaves; as chaves têm de 1 a 40 caracteres entre letras, números, "_", "." ou "-"; os valores são strings de até 200 caracteres. Nunca coloque segredos aqui.',
  'Where the "Return to merchant" button on the checkout leads after the payment. Must be https:// (http://localhost is accepted for development), up to 2048 characters.':
    'Para onde o botão "Voltar ao comerciante" do checkout leva depois do pagamento. Deve ser https:// (http://localhost é aceito em desenvolvimento), com até 2048 caracteres.',
  'Request builder': 'Construtor de requisições',
  Examples: 'Exemplos',
  'USD payment, all options': 'Pagamento em USD, com todas as opções',
  'EUR payment': 'Pagamento em EUR',
  'Smallest possible request': 'A menor requisição possível',
  Response: 'Resposta',
  'What you’ll see: response 201 (USD)': 'O que você verá: resposta 201 (USD)',
  'What you’ll see: response 201 (EUR)': 'O que você verá: resposta 201 (EUR)',
  'The payment session object & statuses': 'O objeto da sessão de pagamento e os status',
  'Payment session fields': 'Campos da sessão de pagamento',
  'Unique id of the session (and of the payment it creates): `cashew_id_` + 15 letters and numbers. Sales from before this format keep their `pay_…` id.':
    'Identificador único da sessão (e do pagamento que ela cria): `cashew_id_` + 15 letras e números. Vendas anteriores a este formato mantêm o id `pay_…`.',
  'Always "payment_session".': 'Sempre "payment_session".',
  'Taken from the key you used: sk_test_ creates test sessions, sk_live_ live ones.':
    'Definido pela chave usada: sk_test_ cria sessões de teste, sk_live_ cria sessões de produção.',
  'Minor units.': 'Unidades menores.',
  'Upper case.': 'Maiúsculas.',
  '"open" while the customer has not paid, then "succeeded" or "failed"; "refunded" after a full refund; "expired" if it was never paid.':
    '"open" enquanto o cliente não pagou, depois "succeeded" ou "failed"; "refunded" após um reembolso total; "expired" se nunca foi paga.',
  'As sent, or null.': 'Como enviado, ou null.',
  'As sent (lower-cased), or null.': 'Como enviado (em minúsculas), ou null.',
  'As sent; an empty object when none.': 'Como enviado; um objeto vazio quando não há.',
  'The hosted checkout page. Send the customer here.': 'A página de checkout hospedada. Envie o cliente para cá.',
  'Sessions expire 24 hours after creation. After that an unpaid session becomes "expired" and its checkout shows "expired".':
    'As sessões expiram 24 horas após a criação. Depois disso, uma sessão não paga passa a "expired" e o checkout dela mostra "expired".',
  'Creation time.': 'Data de criação.',
  'Only on links that offer MB WAY: the ways it can be paid, how it was paid, and the MB WAY attempt (`awaiting_approval`, `succeeded`, `failed`, `expired`, with the VAT and the total). See [MB WAY (Portugal)](#mbway).':
    'Somente em links que oferecem MB WAY: as formas como pode ser pago, como foi pago e a tentativa MB WAY (`awaiting_approval`, `succeeded`, `failed`, `expired`, com o IVA e o total). Veja [MB WAY (Portugal)](#mbway).',
  Statuses: 'Status',
  'The card was declined or authentication failed. A failed session cannot be paid again: create a new one.':
    'O cartão foi recusado ou a autenticação falhou. Uma sessão que falhou não pode ser paga de novo: crie uma nova.',
  'Refunded in full.': 'Reembolsada por completo.',
  'Nobody paid before `expiresAt`. No payment was created and nothing was charged.':
    'Ninguém pagou antes de `expiresAt`. Nenhum pagamento foi criado e nada foi cobrado.',
  'Sending the amount in major units (`25.00`): it must be an integer in minor units, `2500`.':
    'Enviar o valor em unidades maiores (`25.00`): ele deve ser um número inteiro em unidades menores, `2500`.',
  'Creating the session in the browser. Only your server may hold the key.':
    'Criar a sessão no navegador. Somente o seu servidor pode guardar a chave.',
  'Retrying a timed-out request without an `Idempotency-Key`: you can end up with two sessions.':
    'Repetir uma requisição que expirou sem um `Idempotency-Key`: você pode acabar com duas sessões.',
  'Retrieve a payment': 'Consultar um pagamento',
  'Read a session’s current status, or page through all of them.': 'Leia o status atual de uma sessão ou percorra todas elas.',
  'Get one payment': 'Obter um pagamento',
  'Returns the payment session object. The session must belong to the mode of your key.':
    'Retorna o objeto da sessão de pagamento. A sessão deve pertencer ao modo da sua chave.',
  '100 requests/min per key': '100 requisições/min por chave',
  'Retrieve a payment session': 'Consultar uma sessão de pagamento',
  'What you’ll see: a session that was paid': 'O que você verá: uma sessão que foi paga',
  'List, filter & paginate': 'Listar, filtrar e paginar',
  'Newest first. Pages through every session of the mode of your key.':
    'Da mais recente para a mais antiga. Percorre todas as sessões do modo da sua chave.',
  'Query parameters': 'Parâmetros de consulta',
  '`open`, `succeeded`, `failed`, `refunded` or `expired`.': '`open`, `succeeded`, `failed`, `refunded` ou `expired`.',
  '1 to 100, default 25.': 'De 1 a 100, padrão 25.',
  'Pass the `nextCursor` of the previous page. `nextCursor: null` means there are no more pages.':
    'Informe o `nextCursor` da página anterior. `nextCursor: null` significa que não há mais páginas.',
  'Filter: succeeded EUR sessions': 'Filtro: sessões em EUR com sucesso',
  'Next page (pass the previous nextCursor)': 'Próxima página (informe o nextCursor anterior)',
  'Loop through every page': 'Percorrer todas as páginas',
  'What you’ll see': 'O que você verá',
  'Expecting simulated payments created with “Add a simulated payment instantly” to appear: the list only contains sessions created through the API.':
    'Esperar que pagamentos simulados criados com “Adicionar um pagamento simulado instantaneamente” apareçam: a lista contém apenas sessões criadas pela API.',
  'Building the cursor yourself: treat `nextCursor` as an opaque string.':
    'Montar o cursor por conta própria: trate `nextCursor` como uma string opaca.',
  'Hosted checkout': 'Checkout hospedado',
  'Send the customer to the session’s `checkoutUrl`: Cash.ew shows the payment page, collects the card and tells you the result through the API.':
    'Envie o cliente para o `checkoutUrl` da sessão: a Cash.ew exibe a página de pagamento, coleta o cartão e informa o resultado pela API.',
  'What you do': 'O que você faz',
  'Create a payment session on your server and keep its `id` with your order.':
    'Crie uma sessão de pagamento no seu servidor e guarde o `id` dela junto com o seu pedido.',
  'Redirect the customer (HTTP 303, or a link or button) to `checkoutUrl`.':
    'Redirecione o cliente (HTTP 303, ou um link ou botão) para o `checkoutUrl`.',
  'When the customer comes back (for example through your `returnUrl`) or after a short wait, read the result from the API.':
    'Quando o cliente voltar (por exemplo, pelo seu `returnUrl`) ou após uma curta espera, leia o resultado na API.',
  'What the checkout page does': 'O que a página de checkout faz',
  'Shows your business name, the amount, the currency and your `description`.':
    'Mostra o nome da sua empresa, o valor, a moeda e a sua `description`.',
  'Collects the card in Cash.ew’s secure, encrypted card fields and handles card errors and 3-D Secure authentication for you.':
    'Coleta o cartão nos campos de cartão seguros e criptografados da Cash.ew e trata erros de cartão e a autenticação 3-D Secure para você.',
  'Works the same in test and live mode. In test mode it also lists the [Cash.ew test cards](#test-mode).':
    'Funciona igual no modo de teste e no de produção. No modo de teste, também lista os [cartões de teste da Cash.ew](#test-mode).',
  'Refuses to take a payment for a session that has expired (24 hours) or was already paid.':
    'Recusa receber um pagamento de uma sessão que expirou (24 horas) ou que já foi paga.',
  'What happens after payment': 'O que acontece depois do pagamento',
  'The customer sees a confirmation (or a clear failure reason, such as a declined card) on the Cash.ew page.':
    'O cliente vê uma confirmação (ou um motivo claro de falha, como um cartão recusado) na página da Cash.ew.',
  'If you sent a `returnUrl`, a **Return to merchant** button leads back to your site. Cash.ew does not add the result to that URL: never treat the visit itself as proof of payment.':
    'Se você enviou um `returnUrl`, um botão **Voltar ao comerciante** leva de volta ao seu site. A Cash.ew não acrescenta o resultado a essa URL: nunca trate a simples visita como prova de pagamento.',
  'Cash.ew confirms the result with the card network and updates the session’s `status` to `succeeded` or `failed`.':
    'A Cash.ew confirma o resultado com a bandeira do cartão e atualiza o `status` da sessão para `succeeded` ou `failed`.',
  'How to read the result': 'Como ler o resultado',
  'Call `GET /v1/payment-sessions/:id` from your server and fulfil the order only when `status` is `succeeded`.':
    'Chame `GET /v1/payment-sessions/:id` a partir do seu servidor e conclua o pedido somente quando `status` for `succeeded`.',
  'If it is still `open`, poll every few seconds for a bounded time (see [Getting the result](#webhooks)).':
    'Se ainda estiver `open`, consulte a cada poucos segundos por um tempo limitado (veja [Como obter o resultado](#webhooks)).',
  'No card data ever touches your server or your website: the customer types the card only on the Cash.ew page.':
    'Nenhum dado de cartão passa pelo seu servidor ou pelo seu site: o cliente digita o cartão somente na página da Cash.ew.',
  'Redirect to the checkout (Node.js, Express)': 'Redirecionar para o checkout (Node.js, Express)',
  'Do not trust the browser for the outcome': 'Não confie no navegador para saber o resultado',
  'Landing on your `returnUrl` only means the customer left the checkout. Confirm the real result on your server with `GET /v1/payment-sessions/:id` before fulfilling an order.':
    'Chegar ao seu `returnUrl` significa apenas que o cliente saiu do checkout. Confirme o resultado real no seu servidor com `GET /v1/payment-sessions/:id` antes de concluir um pedido.',
  'Idempotency & retries': 'Idempotência e novas tentativas',
  'Make creating a session safe to retry.': 'Torne seguro repetir a criação de uma sessão.',
  'Send a unique `Idempotency-Key` (1-64 characters: letters, numbers, `_` or `-`; for example your order id) when creating a session. If your request times out, repeat it with the same key within 24 hours: you get the original session back, with an `Idempotent-Replayed: true` response header, instead of a duplicate.':
    'Envie um `Idempotency-Key` único (1-64 caracteres: letras, números, `_` ou `-`; por exemplo, o id do seu pedido) ao criar uma sessão. Se a requisição expirar, repita-a com a mesma chave dentro de 24 horas: você recebe a sessão original, com o cabeçalho de resposta `Idempotent-Replayed: true`, em vez de uma duplicata.',
  'Reusing a key with a **different** body, or while the first request is still running, answers `409 idempotency_conflict`. Only `POST /v1/payment-sessions` supports the header.':
    'Reutilizar uma chave com um corpo **diferente**, ou enquanto a primeira requisição ainda está em andamento, responde `409 idempotency_conflict`. Somente `POST /v1/payment-sessions` aceita o cabeçalho.',
  '1. First request (creates the session)': '1. Primeira requisição (cria a sessão)',
  '2. Same key and body again (curl -i shows the replay header)':
    '2. A mesma chave e o mesmo corpo de novo (curl -i mostra o cabeçalho de repetição)',
  'What you’ll see for the repeat': 'O que você verá na repetição',
  '3. Same key, different body': '3. A mesma chave, com um corpo diferente',
  'What you’ll see (409)': 'O que você verá (409)',
  'Generating a new random key on every retry: that defeats the protection. Derive it from your order id.':
    'Gerar uma chave aleatória nova a cada nova tentativa: isso anula a proteção. Derive a chave do id do seu pedido.',
  'Changing the amount between retries with the same key: that is a 409, create a new key for a new payment.':
    'Mudar o valor entre tentativas com a mesma chave: isso é um 409; crie uma chave nova para um pagamento novo.',
  Refunds: 'Reembolsos',
  'Return money for a succeeded payment.': 'Devolva o dinheiro de um pagamento aprovado.',
  'MB WAY payments cannot be refunded here': 'Pagamentos MB WAY não podem ser reembolsados aqui',
  'A refund request for an MB WAY payment answers `409 payment_not_refundable`. If a customer must get their money back, contact support. See [MB WAY (Portugal)](#mbway).':
    'Um pedido de reembolso de um pagamento MB WAY responde `409 payment_not_refundable`. Se um cliente precisar receber o dinheiro de volta, fale com o suporte. Veja [MB WAY (Portugal)](#mbway).',
  'Refund request body': 'Corpo da requisição de reembolso',
  'Minor units to refund, at least 1 and at most what is still refundable. Omit it (send `{}`) to refund the full remaining amount.':
    'Unidades menores a reembolsar, no mínimo 1 e no máximo o que ainda pode ser reembolsado. Omita (envie `{}`) para reembolsar todo o valor restante.',
  'Full refund': 'Reembolso total',
  'Partial refund (10.00)': 'Reembolso parcial (10,00)',
  'What you’ll see (201)': 'O que você verá (201)',
  'What you’ll see: refunding something that is not refundable (409)':
    'O que você verá: reembolsar algo que não pode ser reembolsado (409)',
  'Refunding a session that is still `open`, `failed` or `expired`: only `succeeded` ones can be refunded (409 `payment_not_refundable`).':
    'Reembolsar uma sessão que ainda está `open`, `failed` ou `expired`: somente as `succeeded` podem ser reembolsadas (409 `payment_not_refundable`).',
  'Refunding more than what is left: the second partial refund is limited to the remaining amount.':
    'Reembolsar mais do que resta: o segundo reembolso parcial é limitado ao valor restante.',
  'Expecting the fee back: the fee charged on a payment is not returned on a refund, and a later change of your rate never changes a payment that was already made.':
    'Esperar a taxa de volta: a taxa cobrada em um pagamento não é devolvida em um reembolso, e uma mudança posterior na sua tarifa nunca altera um pagamento que já foi feito.',
  'MB WAY (Portugal)': 'MB WAY (Portugal)',
  'Let your customers in Portugal pay with MB WAY: they approve the payment in the MB WAY app on their phone. No card, no typing numbers.':
    'Deixe seus clientes em Portugal pagarem com MB WAY: eles aprovam o pagamento no app MB WAY do celular. Sem cartão, sem digitar números.',
  'Create a payment session with paymentMethod "mbway": the customer is asked in their MB WAY app.':
    'Crie uma sessão de pagamento com paymentMethod "mbway": o cliente é consultado no app MB WAY dele.',
  'In short': 'Em resumo',
  'Use the same call as for cards, add `"paymentMethod": "mbway"` and the customer’s name, phone and NIF, and price in **EUR**. The customer approves in the app. You get the result by webhook, or by reading the payment.':
    'Use a mesma chamada dos cartões, adicione `"paymentMethod": "mbway"` e o nome, o telefone e o NIF do cliente, e defina o preço em **EUR**. O cliente aprova no app. Você recebe o resultado por webhook ou lendo o pagamento.',
  'What is MB WAY?': 'O que é o MB WAY?',
  'MB WAY is the most popular way to pay online in Portugal. The customer has an app on their phone linked to their bank account. Instead of typing a card number, they type their phone number, the app shows a request, and they approve it with their fingerprint or PIN.':
    'O MB WAY é a forma mais popular de pagar online em Portugal. O cliente tem um app no celular ligado à sua conta bancária. Em vez de digitar o número de um cartão, ele digita o número do telefone, o app mostra uma solicitação e ele a aprova com a digital ou o PIN.',
  'With Cash.ew you do not need a separate contract or a separate integration: it is one more way to pay, in the same API.':
    'Com a Cash.ew você não precisa de um contrato nem de uma integração separados: é mais uma forma de pagamento, na mesma API.',
  'How it works': 'Como funciona',
  'Your customer chooses **MB WAY** in your shop and gives their name, phone number and NIF.':
    'Seu cliente escolhe **MB WAY** na sua loja e informa o nome, o número de telefone e o NIF.',
  'Your server calls `POST /v1/payment-sessions` with `paymentMethod: "mbway"`.':
    'Seu servidor chama `POST /v1/payment-sessions` com `paymentMethod: "mbway"`.',
  'Cash.ew sends a request to the customer’s **MB WAY app**. The customer sees the amount to pay.':
    'A Cash.ew envia uma solicitação ao **app MB WAY** do cliente. O cliente vê o valor a pagar.',
  'The customer **approves** it in the app (usually within a minute). They have a few minutes to do it.':
    'O cliente **aprova** no app (geralmente em até um minuto). Ele tem alguns minutos para isso.',
  'Cash.ew confirms the payment, adds it to your balance and tells your server with a **webhook**. You can also read the payment at any time.':
    'A Cash.ew confirma o pagamento, o adiciona ao seu saldo e avisa o seu servidor por **webhook**. Você também pode ler o pagamento a qualquer momento.',
  'Nothing to confirm by yourself': 'Nada para confirmar por conta própria',
  'Cash.ew checks every MB WAY payment with MB WAY before it counts. A payment is only marked paid when MB WAY confirms it, so you never have to trust the customer’s browser.':
    'A Cash.ew confere cada pagamento MB WAY com o MB WAY antes de contabilizá-lo. Um pagamento só é marcado como pago quando o MB WAY o confirma, então você nunca precisa confiar no navegador do cliente.',
  'What you need': 'O que você precisa',
  Currency: 'Moeda',
  'Euro only. Send `"currency": "eur"`. MB WAY does not exist in other currencies.':
    'Somente euro. Envie `"currency": "eur"`. O MB WAY não existe em outras moedas.',
  'The customer’s phone': 'O telefone do cliente',
  'The **Portuguese mobile number** of their MB WAY account (91, 92, 93 or 96).':
    'O **celular português** da conta MB WAY dele (91, 92, 93 ou 96).',
  'The customer’s NIF': 'O NIF do cliente',
  'Their **9-digit Portuguese tax number**. MB WAY requires it.':
    'O **número de contribuinte português de 9 dígitos** dele. O MB WAY exige esse dado.',
  'A secret key': 'Uma chave secreta',
  'Your `sk_test_…` key to try it, your `sk_live_…` key to be paid. Keys work like for cards: see [Authentication](#authentication).':
    'Sua chave `sk_test_…` para experimentar e sua chave `sk_live_…` para receber. As chaves funcionam como nos cartões: veja [Autenticação](#authentication).',
  'A webhook endpoint': 'Um endpoint de webhook',
  'Recommended: so your server learns the result by itself. See [Webhooks overview](#webhooks-overview).':
    'Recomendado: para que o seu servidor saiba o resultado por conta própria. Veja a [Visão geral dos webhooks](#webhooks-overview).',
  'Live mode': 'Modo de produção',
  'MB WAY in live mode must be switched on for your account. Until it is, live requests answer `503 payments_unavailable`. Test mode always works. Ask support to enable it when you are ready.':
    'O MB WAY em modo de produção precisa ser ativado na sua conta. Até lá, as requisições de produção respondem `503 payments_unavailable`. O modo de teste sempre funciona. Peça ao suporte para ativá-lo quando estiver pronto.',
  'How much the customer pays': 'Quanto o cliente paga',
  "In Portugal, MB WAY payments carry **23% VAT**. Cash.ew adds it **on top of your price**: the customer pays your price plus VAT, and **you receive your price**, before Cash.ew's fee.":
    'Em Portugal, os pagamentos MB WAY têm **23% de IVA**. A Cash.ew o soma **por cima do seu preço**: o cliente paga o seu preço mais o IVA e **você recebe o seu preço**, antes da taxa da Cash.ew.',
  'You set (amount)': 'Você define (valor)',
  'The customer pays': 'O cliente paga',
  'You receive (before fees)': 'Você recebe (antes das taxas)',
  'The VAT is rounded to the cent. On €49.99 the VAT is 11.4977 → **€11.50**, so the customer pays **€61.49**. **Half a cent rounds up**: on €0.50 the VAT is 11.5 cents, which becomes 12 cents.':
    'O IVA é arredondado para o centavo. Em €49,99 o IVA é 11,4977 → **€11,50**, então o cliente paga **€61,49**. **Meio centavo arredonda para cima**: em €0,50 o IVA é 11,5 centavos, que viram 12 centavos.',
  'Your fee is calculated on **your price only**, never on the VAT. The VAT is not your money.':
    'A sua taxa é calculada **somente sobre o seu preço**, nunca sobre o IVA. O IVA não é dinheiro seu.',
  'The response shows every number: `mbway.vat.amount` and `mbway.totalAmount`. The hosted checkout page shows them to the customer too.':
    'A resposta mostra todos os números: `mbway.vat.amount` e `mbway.totalAmount`. A página de checkout hospedada também os mostra ao cliente.',
  'Create an MB WAY payment': 'Criar um pagamento MB WAY',
  'The price in euro cents: 10000 = €100.00. This is the amount YOU receive (before fees). The 23% VAT is added on top, for the customer to pay.':
    'O preço em centavos de euro: 10000 = €100,00. Este é o valor que VOCÊ recebe (antes das taxas). O IVA de 23% é somado por cima, para o cliente pagar.',
  'Always "eur". MB WAY exists only in euros: any other currency is refused with the error `mbway_currency_must_be_eur`.':
    'Sempre "eur". O MB WAY existe somente em euros: qualquer outra moeda é recusada com o erro `mbway_currency_must_be_eur`.',
  'Send "mbway" to ask the customer in their MB WAY app right away. (Without it the link is a card payment, as before.)':
    'Envie "mbway" para consultar o cliente no app MB WAY dele imediatamente. (Sem isso, o link é um pagamento com cartão, como antes.)',
  'The person who pays. All three fields below are required.': 'A pessoa que paga. Os três campos abaixo são obrigatórios.',
  'Their full name, 2 to 80 characters.': 'O nome completo dele, de 2 a 80 caracteres.',
  'The Portuguese mobile number of their MB WAY account: 9 digits starting with 91, 92, 93 or 96, with or without +351. Spaces and dashes are fine: "912 345 678" works.':
    'O celular português da conta MB WAY dele: 9 dígitos começando com 91, 92, 93 ou 96, com ou sem +351. Espaços e hifens são aceitos: "912 345 678" funciona.',
  'Their NIF, the 9-digit Portuguese tax number (for example 123456789). Cash.ew checks the number is valid. It is sent to MB WAY and not kept.':
    'O NIF dele, o número de contribuinte português de 9 dígitos (por exemplo, 123456789). A Cash.ew verifica se o número é válido. Ele é enviado ao MB WAY e não é guardado.',
  'Up to 200 characters. Shown to the customer. Name the product or service you really sell: the Terms of Service require it.':
    'Até 200 caracteres. Exibida ao cliente. Informe o produto ou serviço que você realmente vende: os Termos de Serviço exigem isso.',
  'Optional e-mail of the customer.': 'E-mail opcional do cliente.',
  'Your own data, echoed back on the payment. At most 10 keys. Never put secrets in it.':
    'Seus próprios dados, devolvidos no pagamento. No máximo 10 chaves. Nunca coloque segredos aqui.',
  'Where the "Return to merchant" button leads (only used by the hosted checkout page).':
    'Para onde o botão "Voltar ao comerciante" leva (usado apenas pela página de checkout hospedada).',
  'MB WAY payment, EUR 100.00': 'Pagamento MB WAY, EUR 100,00',
  'Retrying safely': 'Repetir com segurança',
  'Send an `Idempotency-Key` header (like in the example). If your request times out and you send it again with the same key, Cash.ew returns the same payment and does **not** ask the customer twice. See [Idempotency & retries](#idempotency).':
    'Envie um cabeçalho `Idempotency-Key` (como no exemplo). Se a sua requisição expirar e você a enviar de novo com a mesma chave, a Cash.ew devolve o mesmo pagamento e **não** consulta o cliente duas vezes. Veja [Idempotência e novas tentativas](#idempotency).',
  'The response': 'A resposta',
  'What you’ll see: response 201': 'O que você verá: resposta 201',
  'The fields that are new for MB WAY': 'Os campos que são novos no MB WAY',
  'The payment session id (`cashew_id_…`). Use it to read the result later.':
    'O id da sessão de pagamento (`cashew_id_…`). Use-o para ler o resultado depois.',
  'The session: "open" while the customer has not approved yet, then "succeeded" (paid) or "failed". See the statuses below.':
    'A sessão: "open" enquanto o cliente ainda não aprovou, depois "succeeded" (paga) ou "failed". Veja os status abaixo.',
  'The price you set, in cents (what you receive, before fees), and the currency.':
    'O preço que você definiu, em centavos (o que você recebe, antes das taxas), e a moeda.',
  '`["mbway"]` for this payment.': '`["mbway"]` para este pagamento.',
  'Appears once the payment has an outcome: how it was paid.': 'Aparece quando o pagamento tem um resultado: como foi pago.',
  '"awaiting_approval" (the customer was asked), "succeeded", "failed" or "expired" (nobody answered in time).':
    '"awaiting_approval" (o cliente foi consultado), "succeeded", "failed" ou "expired" (ninguém respondeu a tempo).',
  'The customer’s phone, masked: `+351 91•••••78`. The full number is never returned.':
    'O telefone do cliente, mascarado: `+351 91•••••78`. O número completo nunca é devolvido.',
  'The base amount in cents: the same as `amount`.': 'O valor base em centavos: o mesmo que `amount`.',
  '`rate` (0.23) and `amount`: the VAT in cents that is added on top.':
    '`rate` (0.23) e `amount`: o IVA em centavos que é somado por cima.',
  'What the customer pays: `amount` + VAT, in cents.': 'O que o cliente paga: `amount` + IVA, em centavos.',
  'The customer can approve until this moment (a few minutes after the request).':
    'O cliente pode aprovar até este momento (alguns minutos após a requisição).',
  'Why it did not succeed: `mbway_declined`, `mbway_rejected` or `mbway_expired`. Null otherwise.':
    'Por que não foi concluído: `mbway_declined`, `mbway_rejected` ou `mbway_expired`. Nulo nos demais casos.',
  'The other fields (`id`, `mode`, `amount`, `currency`, `checkoutUrl`, `expiresAt`…) are the same as for any payment session: see [Create a payment](#create-payment).':
    'Os demais campos (`id`, `mode`, `amount`, `currency`, `checkoutUrl`, `expiresAt`…) são os mesmos de qualquer sessão de pagamento: veja [Criar um pagamento](#create-payment).',
  'Or let the customer pay on the hosted page': 'Ou deixe o cliente pagar na página hospedada',
  'Do not want to collect the phone number and NIF yourself? Create the payment link with `paymentMethods` and send the customer to `checkoutUrl`. The page lets them choose **Card** or **MB WAY** and asks for the details itself.':
    'Não quer coletar o telefone e o NIF por conta própria? Crie o link de pagamento com `paymentMethods` e envie o cliente para o `checkoutUrl`. A página deixa o cliente escolher **Cartão** ou **MB WAY** e pede os dados por conta própria.',
  'A link that offers card and MB WAY': 'Um link que oferece cartão e MB WAY',
  '`paymentMethods` is a list: `["mbway"]` for MB WAY only, `["card","mbway"]` to offer both. It needs `"currency": "eur"`.':
    '`paymentMethods` é uma lista: `["mbway"]` somente para MB WAY, `["card","mbway"]` para oferecer os dois. Exige `"currency": "eur"`.',
  'Send either `paymentMethod` or `paymentMethods`, not both.': 'Envie `paymentMethod` ou `paymentMethods`, não os dois.',
  'On the page the customer sees the amount, the VAT and the total, then approves in their app. The page updates by itself.':
    'Na página, o cliente vê o valor, o IVA e o total e depois aprova no app dele. A página se atualiza sozinha.',
  'Statuses and what to do': 'Status e o que fazer',
  'What each state means': 'O que cada estado significa',
  '`status` (payment)': '`status` (pagamento)',
  'What it means': 'O que significa',
  'What to do': 'O que fazer',
  'The customer has been asked and has not answered yet.': 'O cliente foi consultado e ainda não respondeu.',
  'Wait. Show “Approve in your MB WAY app”. Do **not** deliver yet.': 'Aguarde. Mostre “Aprove no seu app MB WAY”. **Não** entregue ainda.',
  'The customer approved and MB WAY confirmed. The money is in your balance.':
    'O cliente aprovou e o MB WAY confirmou. O dinheiro está no seu saldo.',
  'Deliver the product or service.': 'Entregue o produto ou o serviço.',
  'The customer declined, or MB WAY or the bank did not authorise it. See `mbway.failureCode`.':
    'O cliente recusou, ou o MB WAY ou o banco não autorizou. Veja `mbway.failureCode`.',
  'Tell the customer. They can try again: create a new payment or use the same link.':
    'Avise o cliente. Ele pode tentar de novo: crie um novo pagamento ou use o mesmo link.',
  'Nobody approved in time.': 'Ninguém aprovou a tempo.',
  'Offer to send a new request.': 'Ofereça enviar uma nova solicitação.',
  'Failure codes (`mbway.failureCode`)': 'Códigos de falha (`mbway.failureCode`)',
  Code: 'Código',
  Meaning: 'Significado',
  'The customer declined the payment in the MB WAY app.': 'O cliente recusou o pagamento no app MB WAY.',
  'MB WAY or the customer’s bank did not authorise the payment.': 'O MB WAY ou o banco do cliente não autorizou o pagamento.',
  'The customer did not approve in time.': 'O cliente não aprovou a tempo.',
  'A payment that was approved': 'Um pagamento que foi aprovado',
  'A payment the customer declined': 'Um pagamento que o cliente recusou',
  'There is no “pending payment”': 'Não existe “pagamento pendente”',
  'While the customer has not answered, the payment session is `open`: a payment (with a status of `succeeded` or `failed`) only exists once there is an outcome. That is the same rule as for cards.':
    'Enquanto o cliente não responde, a sessão de pagamento está `open`: um pagamento (com status `succeeded` ou `failed`) só existe quando há um resultado. É a mesma regra dos cartões.',
  'Webhooks for MB WAY': 'Webhooks para MB WAY',
  'MB WAY payments use the **same webhooks as every other payment**: `payment.succeeded` and `payment.failed`, signed the same way. Nothing new to set up. The object inside has two extra fields for MB WAY: `paymentMethod` (`"mbway"`) and the `mbway` object.':
    'Os pagamentos MB WAY usam os **mesmos webhooks de todos os outros pagamentos**: `payment.succeeded` e `payment.failed`, assinados do mesmo jeito. Nada novo para configurar. O objeto dentro deles tem dois campos extras para MB WAY: `paymentMethod` (`"mbway"`) e o objeto `mbway`.',
  'payment.succeeded for an MB WAY payment': 'payment.succeeded de um pagamento MB WAY',
  'Verify the signature and answer `200` quickly: see [Verify signatures](#webhooks-verify).':
    'Verifique a assinatura e responda `200` rapidamente: veja [Verificar assinaturas](#webhooks-verify).',
  'Use `data.object.id` to find your order and `data.object.status` to decide what to do.':
    'Use `data.object.id` para encontrar o seu pedido e `data.object.status` para decidir o que fazer.',
  'If you miss a webhook, `GET /v1/payment-sessions/:id` always tells the truth.':
    'Se você perder um webhook, `GET /v1/payment-sessions/:id` sempre diz a verdade.',
  'Test MB WAY': 'Testar o MB WAY',
  'With your **`sk_test_…`** key, MB WAY runs in a **simulator**: no real phone is asked and no money moves. The phone number you send decides what happens, so you can test every case.':
    'Com a sua chave **`sk_test_…`**, o MB WAY roda em um **simulador**: nenhum telefone real é consultado e nenhum dinheiro se move. O número de telefone que você envia define o que acontece, então você pode testar todos os casos.',
  'Test phone numbers': 'Números de telefone de teste',
  'Phone number': 'Número de telefone',
  'What happens': 'O que acontece',
  When: 'Quando',
  'The customer approves: the payment succeeds': 'O cliente aprova: o pagamento é concluído com sucesso',
  'About 5 seconds after the request': 'Cerca de 5 segundos após a requisição',
  'The customer declines: failed, mbway_declined': 'O cliente recusa: failed, mbway_declined',
  'About 3 seconds after the request': 'Cerca de 3 segundos após a requisição',
  'Nobody answers: failed, mbway_expired': 'Ninguém responde: failed, mbway_expired',
  'After 120 seconds': 'Após 120 segundos',
  'MB WAY is unavailable: error processor_unavailable (503), nothing is created':
    'O MB WAY está indisponível: erro processor_unavailable (503), nada é criado',
  Immediately: 'Imediatamente',
  'The bank rejects it: failed, mbway_rejected': 'O banco rejeita: failed, mbway_rejected',
  '**Any other valid Portuguese mobile number** (for example 936543210) is approved after about 5 seconds.':
    '**Qualquer outro celular português válido** (por exemplo, 936543210) é aprovado após cerca de 5 segundos.',
  'Use any NIF with a valid check digit, for example `123456789`.':
    'Use qualquer NIF com dígito verificador válido, por exemplo `123456789`.',
  'The simulator sends the **same webhooks** as the real thing, so your whole integration is tested.':
    'O simulador envia os **mesmos webhooks** do sistema real, então toda a sua integração é testada.',
  'A phone number can be used **3 times per hour**: use different numbers when you test many payments.':
    'Um número de telefone pode ser usado **3 vezes por hora**: use números diferentes quando testar muitos pagamentos.',
  'Every number above is valid for the form in the checkout page too: the hosted page in test mode lists them.':
    'Todos os números acima também são válidos no formulário da página de checkout: a página hospedada, no modo de teste, os lista.',
  'Try it now': 'Experimente agora',
  'Run the request above with `phone` `910000001`, then read the payment two or three times: it moves from `awaiting_approval` to `succeeded`.':
    'Execute a requisição acima com `phone` `910000001` e depois leia o pagamento duas ou três vezes: ele passa de `awaiting_approval` para `succeeded`.',
  'Go live': 'Entrar em produção',
  'Verify your account': 'Verifique a sua conta',
  'Live payments need your identity verification approved. See [Going live](#going-live).':
    'Pagamentos em produção exigem a verificação de identidade aprovada. Veja [Entrar em produção](#going-live).',
  'Ask for MB WAY to be enabled': 'Peça a ativação do MB WAY',
  'Contact support so that MB WAY is switched on for your live account.':
    'Fale com o suporte para que o MB WAY seja ativado na sua conta de produção.',
  'Use your live key': 'Use a sua chave de produção',
  'Replace `sk_test_…` with `sk_live_…` on your server. Everything else stays the same.':
    'Troque `sk_test_…` por `sk_live_…` no seu servidor. Todo o resto continua igual.',
  'Add a live webhook endpoint': 'Adicione um endpoint de webhook de produção',
  'Webhooks are separate for test and live. Create a live endpoint for `payment.succeeded` and `payment.failed`.':
    'Os webhooks são separados para teste e produção. Crie um endpoint de produção para `payment.succeeded` e `payment.failed`.',
  'Open webhooks': 'Abrir webhooks',
  'Try one small real payment': 'Experimente um pequeno pagamento real',
  'Pay €1.00 yourself with your own MB WAY and check that the order is delivered once.':
    'Pague €1,00 você mesmo com o seu MB WAY e confira se o pedido é entregue uma única vez.',
  'Handle every outcome': 'Trate todos os resultados',
  'Show the customer a clear message for declined, rejected and expired, and let them try again.':
    'Mostre ao cliente uma mensagem clara para recusado, rejeitado e expirado, e deixe que ele tente de novo.',
  'MB WAY errors': 'Erros do MB WAY',
  'MB WAY errors and how to fix them': 'Erros do MB WAY e como corrigi-los',
  Why: 'Por quê',
  'How to fix it': 'Como corrigir',
  'You asked for MB WAY with a currency other than EUR.': 'Você pediu MB WAY com uma moeda diferente de EUR.',
  'Use `"currency": "eur"`.': 'Use `"currency": "eur"`.',
  'The phone is not a Portuguese mobile number.': 'O telefone não é um celular português.',
  'Send 9 digits starting with 91, 92, 93 or 96 (with or without +351).':
    'Envie 9 dígitos começando com 91, 92, 93 ou 96 (com ou sem +351).',
  'The NIF is not valid (wrong length or wrong check digit).': 'O NIF não é válido (tamanho ou dígito verificador incorreto).',
  'Ask the customer to check their 9-digit NIF.': 'Peça ao cliente para conferir o NIF de 9 dígitos.',
  'Something else is wrong: a missing `customer`, both `paymentMethod` and `paymentMethods`, an unknown field.':
    'Há outro problema: falta o `customer`, foram enviados `paymentMethod` e `paymentMethods` juntos ou há um campo desconhecido.',
  'Read `error.fields` and fix the named fields.': 'Leia `error.fields` e corrija os campos indicados.',
  'MB WAY is not switched on for live mode on your account.': 'O MB WAY não está ativado no modo de produção na sua conta.',
  'Contact support. Test mode is not affected.': 'Fale com o suporte. O modo de teste não é afetado.',
  'MB WAY could not be reached. Nothing was created.': 'Não foi possível contatar o MB WAY. Nada foi criado.',
  'Wait a moment and send the request again (with the same `Idempotency-Key`).':
    'Aguarde um instante e envie a requisição de novo (com o mesmo `Idempotency-Key`).',
  'Too many requests, or the same phone number was asked too many times (3 per hour).':
    'Requisições demais, ou o mesmo número de telefone foi consultado vezes demais (3 por hora).',
  'Wait. The `Retry-After` header says how long.': 'Aguarde. O cabeçalho `Retry-After` informa por quanto tempo.',
  'An MB WAY request is already waiting for the customer on this link.':
    'Já existe uma solicitação MB WAY aguardando o cliente neste link.',
  'Wait for the customer to answer, then read the payment.': 'Aguarde o cliente responder e depois leia o pagamento.',
  'You tried to refund an MB WAY payment.': 'Você tentou reembolsar um pagamento MB WAY.',
  'MB WAY payments cannot be refunded through the API: see “Limits and notes”.':
    'Pagamentos MB WAY não podem ser reembolsados pela API: veja “Limites e observações”.',
  'Example: wrong currency': 'Exemplo: moeda errada',
  'Example: invalid phone number': 'Exemplo: número de telefone inválido',
  'Limits and notes': 'Limites e observações',
  '**Euro only.** MB WAY exists only in EUR.': '**Somente euro.** O MB WAY existe somente em EUR.',
  '**No refunds through the API.** MB WAY payments cannot be refunded with `POST /v1/payment-sessions/:id/refunds`: it answers `409 payment_not_refundable`. If a customer must get their money back, contact support.':
    '**Sem reembolsos pela API.** Pagamentos MB WAY não podem ser reembolsados com `POST /v1/payment-sessions/:id/refunds`: a resposta é `409 payment_not_refundable`. Se um cliente precisar receber o dinheiro de volta, fale com o suporte.',
  '**The customer has a few minutes.** The request stays valid until `mbway.expiresAt`. After that the payment fails with `mbway_expired` and you can ask again.':
    '**O cliente tem alguns minutos.** A solicitação continua válida até `mbway.expiresAt`. Depois disso, o pagamento falha com `mbway_expired` e você pode consultar de novo.',
  '**Amount limits** are set by MB WAY and the customer’s bank. A payment above the customer’s limit is declined.':
    'Os **limites de valor** são definidos pelo MB WAY e pelo banco do cliente. Um pagamento acima do limite do cliente é recusado.',
  '**Your fee** is calculated on your price, not on the VAT. See your rates in Settings > Pricing.':
    'A **sua taxa** é calculada sobre o seu preço, não sobre o IVA. Veja as suas tarifas em Configurações > Preços.',
  '**Privacy.** The customer’s NIF and name are sent to MB WAY and are not kept. Cash.ew keeps only the masked phone number.':
    '**Privacidade.** O NIF e o nome do cliente são enviados ao MB WAY e não são guardados. A Cash.ew guarda apenas o número de telefone mascarado.',
  '**One request at a time.** While a customer is being asked, you cannot ask the same link again until they answer or it expires.':
    '**Uma solicitação por vez.** Enquanto um cliente está sendo consultado, você não pode consultar o mesmo link de novo até que ele responda ou a solicitação expire.',
  'What a refund attempt answers': 'O que uma tentativa de reembolso responde',
  'Questions people ask': 'Perguntas frequentes',
  'Does the customer need an account with Cash.ew?': 'O cliente precisa de uma conta na Cash.ew?',
  'No. They only need the MB WAY app and a Portuguese mobile number.': 'Não. Ele só precisa do app MB WAY e de um celular português.',
  'Where do I find the customer’s NIF?': 'Onde encontro o NIF do cliente?',
  'You ask for it in your checkout form. It is a 9-digit number printed on their citizen card and tax documents. Cash.ew checks that it is valid.':
    'Você o pede no seu formulário de checkout. É um número de 9 dígitos impresso no cartão de cidadão e nos documentos fiscais dele. A Cash.ew verifica se é válido.',
  'How long does the customer have?': 'Quanto tempo o cliente tem?',
  'A few minutes. `mbway.expiresAt` tells you the exact moment.': 'Alguns minutos. `mbway.expiresAt` informa o momento exato.',
  'The customer says they got no request. What now?': 'O cliente diz que não recebeu a solicitação. E agora?',
  'Check the phone number (it must be the one of their MB WAY account) and that they have the app installed. Wait for the payment to fail or expire, then send a new request.':
    'Confira o número de telefone (deve ser o da conta MB WAY dele) e se ele tem o app instalado. Espere o pagamento falhar ou expirar e então envie uma nova solicitação.',
  'Can I charge in dollars?': 'Posso cobrar em dólares?',
  'No. MB WAY is only in euros.': 'Não. O MB WAY existe somente em euros.',
  'Why is the amount in the app higher than my price?': 'Por que o valor no app é maior do que o meu preço?',
  'The app shows what the customer pays: your price plus 23% VAT. You still receive your price.':
    'O app mostra o que o cliente paga: o seu preço mais 23% de IVA. Você continua recebendo o seu preço.',
  'Can I refund an MB WAY payment?': 'Posso reembolsar um pagamento MB WAY?',
  'Not through the API. Contact support if a customer must be refunded.':
    'Não pela API. Fale com o suporte se um cliente precisar ser reembolsado.',
  'Do I need a different webhook?': 'Preciso de um webhook diferente?',
  'No. MB WAY uses `payment.succeeded` and `payment.failed`, like cards.':
    'Não. O MB WAY usa `payment.succeeded` e `payment.failed`, como os cartões.',
  Account: 'Conta',
  Balance: 'Saldo',
  'Your available and pending funds per currency, for the mode of your key.':
    'Seus fundos disponíveis e pendentes por moeda, no modo da sua chave.',
  'Retrieve your balance': 'Consultar o seu saldo',
  'What you’ll see (200)': 'O que você verá (200)',
  'All amounts are minor units. `available` can be paid out; `pending` is still settling, and `settlementDays` is the settlement delay in days for live payments. Test balances are simulated and settle within minutes.':
    'Todos os valores estão em unidades menores. `available` pode ser sacado; `pending` ainda está sendo liquidado, e `settlementDays` é o prazo de liquidação, em dias, dos pagamentos em produção. Os saldos de teste são simulados e liquidados em minutos.',
  'Reading a test balance as real money: test and live balances are separate ledgers and never mix.':
    'Ler um saldo de teste como dinheiro real: os saldos de teste e de produção são livros-razão separados e nunca se misturam.',
  Webhooks: 'Webhooks',
  'Webhooks overview': 'Visão geral dos webhooks',
  'Cash.ew calls your server when something happens, and signs every request so you can prove it came from us.':
    'A Cash.ew chama o seu servidor quando algo acontece e assina cada requisição para que você possa provar que ela veio de nós.',
  'A **webhook** is an HTTPS request that Cash.ew sends to a URL on your server: a payment succeeded, a payment failed, a refund was booked, a withdrawal was paid. You do not have to poll the API to find out. Every request is **signed with HMAC-SHA256**, so your server can check that it really came from Cash.ew and that nobody changed it on the way.':
    'Um **webhook** é uma requisição HTTPS que a Cash.ew envia a uma URL do seu servidor: um pagamento foi aprovado, um pagamento falhou, um reembolso foi registrado, um saque foi pago. Você não precisa consultar a API o tempo todo para saber. Cada requisição é **assinada com HMAC-SHA256**, para que o seu servidor confira que ela realmente veio da Cash.ew e que ninguém a alterou no caminho.',
  'Something happens in your account: a card payment succeeds, for example. Cash.ew records the **event** in the same step that records the payment, so an event never exists for something that did not happen, and never gets lost.':
    'Algo acontece na sua conta: por exemplo, um pagamento com cartão é aprovado. A Cash.ew registra o **evento** no mesmo passo que registra o pagamento; assim, um evento nunca existe para algo que não aconteceu e nunca se perde.',
  'Cash.ew sends a `POST` with a JSON body to every **endpoint** you registered for that event, in the same mode (test or live).':
    'A Cash.ew envia um `POST` com um corpo JSON a cada **endpoint** que você registrou para aquele evento, no mesmo modo (teste ou produção).',
  'The request carries a `Cash.ew-Signature` header. Your server recomputes it from the **raw body** and your **signing secret**, and rejects the request when it does not match.':
    'A requisição leva um cabeçalho `Cash.ew-Signature`. Seu servidor o recalcula a partir do **corpo bruto** e do seu **segredo de assinatura** e rejeita a requisição quando ele não confere.',
  'Your server answers with a `2xx` status **quickly**. Anything else (or no answer within 10 seconds) counts as a failure and is retried with backoff for about two days.':
    'Seu servidor responde com um status `2xx` **rapidamente**. Qualquer outra coisa (ou nenhuma resposta em 10 segundos) conta como falha e é repetida com espera crescente por cerca de dois dias.',
  'The path of an event': 'O caminho de um evento',
  'What you can rely on': 'No que você pode confiar',
  'At-least-once delivery': 'Entrega pelo menos uma vez',
  'An event is delivered at least once; during retries or after a resend you can receive it more than once. Deduplicate on the event `id`.':
    'Um evento é entregue pelo menos uma vez; durante as novas tentativas ou após um reenvio, você pode recebê-lo mais de uma vez. Elimine duplicatas pelo `id` do evento.',
  'No ordering guarantee': 'Sem garantia de ordem',
  'Events can arrive out of order (a retry of an older event can land after a newer one). Never assume order; re-fetch the object when it matters.':
    'Os eventos podem chegar fora de ordem (uma nova tentativa de um evento mais antigo pode chegar depois de um mais novo). Nunca presuma a ordem; busque o objeto de novo quando isso importar.',
  'Test and live are separate': 'Teste e produção são separados',
  'Endpoints belong to a mode. A test payment never reaches a live endpoint, and the other way round.':
    'Os endpoints pertencem a um modo. Um pagamento de teste nunca chega a um endpoint de produção, e vice-versa.',
  'The same neutral objects as the API': 'Os mesmos objetos neutros da API',
  'Payments are the same objects as `GET /v1/payment-sessions/:id`. Nothing in an event reveals how the card was processed.':
    'Os pagamentos são os mesmos objetos de `GET /v1/payment-sessions/:id`. Nada em um evento revela como o cartão foi processado.',
  'A payment exists only once a card was charged': 'Um pagamento só existe depois que um cartão foi cobrado',
  'An open checkout link nobody paid is a session, not a payment, and produces **no event**. You get `payment.succeeded` or `payment.failed` when the customer’s card attempt has an outcome. Sessions that merely expire send nothing.':
    'Um link de checkout aberto que ninguém pagou é uma sessão, não um pagamento, e **não gera evento**. Você recebe `payment.succeeded` ou `payment.failed` quando a tentativa de cartão do cliente tem um resultado. Sessões que apenas expiram não enviam nada.',
  'Ready to try it? Add an endpoint and send a test event.': 'Quer experimentar? Adicione um endpoint e envie um evento de teste.',
  'Open Webhooks': 'Abrir Webhooks',
  'Set up an endpoint': 'Configure um endpoint',
  'Register a public HTTPS URL, pick the events, and store the signing secret.':
    'Registre uma URL HTTPS pública, escolha os eventos e guarde o segredo de assinatura.',
  'In the dashboard': 'No painel',
  'Choose the mode': 'Escolha o modo',
  'Switch Test / Live in the header. Endpoints are **per mode**: add a test endpoint first.':
    'Alterne Teste / Produção no cabeçalho. Os endpoints são **por modo**: adicione primeiro um endpoint de teste.',
  'Add the endpoint': 'Adicione o endpoint',
  'Developers > Webhooks > **Add endpoint**. Enter the HTTPS URL of your server and tick the events you want. A live endpoint needs approved identity verification and asks for your password.':
    'Desenvolvedores > Webhooks > **Adicionar endpoint**. Informe a URL HTTPS do seu servidor e marque os eventos desejados. Um endpoint de produção exige a verificação de identidade aprovada e pede a sua senha.',
  'Copy the signing secret': 'Copie o segredo de assinatura',
  'It starts with `cwhs_` and is shown **once**. Put it in your server’s secret store (for example `CASHEW_WEBHOOK_SECRET`). If you lose it, roll it from the endpoint: you get a new one and the old one keeps working for 24 hours.':
    'Ele começa com `cwhs_` e é exibido **uma única vez**. Guarde-o no cofre de segredos do seu servidor (por exemplo, `CASHEW_WEBHOOK_SECRET`). Se o perder, gere um novo no endpoint: você recebe um novo e o antigo continua funcionando por 24 horas.',
  'Send a test event': 'Envie um evento de teste',
  'Press **Send test event** on the endpoint and choose what to send: a connection test, or (on a test endpoint) a sample of a real event. You see your server’s answer at once, and the request in the **Delivery log**.':
    'Clique em **Enviar evento de teste** no endpoint e escolha o que enviar: um teste de conexão ou, em um endpoint de teste, um exemplo de um evento real. Você vê a resposta do seu servidor na hora e a requisição no **Log de entregas**.',
  'What the URL must look like': 'Como a URL deve ser',
  '`https://` with a certificate from a public authority (we verify it). Ports **443** and **8443** only.':
    '`https://` com um certificado de uma autoridade pública (nós o verificamos). Somente as portas **443** e **8443**.',
  'A **public** address. Private networks, `localhost`, loopback, link-local and cloud-metadata addresses are refused, both when you save the URL and again every time we send (we resolve the name ourselves and connect to a public IP).':
    'Um endereço **público**. Redes privadas, `localhost`, loopback, link-local e endereços de metadados de nuvem são recusados, tanto quando você salva a URL quanto a cada envio (nós resolvemos o nome e nos conectamos a um IP público).',
  'No credentials in the URL (`https://user:pass@…`). Authenticate requests with the signature, not with a secret in the address.':
    'Sem credenciais na URL (`https://user:pass@…`). Autentique as requisições pela assinatura, não por um segredo no endereço.',
  'We **never follow redirects**: a `301`/`302` answer counts as a failure. Register the final URL.':
    '**Nunca seguimos redirecionamentos**: uma resposta `301`/`302` conta como falha. Registre a URL final.',
  Limits: 'Limites',
  'Webhook limits': 'Limites dos webhooks',
  What: 'O quê',
  Limit: 'Limite',
  '5 per mode (test, live)': '5 por modo (teste, produção)',
  'Your answer': 'Sua resposta',
  'a `2xx` within 10 seconds': 'um `2xx` em até 10 segundos',
  'at most 64 KB (events are about 1 KB)': 'no máximo 64 KB (os eventos têm cerca de 1 KB)',
  'Delivery log': 'Log de entregas',
  'kept 30 days': 'guardado por 30 dias',
  'Attempts per event': 'Tentativas por evento',
  '8 over about two days': '8 ao longo de cerca de dois dias',
  'Local development': 'Desenvolvimento local',
  'Cash.ew cannot reach `http://localhost` on your laptop, and it refuses private addresses on purpose. Use a **tunnel** that gives your local server a public HTTPS URL, such as ngrok or Cloudflare Tunnel, and register that URL as a **test** endpoint:':
    'A Cash.ew não consegue acessar `http://localhost` no seu notebook e recusa endereços privados de propósito. Use um **túnel** que dê ao seu servidor local uma URL HTTPS pública, como o ngrok ou o Cloudflare Tunnel, e registre essa URL como um endpoint de **teste**:',
  'Expose a local server on port 3000': 'Expor um servidor local na porta 3000',
  'Running the Cash.ew API yourself in development?': 'Está rodando a API da Cash.ew por conta própria em desenvolvimento?',
  'Set `WEBHOOK_ALLOW_PRIVATE_TARGETS=true` in the API’s `.env`. Endpoints may then use `http://localhost:PORT` (and `127.0.0.1`, `[::1]`). It exists for local development only: the API **refuses to start** with it enabled in production, and it never opens private networks or metadata addresses.':
    'Defina `WEBHOOK_ALLOW_PRIVATE_TARGETS=true` no `.env` da API. Os endpoints poderão então usar `http://localhost:PORT` (e `127.0.0.1`, `[::1]`). Isso existe somente para desenvolvimento local: a API **se recusa a iniciar** com essa opção ativada em produção, e ela nunca abre redes privadas nem endereços de metadados.',
  'Registering a URL that redirects (for example `http` to `https`, or a trailing-slash redirect): the redirect is not followed and every delivery fails.':
    'Registrar uma URL que redireciona (por exemplo, de `http` para `https`, ou um redirecionamento por barra final): o redirecionamento não é seguido e todas as entregas falham.',
  'Putting the live URL in a test endpoint or the other way round: test events never reach live endpoints.':
    'Colocar a URL de produção em um endpoint de teste ou o contrário: eventos de teste nunca chegam a endpoints de produção.',
  'Pasting the secret in your source code or a chat: it is a password.':
    'Colar o segredo no seu código-fonte ou em um chat: ele é uma senha.',
  Events: 'Eventos',
  'Every event type, when it fires and which object it carries.': 'Todos os tipos de evento, quando disparam e qual objeto carregam.',
  'Event types': 'Tipos de evento',
  Event: 'Evento',
  'Fires when': 'Dispara quando',
  'A card was charged: the payment is `succeeded`. Also when a retry succeeds after a declined attempt on the same session.':
    'Um cartão foi cobrado: o pagamento está `succeeded`. Também quando uma nova tentativa é aprovada após uma tentativa recusada na mesma sessão.',
  'Payment session (`status: "succeeded"`)': 'Sessão de pagamento (`status: "succeeded"`)',
  'The customer’s card attempt was declined: the payment is `failed`. A later successful attempt on the same session sends `payment.succeeded`.':
    'A tentativa de cartão do cliente foi recusada: o pagamento está `failed`. Uma tentativa aprovada depois, na mesma sessão, envia `payment.succeeded`.',
  'Payment session (`status: "failed"`, with `failureCode`)': 'Sessão de pagamento (`status: "failed"`, com `failureCode`)',
  'A refund was booked, full or partial. One event per refund.': 'Um reembolso foi registrado, total ou parcial. Um evento por reembolso.',
  Refund: 'Reembolso',
  'A USDT withdrawal reached `paid`: it was sent, with its `txHash`.': 'Um saque em USDT chegou a `paid`: foi enviado, com o seu `txHash`.',
  'Payout (`status: "paid"`)': 'Saque (`status: "paid"`)',
  'A withdrawal reached `failed`: the amount went back to the balance.': 'Um saque chegou a `failed`: o valor voltou para o saldo.',
  'Payout (`status: "failed"`, with `failureReason`)': 'Saque (`status: "failed"`, com `failureReason`)',
  'Only when you press **Send test event** and choose the connection test. You do not subscribe to it.':
    'Somente quando você clica em **Enviar evento de teste** e escolhe o teste de conexão. Você não se inscreve nele.',
  'A short test message': 'Uma mensagem de teste curta',
  'Payments versus sessions': 'Pagamentos e sessões',
  'A **payment** exists only once a card was charged, and it has an outcome: `succeeded` or `failed` (and later `refunded`). There is no “pending” payment. An unpaid checkout link is a **session** (`open` or `expired`) and sends no event; read it with `GET /v1/payment-sessions/:id`. If you need to react to an abandoned link, check your open sessions after their 24 hours.':
    'Um **pagamento** só existe depois que um cartão foi cobrado e tem um resultado: `succeeded` ou `failed` (e, mais tarde, `refunded`). Não existe pagamento “pendente”. Um link de checkout não pago é uma **sessão** (`open` ou `expired`) e não envia evento; leia-o com `GET /v1/payment-sessions/:id`. Se precisar reagir a um link abandonado, confira as suas sessões abertas depois das 24 horas delas.',
  'Choosing events': 'Escolhendo eventos',
  'Subscribe only to what you act on. A shop usually needs `payment.succeeded`, `payment.failed` and `payment.refunded`.':
    'Inscreva-se somente no que você trata. Uma loja normalmente precisa de `payment.succeeded`, `payment.failed` e `payment.refunded`.',
  'An endpoint that is not subscribed to an event type never receives it.':
    'Um endpoint que não está inscrito em um tipo de evento nunca o recebe.',
  'You can change nothing about a delivered event: to react to new types later, add them to a new endpoint.':
    'Nada em um evento já entregue pode ser alterado: para reagir a tipos novos mais tarde, adicione-os a um novo endpoint.',
  'fulfil the order (after re-fetching the payment, see [Handle events safely](#webhooks-safely)).':
    'concluir o pedido (depois de buscar o pagamento de novo, veja [Trate os eventos com segurança](#webhooks-safely)).',
  'tell the customer, offer another attempt.': 'avisar o cliente e oferecer outra tentativa.',
  'update the order and your accounting.': 'atualizar o pedido e a sua contabilidade.',
  'reconcile with the transfer on the blockchain (the `txHash`).': 'conciliar com a transferência na blockchain (o `txHash`).',
  'Event object & payloads': 'Objeto do evento e payloads',
  'The envelope every event shares, and a complete example for each type.':
    'O envelope que todo evento compartilha e um exemplo completo de cada tipo.',
  'The envelope': 'O envelope',
  'The request body is one JSON object. Its fields never change meaning within an `apiVersion`; new optional fields can appear, so **ignore fields you do not know**.':
    'O corpo da requisição é um único objeto JSON. Seus campos nunca mudam de significado dentro de uma `apiVersion`; novos campos opcionais podem aparecer, então **ignore os campos que você não conhece**.',
  'Event envelope': 'Envelope do evento',
  'Unique event id (`evt_…`). The same event keeps the same id on every retry and resend: **use it to deduplicate**.':
    'Id único do evento (`evt_…`). O mesmo evento mantém o mesmo id em cada nova tentativa e reenvio: **use-o para eliminar duplicatas**.',
  'Always `"event"`.': 'Sempre `"event"`.',
  'What happened, e.g. `payment.succeeded`. See [Events](#webhooks-events).':
    'O que aconteceu, por exemplo `payment.succeeded`. Veja [Eventos](#webhooks-events).',
  'Version of this envelope. Currently `"2026-11-01"`.': 'Versão deste envelope. Atualmente `"2026-11-01"`.',
  '`"test"` or `"live"`. Test events only go to test endpoints, live events only to live endpoints.':
    '`"test"` ou `"live"`. Eventos de teste vão somente a endpoints de teste, e eventos de produção somente a endpoints de produção.',
  'When the event was created (ISO 8601, UTC). Not the time of delivery: retries keep it.':
    'Quando o evento foi criado (ISO 8601, UTC). Não é a hora da entrega: as novas tentativas o mantêm.',
  'Present, and `true`, **only** on events sent from **Send test event** (the connection test and the samples). They describe nothing that really happened: never ship, fulfil or book on one. Real events do not have this field.':
    'Presente, e `true`, **somente** em eventos enviados por **Enviar evento de teste** (o teste de conexão e os exemplos). Eles não descrevem nada que realmente aconteceu: nunca despache, conclua nem registre nada a partir de um. Eventos reais não têm este campo.',
  'The object the event is about: a payment session, a refund or a payout (see the tables below).':
    'O objeto sobre o qual o evento trata: uma sessão de pagamento, um reembolso ou um saque (veja as tabelas abaixo).',
  'Payment session object (payment.succeeded and payment.failed)': 'Objeto da sessão de pagamento (payment.succeeded e payment.failed)',
  'The payment session id (`cashew_id_…`): the same id as in `GET /v1/payment-sessions/:id`.':
    'O id da sessão de pagamento (`cashew_id_…`): o mesmo id de `GET /v1/payment-sessions/:id`.',
  '`"test"` or `"live"`.': '`"test"` ou `"live"`.',
  'Amount in minor units (cents): `2500` = 25.00.': 'Valor em unidades menores (centavos): `2500` = 25,00.',
  '`succeeded` for `payment.succeeded`, `failed` for `payment.failed`.':
    '`succeeded` em `payment.succeeded`, `failed` em `payment.failed`.',
  'What you sent when you created the session.': 'O que você enviou ao criar a sessão.',
  'The customer e-mail you provided, if any.': 'O e-mail do cliente que você informou, se houver.',
  'Your own key/value data from the session: the easiest way to find your order.':
    'Seus próprios dados chave/valor da sessão: a forma mais fácil de encontrar o seu pedido.',
  'The hosted checkout page of this session.': 'A página de checkout hospedada desta sessão.',
  'When the session stops being payable (ISO 8601).': 'Quando a sessão deixa de poder ser paga (ISO 8601).',
  'When the session was created (ISO 8601).': 'Quando a sessão foi criada (ISO 8601).',
  'Why the card was declined (`card_declined`, `insufficient_funds`, `expired_card`). `null` unless the payment failed.':
    'Por que o cartão foi recusado (`card_declined`, `insufficient_funds`, `expired_card`). `null` a menos que o pagamento tenha falhado.',
  'Refund object': 'Objeto de reembolso',
  'The refund id (`ref_…`).': 'O id do reembolso (`ref_…`).',
  'The payment (session) that was refunded.': 'O pagamento (sessão) que foi reembolsado.',
  'Amount of THIS refund, in minor units.': 'Valor DESTE reembolso, em unidades menores.',
  'Everything refunded on the payment so far, this refund included.':
    'Tudo o que já foi reembolsado no pagamento, incluindo este reembolso.',
  '`true` when the whole payment has now been refunded.': '`true` quando o pagamento inteiro já foi reembolsado.',
  'When the refund was booked (ISO 8601).': 'Quando o reembolso foi registrado (ISO 8601).',
  'Payout object (payout.paid and payout.failed)': 'Objeto de saque (payout.paid e payout.failed)',
  'The payout id (`po_…`).': 'O id do saque (`po_…`).',
  'What left the balance, in minor units of `currency`. The fee is deducted from it.':
    'O que saiu do saldo, em unidades menores de `currency`. A taxa é descontada dele.',
  '`paid` for `payout.paid`, `failed` for `payout.failed`. (A withdrawal also passes through `pending` and `in_transit`, and the merchant can `canceled` it while it is pending: that sends no event.)':
    '`paid` em `payout.paid`, `failed` em `payout.failed`. (Um saque também passa por `pending` e `in_transit`, e o comerciante pode cancelá-lo (`canceled`) enquanto ele está pendente: isso não envia evento.)',
  'The destination wallet, masked: the network and the start and end of the address (never the full address).':
    'A carteira de destino, mascarada: a rede e o início e o fim do endereço (nunca o endereço completo).',
  'The USDT network: `tron`, `ethereum`, `bsc`, `polygon` or `solana`. `null` for a simulated test withdrawal.':
    'A rede USDT: `tron`, `ethereum`, `bsc`, `polygon` ou `solana`. `null` em um saque de teste simulado.',
  'The flat fee in US cents, deducted from the amount. Frozen when the withdrawal was requested.':
    'A taxa fixa em centavos de dólar, descontada do valor. Congelada quando o saque foi solicitado.',
  'What is sent, in USDT cents (0.01 USDT): the amount in US dollars minus the fee.':
    'O que é enviado, em centavos de USDT (0,01 USDT): o valor em dólares menos a taxa.',
  'US dollars per 1 euro, e.g. `"1.0850"`, for a EUR balance (converted before the fee). `null` for USD.':
    'Dólares americanos por 1 euro, por exemplo `"1.0850"`, para um saldo em EUR (convertido antes da taxa). `null` para USD.',
  'The blockchain transaction hash, once the withdrawal is `paid`.': 'O hash da transação na blockchain, quando o saque está `paid`.',
  'When the withdrawal was requested (ISO 8601).': 'Quando o saque foi solicitado (ISO 8601).',
  'Why a withdrawal failed (the whole amount, fee included, went back to the balance). `null` otherwise.':
    'Por que um saque falhou (o valor inteiro, com a taxa, voltou para o saldo). `null` nos demais casos.',
  'The dashboard shows the exact JSON of every event, with the answer of your server: **Delivery log > the eye**. Events sent from **Send test event** carry `"simulated": true` (the samples use ids that contain `sample`).':
    'O painel mostra o JSON exato de cada evento, com a resposta do seu servidor: **Log de entregas > o olho**. Os eventos enviados por **Enviar evento de teste** levam `"simulated": true` (os exemplos usam ids que contêm `sample`).',
  'Request headers': 'Cabeçalhos da requisição',
  'What every webhook request carries besides the JSON body.': 'O que toda requisição de webhook leva além do corpo JSON.',
  Value: 'Valor',
  'The event id (`evt_…`), the same as `id` in the body. Handy for logs and deduplication.':
    'O id do evento (`evt_…`), igual a `id` no corpo. Útil para logs e para eliminar duplicatas.',
  'The event type, e.g. `payment.succeeded`.': 'O tipo do evento, por exemplo `payment.succeeded`.',
  'Which attempt this is: `1` for the first, up to the attempts of the endpoint (8 unless you changed it). A resend starts again at `1`.':
    'Qual tentativa é esta: `1` para a primeira, até o número de tentativas do endpoint (8, a menos que você tenha mudado). Um reenvio recomeça em `1`.',
  '`t=<unix seconds>,v1=<hex>` (more `v1=` values while a secret is being rolled). See [Verify signatures](#webhooks-verify).':
    '`t=<unix seconds>,v1=<hex>` (mais valores `v1=` enquanto um segredo está sendo trocado). Veja [Verificar assinaturas](#webhooks-verify).',
  'A request, as your server receives it': 'Uma requisição, como o seu servidor a recebe',
  'Header names are case-insensitive': 'Os nomes de cabeçalho não diferenciam maiúsculas de minúsculas',
  'HTTP header names are case-insensitive: your framework may give you `cash.ew-signature` in lower case. Look it up case-insensitively.':
    'Os nomes de cabeçalho HTTP não diferenciam maiúsculas de minúsculas: o seu framework pode entregar `cash.ew-signature` em minúsculas. Busque-o sem diferenciar maiúsculas de minúsculas.',
  'Do not use the `User-Agent` or the source IP to decide whether a request is genuine: both can be forged. **The signature is the only proof.**':
    'Não use o `User-Agent` nem o IP de origem para decidir se uma requisição é genuína: os dois podem ser forjados. **A assinatura é a única prova.**',
  'Verify signatures (HMAC-SHA256)': 'Verificar assinaturas (HMAC-SHA256)',
  'Prove that a request came from Cash.ew and was not changed: the exact algorithm, test vectors and working code.':
    'Prove que uma requisição veio da Cash.ew e não foi alterada: o algoritmo exato, vetores de teste e código funcional.',
  'Always verify before you trust a request': 'Sempre verifique antes de confiar em uma requisição',
  'Anyone who knows your endpoint URL can send it a request. An unverified “payment succeeded” is not a payment. Verify the signature on **every** request, and reject it with `400` when it does not match.':
    'Qualquer pessoa que conheça a URL do seu endpoint pode enviar uma requisição a ele. Um “pagamento aprovado” não verificado não é um pagamento. Verifique a assinatura em **todas** as requisições e rejeite com `400` quando ela não conferir.',
  'The algorithm': 'O algoritmo',
  'Read the `Cash.ew-Signature` header. It looks like `t=1767225600,v1=<hex>`: a Unix timestamp in seconds, and one or more `v1` signatures separated by commas.':
    'Leia o cabeçalho `Cash.ew-Signature`. Ele tem este formato: `t=1767225600,v1=<hex>`: um timestamp Unix em segundos e uma ou mais assinaturas `v1` separadas por vírgulas.',
  'Take the **raw request body**: the exact bytes you received, before any JSON parsing.':
    'Pegue o **corpo bruto da requisição**: os bytes exatos que você recebeu, antes de qualquer interpretação do JSON.',
  'Build the **signed payload** as a string: the timestamp, a dot, then the raw body: `"<t>.<raw body>"`.':
    'Monte o **payload assinado** como uma string: o timestamp, um ponto e depois o corpo bruto: `"<t>.<raw body>"`.',
  'Compute `HMAC-SHA256` of the signed payload with your **signing secret** (the whole string including `cwhs_`, as UTF-8) and hex-encode it in lower case. That is the expected `v1`.':
    'Calcule o `HMAC-SHA256` do payload assinado com o seu **segredo de assinatura** (a string inteira, incluindo `cwhs_`, em UTF-8) e codifique em hexadecimal minúsculo. Esse é o `v1` esperado.',
  'Compare the expected value with **every** `v1` in the header using a **constant-time** comparison. One match is enough (there are several while you roll a secret).':
    'Compare o valor esperado com **cada** `v1` do cabeçalho usando uma comparação em **tempo constante**. Uma correspondência basta (há várias enquanto você troca um segredo).',
  'Reject the request when the timestamp is more than **300 seconds** away from your clock (replay protection), then **deduplicate on the event id**.':
    'Rejeite a requisição quando o timestamp estiver a mais de **300 segundos** do seu relógio (proteção contra repetição) e então **elimine duplicatas pelo id do evento**.',
  'In one line': 'Em uma linha',
  'Use the raw body': 'Use o corpo bruto',
  'The #1 reason verification fails: a body parser got there first':
    'O motivo número 1 de a verificação falhar: um interpretador de corpo chegou antes',
  'The signature covers the exact bytes we sent. If your framework parses the JSON and you serialise it again, spaces, key order and escaping change and the signature no longer matches. Read the raw bytes, verify, and only then parse.':
    'A assinatura cobre os bytes exatos que enviamos. Se o seu framework interpreta o JSON e você o serializa de novo, os espaços, a ordem das chaves e o escape mudam e a assinatura deixa de conferir. Leia os bytes brutos, verifique e só depois interprete.',
  'Getting the raw body': 'Como obter o corpo bruto',
  Framework: 'Framework',
  How: 'Como',
  Express: 'Express',
  '`express.raw({ type: "application/json" })` on the webhook route (before any `express.json()`); the body is a `Buffer`.':
    '`express.raw({ type: "application/json" })` na rota do webhook (antes de qualquer `express.json()`); o corpo é um `Buffer`.',
  'Flask / FastAPI': 'Flask / FastAPI',
  'Flask: `request.get_data()` before `request.get_json()`. FastAPI: `await request.body()`.':
    'Flask: `request.get_data()` antes de `request.get_json()`. FastAPI: `await request.body()`.',
  '`file_get_contents("php://input")`. Never use the already-decoded `$_POST`.':
    '`file_get_contents("php://input")`. Nunca use o `$_POST` já decodificado.',
  'Go `net/http`': 'Go `net/http`',
  '`io.ReadAll(r.Body)` (limit it with `http.MaxBytesReader`).': '`io.ReadAll(r.Body)` (limite-o com `http.MaxBytesReader`).',
  'Next.js / other': 'Next.js / outros',
  'Disable the body parser for that route and read the request as text or bytes.':
    'Desative o interpretador de corpo nessa rota e leia a requisição como texto ou bytes.',
  'Working code': 'Código funcional',
  'Verify a Cash.ew webhook': 'Verificar um webhook da Cash.ew',
  'Secret rotation': 'Troca de segredo',
  'When you **roll** a secret, the old one keeps signing for **24 hours** next to the new one, so you can deploy without dropping an event. During that time the header has two signatures, and a request is genuine when **either** matches:':
    'Quando você **troca** um segredo, o antigo continua assinando por **24 horas** ao lado do novo, para que você publique sem perder um único evento. Nesse período o cabeçalho tem duas assinaturas, e a requisição é genuína quando **qualquer uma** confere:',
  'Header while a secret is being rolled': 'Cabeçalho enquanto um segredo está sendo trocado',
  'Compare against every `v1`, as in the code above; deploy the new secret; after the window only the new one is sent.':
    'Compare com cada `v1`, como no código acima; publique o novo segredo; depois da janela, apenas o novo é enviado.',
  'Rolling needs your password. Rolling again inside the window replaces the older secret.':
    'Trocar o segredo exige a sua senha. Trocar de novo dentro da janela substitui o segredo mais antigo.',
  'Compute it by hand (debugging)': 'Calcule manualmente (depuração)',
  'openssl one-liner': 'one-liner com openssl',
  'Use `printf` (not `echo`: it adds a newline) and the body exactly as received. If your hand-computed value matches the header but your code does not, your code is signing something other than the raw bytes.':
    'Use `printf` (não `echo`: ele acrescenta uma quebra de linha) e o corpo exatamente como foi recebido. Se o valor que você calculou manualmente confere com o cabeçalho, mas o seu código não, o seu código está assinando algo diferente dos bytes brutos.',
  'Test vectors': 'Vetores de teste',
  'Run your verification against these known values. They are checked against Cash.ew’s real signer in its test suite, so they cannot drift from what we send.':
    'Execute a sua verificação com estes valores conhecidos. Eles são conferidos com o assinador real da Cash.ew na suíte de testes dela, então não podem se afastar do que enviamos.',
  'Signature test vectors (secret, timestamp, body, expected v1)':
    'Vetores de teste de assinatura (segredo, timestamp, corpo, v1 esperado)',
  Case: 'Caso',
  Secret: 'Segredo',
  Body: 'Corpo',
  'Expected v1': 'v1 esperado',
  'Test event': 'Evento de teste',
  'Minimal body': 'Corpo mínimo',
  'Non-ASCII body (UTF-8 bytes are signed)': 'Corpo não ASCII (os bytes UTF-8 são assinados)',
  'Rotation vector (two secrets)': 'Vetor de troca (dois segredos)',
  'Current secret': 'Segredo atual',
  'Previous secret': 'Segredo anterior',
  'With a fixed clock set to `t` (so the tolerance check passes) every vector must verify, and changing one character of the body must make it fail.':
    'Com um relógio fixo em `t` (para que a verificação da tolerância passe), todos os vetores devem ser verificados, e alterar um único caractere do corpo deve fazê-los falhar.',
  'Signature calculator': 'Calculadora de assinatura',
  'Delivery, retries & failures': 'Entregas, novas tentativas e falhas',
  'What counts as success, how often we retry, and what happens when your endpoint keeps failing.':
    'O que conta como sucesso, com que frequência tentamos de novo e o que acontece quando o seu endpoint continua falhando.',
  'What counts as success': 'O que conta como sucesso',
  'A **`2xx` status within 10 seconds**: delivered. We keep the first 2,000 characters of a **text** answer, with its status and content type, in your delivery log so you can see what your server said. Never put secrets or personal data in the body of your answers.':
    'Um **status `2xx` em até 10 segundos**: entregue. Guardamos os primeiros 2.000 caracteres de uma resposta em **texto**, com o status e o tipo de conteúdo, no seu log de entregas, para que você veja o que o seu servidor disse. Nunca coloque segredos nem dados pessoais no corpo das suas respostas.',
  'Anything else is a failure: `3xx` (**redirects are never followed**), `4xx`, `5xx`, a timeout, a connection or DNS error, a TLS or certificate error, or a blocked address.':
    'Qualquer outra coisa é uma falha: `3xx` (**redirecionamentos nunca são seguidos**), `4xx`, `5xx`, um timeout, um erro de conexão ou de DNS, um erro de TLS ou de certificado, ou um endereço bloqueado.',
  'Answer `2xx` for events you do not care about: a `4xx` only makes us retry for days.':
    'Responda `2xx` para os eventos que não interessam a você: um `4xx` só faz com que tentemos de novo por dias.',
  'Retry schedule': 'Cronograma de novas tentativas',
  Attempts: 'Tentativas',
  Attempt: 'Tentativa',
  'Immediately (when the event happens)': 'Imediatamente (quando o evento acontece)',
  '1 min after attempt 1 failed': '1 min depois que a tentativa 1 falhou',
  '5 min after attempt 2 failed': '5 min depois que a tentativa 2 falhou',
  '30 min after attempt 3 failed': '30 min depois que a tentativa 3 falhou',
  '2 h after attempt 4 failed': '2 h depois que a tentativa 4 falhou',
  '6 h after attempt 5 failed': '6 h depois que a tentativa 5 falhou',
  '12 h after attempt 6 failed': '12 h depois que a tentativa 6 falhou',
  '1 day after attempt 7 failed': '1 dia depois que a tentativa 7 falhou',
  'A delivery gets **8 attempts** over roughly two days. Each wait has up to ±10% random jitter so retries do not arrive in lockstep. The body (and the event id) never changes between attempts; the timestamp in the signature does.':
    'Uma entrega recebe **8 tentativas** ao longo de cerca de dois dias. Cada espera tem até ±10% de variação aleatória para que as novas tentativas não cheguem todas juntas. O corpo (e o id do evento) nunca muda entre as tentativas; o timestamp da assinatura, sim.',
  'Retry settings per endpoint': 'Configurações de tentativas por endpoint',
  'Each endpoint chooses how it is retried, in **Developers > Webhooks > Retry settings**, or when you add it (**Advanced: retries**). Two choices:':
    'Cada endpoint escolhe como é repetido, em **Desenvolvedores > Webhooks > Configurações de tentativas**, ou ao adicioná-lo (**Avançado: tentativas**). Duas escolhas:',
  'Retry settings': 'Configurações de tentativas',
  Setting: 'Configuração',
  Choices: 'Opções',
  Default: 'Padrão',
  '1 (never retry) to 8, the first attempt included': 'de 1 (nunca repetir) a 8, incluindo a primeira tentativa',
  'Wait between attempts': 'Espera entre as tentativas',
  'the progressive schedule above, or one fixed wait: 30 seconds, 1 min, 5 min, 15 min, 1 h':
    'o cronograma progressivo acima, ou uma única espera fixa: 30 segundos, 1 min, 5 min, 15 min, 1 h',
  progressive: 'progressivo',
  'A fixed wait is exactly that long (for example: fails, try again after **30 seconds**, up to 3 attempts in total) and is never shorter than 30 seconds. The progressive schedule keeps its small random jitter.':
    'Uma espera fixa dura exatamente isso (por exemplo: falhou, tenta de novo após **30 segundos**, até 3 tentativas no total) e nunca é menor que 30 segundos. O cronograma progressivo mantém a sua pequena variação aleatória.',
  'A change applies to events sent from then on. **Lowering** the attempts also applies to deliveries that are still waiting; raising them does not extend deliveries that already exist.':
    'Uma alteração vale para os eventos enviados daí em diante. **Diminuir** as tentativas também vale para as entregas que ainda estão aguardando; aumentá-las não estende entregas que já existem.',
  'Test events and samples are always a single attempt.': 'Eventos de teste e exemplos são sempre uma única tentativa.',
  'The API: `PATCH /api/developers/webhooks/:id` with `{ "retry": { "maxAttempts": 3, "delaySeconds": 30 } }` (`delaySeconds: null` = progressive).':
    'A API: `PATCH /api/developers/webhooks/:id` com `{ "retry": { "maxAttempts": 3, "delaySeconds": 30 } }` (`delaySeconds: null` = progressivo).',
  'When an endpoint keeps failing': 'Quando um endpoint continua falhando',
  'After **20 deliveries in a row** failed for good (all attempts used), the endpoint is **disabled automatically** and queued deliveries are given up. The dashboard shows why.':
    'Depois de **20 entregas seguidas** falharem de vez (todas as tentativas usadas), o endpoint é **desativado automaticamente** e as entregas na fila são abandonadas. O painel mostra o motivo.',
  'One successful delivery resets the counter.': 'Uma entrega bem-sucedida zera o contador.',
  'Fix your endpoint, press **Send test event**, then **Re-enable**. Events that happened while it was disabled are not replayed automatically: resend them from the **Delivery log**.':
    'Corrija o seu endpoint, clique em **Enviar evento de teste** e depois em **Reativar**. Os eventos que aconteceram enquanto ele estava desativado não são reenviados automaticamente: reenvie-os pelo **Log de entregas**.',
  'You can also disable an endpoint yourself at any time.': 'Você também pode desativar um endpoint por conta própria a qualquer momento.',
  Resend: 'Reenviar',
  'In the **Delivery log**, **Resend** sends the same event again (same id, same body, a fresh signature) to that endpoint and gives it the full retry policy. Delivery log entries are kept for 30 days.':
    'No **Log de entregas**, **Reenviar** envia o mesmo evento de novo (mesmo id, mesmo corpo, uma assinatura nova) a esse endpoint e dá a ele toda a política de tentativas. As entradas do log de entregas são guardadas por 30 dias.',
  'Ordering and duplicates': 'Ordem e duplicatas',
  'Events are **not ordered**. A retry of `payment.failed` can arrive after the `payment.succeeded` of a second attempt. Use the object’s current state, not arrival order.':
    'Os eventos **não têm ordem garantida**. Uma nova tentativa de `payment.failed` pode chegar depois do `payment.succeeded` de uma segunda tentativa. Use o estado atual do objeto, não a ordem de chegada.',
  'Events can be delivered **more than once**. Process each event id once.':
    'Os eventos podem ser entregues **mais de uma vez**. Processe cada id de evento uma única vez.',
  'Handle events safely': 'Trate os eventos com segurança',
  'Answer fast, process each event once, and confirm money-related facts with the API.':
    'Responda rápido, processe cada evento uma vez e confirme na API os fatos que envolvem dinheiro.',
  'Answer fast, work later': 'Responda rápido, trabalhe depois',
  'Verify the signature, save the event (or put it on a queue) and answer `2xx` **immediately**. Do the real work (e-mail, shipping, accounting) afterwards. A slow handler runs into the 10-second timeout and gets the event again.':
    'Verifique a assinatura, salve o evento (ou coloque-o em uma fila) e responda `2xx` **imediatamente**. Faça o trabalho de verdade (e-mail, envio, contabilidade) depois. Um tratador lento esbarra no timeout de 10 segundos e recebe o evento de novo.',
  'Process each event once': 'Processe cada evento uma única vez',
  'Delivery is at-least-once, so the same event can arrive twice. Store the event `id` (a unique column works well) and ignore ids you have already handled. Make your handler **idempotent**: shipping the same order twice must be impossible.':
    'A entrega é pelo menos uma vez, então o mesmo evento pode chegar duas vezes. Guarde o `id` do evento (uma coluna única funciona bem) e ignore os ids que você já tratou. Torne o seu tratador **idempotente**: enviar o mesmo pedido duas vezes deve ser impossível.',
  'Deduplicate with a unique constraint (SQL)': 'Elimine duplicatas com uma restrição de unicidade (SQL)',
  'Re-fetch before you ship': 'Busque de novo antes de enviar',
  'An event tells you **something changed**; the API tells you **what is true now**. Before you fulfil an order or move money, read the payment from the API with your secret key and check `status` and `amount`. This also fixes out-of-order delivery.':
    'Um evento diz que **algo mudou**; a API diz **o que é verdade agora**. Antes de concluir um pedido ou movimentar dinheiro, leia o pagamento na API com a sua chave secreta e confira `status` e `amount`. Isso também resolve a entrega fora de ordem.',
  'Fetch the payment named in the event': 'Busque o pagamento citado no evento',
  'Fulfil only when `status` is `succeeded` **and** `amount` / `currency` match your order.':
    'Conclua somente quando `status` for `succeeded` **e** `amount` / `currency` corresponderem ao seu pedido.',
  'Look your order up with your own data: put your order id in `metadata` when you create the session and read `data.object.metadata.order_id`.':
    'Encontre o seu pedido com os seus próprios dados: coloque o id do pedido em `metadata` ao criar a sessão e leia `data.object.metadata.order_id`.',
  'Clocks and timestamps': 'Relógios e timestamps',
  'The 300-second tolerance is measured against **your** server clock. Keep your servers on NTP. If you reject valid requests as stale, check the clock before you widen the window.':
    'A tolerância de 300 segundos é medida em relação ao relógio do **seu** servidor. Mantenha seus servidores sincronizados por NTP. Se você rejeita requisições válidas como vencidas, confira o relógio antes de ampliar a janela.',
  'Doing slow work before answering: the request times out and is retried while you are still processing.':
    'Fazer um trabalho lento antes de responder: a requisição expira e é repetida enquanto você ainda está processando.',
  'Marking an order paid from the event alone, without checking the amount.':
    'Marcar um pedido como pago só pelo evento, sem conferir o valor.',
  'Assuming events arrive in order.': 'Presumir que os eventos chegam em ordem.',
  'Answering `500` for an event you simply do not handle.': 'Responder `500` para um evento que você simplesmente não trata.',
  'Test your endpoint': 'Teste o seu endpoint',
  'Send test events, replay real ones and develop against your own machine.':
    'Envie eventos de teste, reenvie eventos reais e desenvolva na sua própria máquina.',
  'Send test event': 'Enviar evento de teste',
  'On any endpoint press **Send test event** and choose what to send. Cash.ew signs it like a real event, sends it right now, makes **one** attempt (no retries) and opens the delivery so you see your server’s answer. It works even while the endpoint is disabled, so you can check a fix before re-enabling it. Test events never count towards automatic disabling.':
    'Em qualquer endpoint, clique em **Enviar evento de teste** e escolha o que enviar. A Cash.ew o assina como um evento real, envia na hora, faz **uma** tentativa (sem novas tentativas) e abre a entrega para você ver a resposta do seu servidor. Funciona mesmo com o endpoint desativado, para que você confira uma correção antes de reativá-lo. Eventos de teste nunca contam para a desativação automática.',
  'What you can send': 'O que você pode enviar',
  Choice: 'Opção',
  'What it is': 'O que é',
  Where: 'Onde',
  'Connection test': 'Teste de conexão',
  'A short `webhook.test` message: can we reach your server, and does your signature check accept our request?':
    'Uma mensagem `webhook.test` curta: conseguimos alcançar o seu servidor, e a sua verificação de assinatura aceita a nossa requisição?',
  'Test and live endpoints': 'Endpoints de teste e de produção',
  'A **sample** of that real event, with the same fields as the real one, so you can check that your code reads it and answers it.':
    'Um **exemplo** desse evento real, com os mesmos campos do evento real, para você conferir se o seu código o lê e o responde.',
  'Test endpoints only': 'Somente endpoints de teste',
  'Samples are marked, and live endpoints never get them': 'Os exemplos são marcados, e endpoints de produção nunca os recebem',
  'A sample carries `"simulated": true`, its ids contain `sample`, and nothing was charged or paid out. Ignore samples in your books, and never ship an order on one. Live endpoints only accept the connection test, so a live system is never handed a “payment” that looks real.':
    'Um exemplo leva `"simulated": true`, os ids dele contêm `sample`, e nada foi cobrado nem sacado. Ignore os exemplos na sua contabilidade e nunca despache um pedido a partir de um. Endpoints de produção só aceitam o teste de conexão, então um sistema em produção nunca recebe um “pagamento” que parece real.',
  'Trigger real test-mode events': 'Dispare eventos reais do modo de teste',
  'Create a payment session with a **test key**, open `checkoutUrl` and pay with a [test card](#test-mode) (or the simulated checkout): you receive `payment.succeeded` or `payment.failed` on your test endpoint.':
    'Crie uma sessão de pagamento com uma **chave de teste**, abra o `checkoutUrl` e pague com um [cartão de teste](#test-mode) (ou o checkout simulado): você recebe `payment.succeeded` ou `payment.failed` no seu endpoint de teste.',
  'Refund it (`POST /v1/payment-sessions/:id/refunds`) to receive `payment.refunded`.':
    'Reembolse-o (`POST /v1/payment-sessions/:id/refunds`) para receber `payment.refunded`.',
  'Make a test withdrawal in **Balances** to receive `payout.paid` after it settles (a simulated hash, no funds move).':
    'Faça um saque de teste em **Saldos** para receber `payout.paid` depois que ele for liquidado (um hash simulado, nenhum fundo se move).',
  'Replay an event': 'Reenvie um evento',
  'Open the **Delivery log**, press the **eye** to see the exact JSON, and **Resend** to deliver the same event again. Use it to test your idempotency (the second delivery must change nothing) and to catch up after an outage.':
    'Abra o **Log de entregas**, clique no **olho** para ver o JSON exato e em **Reenviar** para entregar o mesmo evento de novo. Use isso para testar a sua idempotência (a segunda entrega não deve mudar nada) e para se atualizar depois de uma queda.',
  'Read the delivery log': 'Leia o log de entregas',
  '**Developers > Webhooks > Delivery log** lists every delivery of an endpoint (kept 30 days). Filter by **status** (delivered, failed, retrying or waiting) and by **event type**. The **eye** on a row opens the delivery:':
    '**Desenvolvedores > Webhooks > Log de entregas** lista todas as entregas de um endpoint (guardadas por 30 dias). Filtre por **status** (entregue, falhou, tentando de novo ou aguardando) e por **tipo de evento**. O **olho** em uma linha abre a entrega:',
  '**Request**: the method and URL, the headers we sent (the signature only as a shape, never its value) and the exact JSON body.':
    '**Requisição**: o método e a URL, os cabeçalhos que enviamos (a assinatura apenas no formato, nunca o valor) e o corpo JSON exato.',
  '**Attempts**, oldest first: when, how long it took, the HTTP status or the reason there was none (timeout, DNS, TLS, refused connection…), and **the answer from your server**.':
    '**Tentativas**, da mais antiga para a mais recente: quando, quanto tempo levou, o status HTTP ou o motivo de não haver (timeout, DNS, TLS, conexão recusada…) e **a resposta do seu servidor**.',
  'The answer is shown as **plain text**: its content type, the `Location` of a redirect, and the first 2,000 characters of a text body (marked *truncated* when there was more). A non-text answer shows only its type.':
    'A resposta é exibida como **texto puro**: o tipo de conteúdo, o `Location` de um redirecionamento e os primeiros 2.000 caracteres de um corpo de texto (marcado como *truncada* quando havia mais). Uma resposta que não é texto mostra apenas o tipo.',
  'Develop locally': 'Desenvolva localmente',
  'Expose your local server with a tunnel (see [Set up an endpoint](#webhooks-setup)) and register the tunnel URL as a **test** endpoint.':
    'Exponha o seu servidor local com um túnel (veja [Configure um endpoint](#webhooks-setup)) e registre a URL do túnel como um endpoint de **teste**.',
  'Print the raw body and the `Cash.ew-Signature` header while you build; compare with the [test vectors](#webhooks-verify/vectors).':
    'Imprima o corpo bruto e o cabeçalho `Cash.ew-Signature` enquanto desenvolve; compare com os [vetores de teste](#webhooks-verify/vectors).',
  'The **Example project** tab has a runnable server with a complete webhook receiver (`POST /webhooks/cashew`).':
    'A aba **Projeto de exemplo** tem um servidor executável com um receptor de webhook completo (`POST /webhooks/cashew`).',
  'Simulate a delivery yourself': 'Simule você mesmo uma entrega',
  'Send a correctly signed request to your own server': 'Envie uma requisição corretamente assinada para o seu próprio servidor',
  'Use `--data-binary` (not `-d`/`--data`, which can alter the body) so the bytes you sign are the bytes you send.':
    'Use `--data-binary` (e não `-d`/`--data`, que podem alterar o corpo) para que os bytes que você assina sejam os bytes que você envia.',
  Troubleshooting: 'Solução de problemas',
  'The most common reasons a signature does not verify, and why deliveries fail.':
    'Os motivos mais comuns para uma assinatura não ser verificada e por que as entregas falham.',
  'Signature does not match': 'A assinatura não confere',
  'Signature problems': 'Problemas de assinatura',
  Symptom: 'Sintoma',
  'Likely cause': 'Causa provável',
  Fix: 'Correção',
  'Always mismatches': 'Nunca confere',
  'The body was parsed and re-serialised before verifying.': 'O corpo foi interpretado e serializado de novo antes da verificação.',
  'Verify against the **raw bytes**. See [Use the raw body](#webhooks-verify/raw-body).':
    'Verifique com os **bytes brutos**. Veja [Use o corpo bruto](#webhooks-verify/raw-body).',
  'Mismatches only for some events': 'Só não confere em alguns eventos',
  'Non-ASCII characters (accents, symbols) altered by a charset conversion.':
    'Caracteres não ASCII (acentos, símbolos) alterados por uma conversão de charset.',
  'Keep the body as bytes; use UTF-8 for the signed payload.': 'Mantenha o corpo como bytes; use UTF-8 no payload assinado.',
  'Always mismatches, body untouched': 'Nunca confere, com o corpo intacto',
  'Wrong secret: the test and the live endpoint have different secrets, or an old one.':
    'Segredo errado: o endpoint de teste e o de produção têm segredos diferentes, ou um segredo antigo.',
  'Copy the secret of **this** endpoint. Use the whole string including `cwhs_`.':
    'Copie o segredo **deste** endpoint. Use a string inteira, incluindo `cwhs_`.',
  'Mismatches after rolling a secret': 'Deixa de conferir depois de trocar um segredo',
  'Only one `v1` was compared, or the new secret is not deployed yet.':
    'Apenas um `v1` foi comparado, ou o novo segredo ainda não foi publicado.',
  'Compare against every `v1` and deploy the new secret within 24 hours.':
    'Compare com cada `v1` e publique o novo segredo dentro de 24 horas.',
  'Valid requests rejected as stale': 'Requisições válidas rejeitadas como vencidas',
  'Your server clock is off by more than five minutes.': 'O relógio do seu servidor está errado por mais de cinco minutos.',
  'Fix NTP. Do not remove the timestamp check.': 'Corrija o NTP. Não remova a verificação do timestamp.',
  'Works locally, fails behind a proxy': 'Funciona localmente, falha atrás de um proxy',
  'A reverse proxy or middleware decompresses, re-encodes or trims the body.':
    'Um proxy reverso ou middleware descomprime, recodifica ou corta o corpo.',
  'Pass the body through untouched on this route.': 'Passe o corpo sem alterações nesta rota.',
  'Compare is always false': 'A comparação é sempre falsa',
  'Comparing hex text to raw bytes, or upper vs lower case.': 'Comparar texto hexadecimal com bytes brutos, ou maiúsculas com minúsculas.',
  'Decode both to bytes (or compare lower-case hex) and use a constant-time compare.':
    'Decodifique os dois para bytes (ou compare hexadecimal em minúsculas) e use uma comparação em tempo constante.',
  'Deliveries fail': 'As entregas falham',
  'Delivery problems (see the Delivery log)': 'Problemas de entrega (veja o Log de entregas)',
  'You see': 'O que você vê',
  'Your server or a firewall refused the request.': 'O seu servidor ou um firewall recusou a requisição.',
  'Do not require a login on this route: authentication is the signature. Allow the request through your WAF.':
    'Não exija login nesta rota: a autenticação é a assinatura. Libere a requisição no seu WAF.',
  '`HTTP 3xx` (redirect not followed)': '`HTTP 3xx` (redirecionamento não seguido)',
  'Your URL redirects. We never follow redirects.': 'A sua URL redireciona. Nunca seguimos redirecionamentos.',
  'Register the final URL (check `http` vs `https`, trailing slash, `www`).':
    'Registre a URL final (confira `http` ou `https`, a barra final, `www`).',
  'The path does not exist on your server.': 'O caminho não existe no seu servidor.',
  'Check the route and the URL you registered.': 'Confira a rota e a URL que você registrou.',
  'Your handler crashed or was overloaded.': 'O seu tratador travou ou ficou sobrecarregado.',
  'Fix and wait for the retry, or **Resend**.': 'Corrija e aguarde a nova tentativa, ou clique em **Reenviar**.',
  'Timed out': 'Tempo esgotado',
  'No answer within 10 seconds.': 'Nenhuma resposta em 10 segundos.',
  'Answer first, work afterwards.': 'Responda primeiro, trabalhe depois.',
  'Could not connect': 'Não foi possível conectar',
  'Nothing listens there, or a firewall blocks it.': 'Nada escuta ali, ou um firewall bloqueia.',
  'Check the host, port (443 or 8443) and firewall.': 'Confira o host, a porta (443 ou 8443) e o firewall.',
  'TLS / certificate error': 'Erro de TLS / certificado',
  'Expired, self-signed or wrong-name certificate; missing intermediate.':
    'Certificado expirado, autoassinado ou com nome errado; intermediário ausente.',
  'Install a valid public certificate with the full chain.': 'Instale um certificado público válido com a cadeia completa.',
  'Address not allowed': 'Endereço não permitido',
  'The URL points at a private or local address.': 'A URL aponta para um endereço privado ou local.',
  'Use a public address (a tunnel for local development).': 'Use um endereço público (um túnel para desenvolvimento local).',
  'Endpoint disabled': 'Endpoint desativado',
  'After 20 failed deliveries in a row.': 'Após 20 entregas seguidas que falharam.',
  'Fix it, send a test event, re-enable.': 'Corrija, envie um evento de teste e reative.',
  'The delivery log shows the HTTP status, how long your server took and which attempt it was. The **eye** shows exactly what was sent and what your server answered, attempt by attempt.':
    'O log de entregas mostra o status HTTP, quanto tempo o seu servidor levou e qual era a tentativa. O **olho** mostra exatamente o que foi enviado e o que o seu servidor respondeu, tentativa por tentativa.',
  'We keep the first 2,000 characters of a text answer (and its content type) for 30 days, to help you debug. They are shown to you as plain text only.':
    'Guardamos os primeiros 2.000 caracteres de uma resposta em texto (e o tipo de conteúdo dela) por 30 dias, para ajudar a depurar. Eles são exibidos a você somente como texto puro.',
  'Security best practices': 'Boas práticas de segurança',
  'Keep your secret safe, verify everything, and limit what a forged request can do.':
    'Proteja o seu segredo, verifique tudo e limite o que uma requisição forjada pode fazer.',
  'Protect the signing secret': 'Proteja o segredo de assinatura',
  'Keep it in your secret manager or an environment variable. Never in source control, client-side code, logs or chat.':
    'Guarde-o no seu gerenciador de segredos ou em uma variável de ambiente. Nunca em controle de versão, código do lado do cliente, logs ou chats.',
  'One secret per endpoint: a leak affects one endpoint, and you can roll it from the dashboard without touching the others.':
    'Um segredo por endpoint: um vazamento afeta um único endpoint, e você pode trocá-lo pelo painel sem mexer nos outros.',
  'Roll it when someone who knew it leaves, and if you suspect a leak: the old one keeps working for 24 hours while you deploy the new one.':
    'Troque-o quando alguém que o conhecia sair da equipe e se suspeitar de um vazamento: o antigo continua funcionando por 24 horas enquanto você publica o novo.',
  'We store only an encrypted copy and show the secret once; support cannot read it back to you.':
    'Guardamos apenas uma cópia criptografada e mostramos o segredo uma única vez; o suporte não consegue lê-lo de volta para você.',
  'Verify, and verify properly': 'Verifique, e verifique direito',
  'Verify every request on the **raw body**, compare in **constant time** and enforce the five-minute tolerance.':
    'Verifique cada requisição no **corpo bruto**, compare em **tempo constante** e aplique a tolerância de cinco minutos.',
  'Reject with `400` and do **nothing** when verification fails: no processing, no “maybe it is fine”.':
    'Rejeite com `400` e **não faça nada** quando a verificação falhar: nenhum processamento, nenhum “talvez esteja tudo bem”.',
  'Deduplicate on the event id; a captured request replayed within five minutes is the same event.':
    'Elimine duplicatas pelo id do evento; uma requisição capturada e repetida dentro de cinco minutos é o mesmo evento.',
  'Do not rely on source IPs: Cash.ew’s egress addresses can change, and IPs are not proof of identity.':
    'Não confie em IPs de origem: os endereços de saída da Cash.ew podem mudar, e IPs não provam identidade.',
  'Transport and hosting': 'Transporte e hospedagem',
  'HTTPS only, with a valid certificate. We refuse plain `http://` for real endpoints.':
    'Somente HTTPS, com certificado válido. Recusamos `http://` simples em endpoints reais.',
  'Keep the webhook route small: limit the body size (events are about 1 KB; 128 KB is generous), no heavy work, no redirects.':
    'Mantenha a rota do webhook pequena: limite o tamanho do corpo (os eventos têm cerca de 1 KB; 128 KB é folgado), sem trabalho pesado e sem redirecionamentos.',
  'Treat every field as untrusted input (descriptions and metadata come from your own sessions, but still escape them before showing them anywhere).':
    'Trate cada campo como entrada não confiável (descrições e metadados vêm das suas próprias sessões, mas ainda assim escape-os antes de exibi-los em qualquer lugar).',
  'Answer errors with a bare status: do not echo stack traces or the secret.':
    'Responda erros apenas com o status: não devolva stack traces nem o segredo.',
  'Money decisions': 'Decisões com dinheiro',
  'Confirm money-related facts with the API (`GET /v1/payment-sessions/:id`) before shipping goods; compare amount and currency with your order.':
    'Confirme na API (`GET /v1/payment-sessions/:id`) os fatos que envolvem dinheiro antes de despachar mercadorias; compare valor e moeda com o seu pedido.',
  'Log event ids and outcomes, never the secret or full payloads containing customer data you do not need.':
    'Registre ids de eventos e resultados, nunca o segredo nem payloads completos com dados de clientes de que você não precisa.',
  Testing: 'Testes',
  'Test mode & test cards': 'Modo de teste e cartões de teste',
  'Build and test the whole flow with test keys. No real money ever moves in test mode.':
    'Construa e teste todo o fluxo com chaves de teste. Nenhum dinheiro real se move no modo de teste.',
  'Test mode — no real money moves': 'Modo de teste — nenhum dinheiro real se move',
  'Use `sk_test_…` keys and the cards below. Real cards are not accepted with test keys.':
    'Use chaves `sk_test_…` e os cartões abaixo. Cartões reais não são aceitos com chaves de teste.',
  'Test keys & the simulated checkout': 'Chaves de teste e o checkout simulado',
  '**Test keys**: create one under Developers > API keys while the header is on **Test**. Sessions created with it are test sessions and show up in the dashboard under **Test**.':
    '**Chaves de teste**: crie uma em Desenvolvedores > Chaves de API com o cabeçalho em **Teste**. As sessões criadas com ela são sessões de teste e aparecem no painel em **Teste**.',
  'Test mode uses a separate ledger: balances, payments and refunds created with test keys are simulated and never mix with live money.':
    'O modo de teste usa um livro-razão separado: saldos, pagamentos e reembolsos criados com chaves de teste são simulados e nunca se misturam com dinheiro de produção.',
  'Test payments never reach a card network and test withdrawals never move real funds.':
    'Pagamentos de teste nunca chegam a uma bandeira de cartão, e saques de teste nunca movem fundos reais.',
  '**Simulated checkout**: in test mode the checkout can run as a **Simulated checkout** when card processing is not configured in this environment. It is clearly labelled, has no card field, you pick an outcome (success, requires authentication, declined funds, declined) and Cash.ew records it. Live mode never falls back to the simulator.':
    '**Checkout simulado**: no modo de teste, o checkout pode rodar como um **Checkout simulado** quando o processamento de cartões não está configurado neste ambiente. Ele é claramente identificado, não tem campo de cartão, você escolhe um resultado (sucesso, exige autenticação, saldo insuficiente, recusado) e a Cash.ew o registra. O modo de produção nunca recorre ao simulador.',
  'Test cards': 'Cartões de teste',
  'MB WAY (Portugal, EUR) runs in a built-in **simulator** with test keys: no real phone is asked and no money moves. The phone number you send decides the outcome (approved, declined, expired, unavailable, rejected). See the full table of test numbers in [MB WAY (Portugal)](#mbway).':
    'O MB WAY (Portugal, EUR) roda em um **simulador** embutido com chaves de teste: nenhum telefone real é consultado e nenhum dinheiro se move. O número de telefone que você envia define o resultado (aprovado, recusado, expirado, indisponível, rejeitado). Veja a tabela completa de números de teste em [MB WAY (Portugal)](#mbway).',
  'Using a real card number in test mode: it is declined. Use the test cards above.':
    'Usar o número de um cartão real no modo de teste: ele é recusado. Use os cartões de teste acima.',
  'Using `4242…` in live mode: it is declined.': 'Usar `4242…` no modo de produção: é recusado.',
  'Smoke test': 'Teste de fumaça',
  'One shell script that runs the whole flow end to end: create, print the checkout link, poll, refund.':
    'Um script de shell que roda o fluxo inteiro de ponta a ponta: cria, imprime o link do checkout, consulta e reembolsa.',
  'Needs only `curl` and `jq`. Export `CASHEW_BASE_URL` and `CASHEW_SECRET_KEY` (a **test** key) in your shell, save the script as `smoke.sh`, then run `bash smoke.sh`.':
    'Precisa apenas de `curl` e `jq`. Exporte `CASHEW_BASE_URL` e `CASHEW_SECRET_KEY` (uma chave de **teste**) no seu shell, salve o script como `smoke.sh` e execute `bash smoke.sh`.',
  'Also try MB WAY': 'Experimente também o MB WAY',
  'Create an EUR payment with `"paymentMethod": "mbway"` and the test phone `910000001`, then read it twice: it goes from `awaiting_approval` to `succeeded`. See [Test MB WAY](#mbway).':
    'Crie um pagamento em EUR com `"paymentMethod": "mbway"` e o telefone de teste `910000001` e leia-o duas vezes: ele passa de `awaiting_approval` para `succeeded`. Veja [Testar o MB WAY](#mbway).',
  'Running it with a live key: it would create a real payment session. Use a test key.':
    'Executá-lo com uma chave de produção: ele criaria uma sessão de pagamento real. Use uma chave de teste.',
  'Forgetting to pay: the script waits up to 3 minutes for you to open the link and pay.':
    'Esquecer de pagar: o script espera até 3 minutos para você abrir o link e pagar.',
  'Results & reliability': 'Resultados e confiabilidade',
  'Getting the result: webhooks or polling': 'Como obter o resultado: webhooks ou consulta periódica',
  'How you learn that a customer paid: let Cash.ew call your server, or ask the API.':
    'Como você descobre que um cliente pagou: deixe a Cash.ew chamar o seu servidor ou pergunte à API.',
  'Webhooks are the recommended way': 'Os webhooks são a forma recomendada',
  'Cash.ew calls your server with a **signed** request when a payment succeeds, fails or is refunded. Verify the signature, then confirm the payment with the API. See the **Webhooks** group: start with [Webhooks overview](#webhooks-overview) and [Verify signatures](#webhooks-verify).':
    'A Cash.ew chama o seu servidor com uma requisição **assinada** quando um pagamento é aprovado, falha ou é reembolsado. Verifique a assinatura e depois confirme o pagamento na API. Veja o grupo **Webhooks**: comece pela [Visão geral dos webhooks](#webhooks-overview) e por [Verificar assinaturas](#webhooks-verify).',
  'Cash.ew confirms every result with the card network itself and records it on the session. You do not call or configure anything for that: the only thing that changes a payment’s `status` is Cash.ew’s own confirmation.':
    'A Cash.ew confirma cada resultado com a própria bandeira do cartão e o registra na sessão. Você não precisa chamar nem configurar nada para isso: a única coisa que muda o `status` de um pagamento é a confirmação da própria Cash.ew.',
  '**With webhooks:** register an endpoint under Developers > Webhooks. You receive `payment.succeeded` / `payment.failed` as they happen, and still confirm the payment with `GET /v1/payment-sessions/:id` before you ship.':
    '**Com webhooks:** registre um endpoint em Desenvolvedores > Webhooks. Você recebe `payment.succeeded` / `payment.failed` assim que acontecem e ainda confirma o pagamento com `GET /v1/payment-sessions/:id` antes de despachar.',
  '**With polling** (no public endpoint needed, or as a safety net): poll `GET /v1/payment-sessions/:id` until `status` is no longer `open`, or fetch it when the customer comes back to your `returnUrl`.':
    '**Com consulta periódica** (sem precisar de um endpoint público, ou como rede de segurança): consulte `GET /v1/payment-sessions/:id` até que `status` deixe de ser `open`, ou busque-o quando o cliente voltar ao seu `returnUrl`.',
  'The hosted checkout’s return page polls Cash.ew every 2 seconds for up to a minute and never trusts anything in the URL the customer arrives with.':
    'A página de retorno do checkout hospedado consulta a Cash.ew a cada 2 segundos por até um minuto e nunca confia em nada da URL com a qual o cliente chega.',
  'Poll for the result': 'Consulte o resultado',
  'Fulfilling the order when the customer lands on your return page: always check `status` with the API first.':
    'Concluir o pedido quando o cliente chega à sua página de retorno: confira sempre o `status` na API primeiro.',
  'Polling forever: stop after a bounded time and treat the payment as undecided; the session expires after 24 hours.':
    'Consultar para sempre: pare depois de um tempo limitado e trate o pagamento como indefinido; a sessão expira após 24 horas.',
  Errors: 'Erros',
  'Every error uses the same envelope. Use the HTTP status for flow control and the code for logic.':
    'Todo erro usa o mesmo envelope. Use o status HTTP para o controle de fluxo e o código para a lógica.',
  'The error envelope': 'O envelope de erro',
  'Error envelope': 'Envelope de erro',
  '`fields` appears on validation errors and maps field names to messages. `requestId` identifies the request: include it when you contact support. Messages are safe to show to users.':
    '`fields` aparece nos erros de validação e relaciona nomes de campos a mensagens. `requestId` identifica a requisição: informe-o ao falar com o suporte. As mensagens são seguras para mostrar aos usuários.',
  'All error codes': 'Todos os códigos de erro',
  'Error codes': 'Códigos de erro',
  'The body, query or header is invalid. `fields` says which field and why: amount below the minimum, unsupported currency, unknown property, bad Idempotency-Key.':
    'O corpo, a consulta ou o cabeçalho é inválido. `fields` diz qual campo e por quê: valor abaixo do mínimo, moeda não suportada, propriedade desconhecida, Idempotency-Key inválida.',
  'MB WAY: the phone is not a Portuguese mobile number (9 digits starting 91, 92, 93 or 96).':
    'MB WAY: o telefone não é um celular português (9 dígitos começando com 91, 92, 93 ou 96).',
  'MB WAY: the NIF is not a valid 9-digit Portuguese tax number.':
    'MB WAY: o NIF não é um número de contribuinte português válido de 9 dígitos.',
  'MB WAY exists only in EUR: you asked for it with another currency.': 'O MB WAY existe somente em EUR: você o pediu com outra moeda.',
  'The Authorization header is missing or malformed, or the key is unknown or revoked. Keys sent in the URL are always refused.':
    'O cabeçalho Authorization está ausente ou malformado, ou a chave é desconhecida ou foi revogada. Chaves enviadas na URL são sempre recusadas.',
  'You used a live key but your account has not passed identity verification (KYC) yet.':
    'Você usou uma chave de produção, mas a sua conta ainda não passou pela verificação de identidade (KYC).',
  'Your account was blocked by Cash.ew, so every call is refused (test and live keys) until it is unblocked. Do not retry: contact support@cajusub.com.br.':
    'Sua conta foi bloqueada pela Cash.ew, então toda chamada é recusada (chaves de teste e de produção) até que ela seja desbloqueada. Não tente de novo: fale com support@cajusub.com.br.',
  'No such payment session in the mode of your key (test and live data never mix), or the id is malformed.':
    'Não existe essa sessão de pagamento no modo da sua chave (dados de teste e de produção nunca se misturam), ou o id está malformado.',
  'The Idempotency-Key was already used with a different request, or a request with this key is still being processed.':
    'A Idempotency-Key já foi usada com uma requisição diferente, ou uma requisição com esta chave ainda está sendo processada.',
  'Too many requests. Wait for the number of seconds in the Retry-After header, then retry.':
    'Requisições demais. Aguarde o número de segundos do cabeçalho Retry-After e tente de novo.',
  'Something went wrong on our side. Safe to retry (use an Idempotency-Key when creating sessions).':
    'Algo deu errado do nosso lado. É seguro tentar de novo (use uma Idempotency-Key ao criar sessões).',
  'The card processing service failed or is unreachable. Nothing was created; safe to retry.':
    'O serviço de processamento de cartões falhou ou está inacessível. Nada foi criado; é seguro tentar de novo.',
  'Card payments are not enabled for this mode yet.': 'Os pagamentos com cartão ainda não estão ativados para este modo.',
  'MB WAY could not be reached. Nothing was created; safe to retry (with the same Idempotency-Key).':
    'Não foi possível contatar o MB WAY. Nada foi criado; é seguro tentar de novo (com o mesmo Idempotency-Key).',
  'A wrong or missing key (the placeholder is not a valid key)': 'Uma chave errada ou ausente (o texto de exemplo não é uma chave válida)',
  'Amount too small and an unsupported currency': 'Valor muito baixo e uma moeda não suportada',
  'A session id that does not exist in this mode': 'Um id de sessão que não existe neste modo',
  'See [Idempotency & retries](#idempotency): the same `Idempotency-Key` with a different body.':
    'Veja [Idempotência e novas tentativas](#idempotency): o mesmo `Idempotency-Key` com um corpo diferente.',
  'Wait for the number of seconds in the `Retry-After` header, then retry. Do not retry in a tight loop.':
    'Aguarde o número de segundos do cabeçalho `Retry-After` e tente de novo. Não repita em um laço apertado.',
  'Retry on 429, honouring Retry-After': 'Nova tentativa em caso de 429, respeitando o Retry-After',
  'Switching on the message text: messages can change, switch on `error.code`.':
    'Decidir pelo texto da mensagem: as mensagens podem mudar, decida por `error.code`.',
  'Retrying a 400 or 404: fix the request instead. Only 429, 500, 502 and 503 are worth retrying.':
    'Repetir um 400 ou um 404: corrija a requisição. Só vale a pena repetir 429, 500, 502 e 503.',
  'Rate limits': 'Limites de requisições',
  'Requests are limited per API key to keep the API fast for everyone.':
    'As requisições são limitadas por chave de API para manter a API rápida para todos.',
  '**100 requests per minute** per key across `/v1`, and **30 per minute** per key for creating payment sessions.':
    '**100 requisições por minuto** por chave em toda a `/v1` e **30 por minuto** por chave para criar sessões de pagamento.',
  'Requests with an invalid key are limited per IP address (30 per minute), so a leaked or mistyped key cannot be hammered.':
    'Requisições com uma chave inválida são limitadas por endereço IP (30 por minuto), para que uma chave vazada ou digitada errado não possa ser testada à força.',
  'When you exceed a limit the API answers **429** with code `rate_limited` and a `Retry-After` header (seconds). Back off for that long; do not retry in a tight loop.':
    'Quando você excede um limite, a API responde **429** com o código `rate_limited` e um cabeçalho `Retry-After` (em segundos). Espere esse tempo; não repita em um laço apertado.',
  'Creating sessions is safe to retry when you send an `Idempotency-Key`.':
    'Criar sessões é seguro de repetir quando você envia um `Idempotency-Key`.',
  'Polling a session every 2 to 5 seconds, for a bounded time, stays well within the limits.':
    'Consultar uma sessão a cada 2 a 5 segundos, por um tempo limitado, fica bem dentro dos limites.',
  Launch: 'Lançamento',
  'Going live': 'Entrar em produção',
  'Everything to check before taking real payments.': 'Tudo o que conferir antes de receber pagamentos reais.',
  'Get approved (KYC)': 'Seja aprovado (KYC)',
  'Complete identity verification in the dashboard. Live mode and live keys unlock once your account is approved; until then live keys answer `403 kyc_required`.':
    'Conclua a verificação de identidade no painel. O modo de produção e as chaves de produção são liberados quando a sua conta é aprovada; até lá, as chaves de produção respondem `403 kyc_required`.',
  'Turn on two-step sign-in (MFA)': 'Ative o login em duas etapas (MFA)',
  'Protect the account that can create live keys and move money. Creating a live key asks you to confirm your password again.':
    'Proteja a conta que pode criar chaves de produção e movimentar dinheiro. Criar uma chave de produção pede que você confirme a senha de novo.',
  'Create a live key': 'Crie uma chave de produção',
  'Switch the header to **Live**, then Developers > API keys > Create key. Store it in your server’s secrets manager. It is shown once.':
    'Mude o cabeçalho para **Produção** e vá em Desenvolvedores > Chaves de API > Criar chave. Guarde-a no gerenciador de segredos do seu servidor. Ela é exibida uma única vez.',
  'Test the whole flow first': 'Teste todo o fluxo primeiro',
  'Run create session, pay with a test card, read the result, refund, using a test key. Include a decline and a 3-D Secure card.':
    'Execute criar sessão, pagar com um cartão de teste, ler o resultado e reembolsar, usando uma chave de teste. Inclua uma recusa e um cartão com 3-D Secure.',
  'Switch your server to the live key': 'Troque o seu servidor para a chave de produção',
  'Change only the key (and your base URL if it differs). Everything else stays identical.':
    'Mude somente a chave (e a sua URL base, se for diferente). Todo o resto permanece idêntico.',
  'Check live with a small real payment': 'Confira a produção com um pequeno pagamento real',
  'Pay a small amount with a real card, confirm it appears under Payments in Live mode, then refund it if you like.':
    'Pague um valor pequeno com um cartão real, confirme que ele aparece em Pagamentos no modo de Produção e, se quiser, reembolse-o.',
  'Taking MB WAY payments?': 'Vai receber pagamentos MB WAY?',
  'MB WAY has to be switched on for your live account (ask support). Until then live MB WAY requests answer `503 payments_unavailable`. See [MB WAY (Portugal)](#mbway).':
    'O MB WAY precisa ser ativado na sua conta de produção (peça ao suporte). Até lá, as requisições MB WAY de produção respondem `503 payments_unavailable`. Veja [MB WAY (Portugal)](#mbway).',
  'Cash.ew operates card processing for you: there is nothing to set up or configure on the card-processing side yourself.':
    'A Cash.ew opera o processamento de cartões para você: não há nada para configurar do seu lado no processamento de cartões.',
  Tools: 'Ferramentas',
  'Use with AI': 'Usar com IA',
  'Hand an AI assistant the whole integration guide: one document with the instructions and the complete API reference.':
    'Entregue a um assistente de IA todo o guia de integração: um documento com as instruções e a referência completa da API.',
  'Create a payment session': 'Criar uma sessão de pagamento',
  'Fill in the form and the snippets below update as you type. Nothing is sent anywhere: this page only writes code for you.':
    'Preencha o formulário e os trechos abaixo se atualizam enquanto você digita. Nada é enviado a lugar nenhum: esta página apenas escreve o código para você.',
  'Amount (major units)': 'Valor (unidades maiores)',
  'e.g. 25.00. Converted to minor units (cents) for the API.':
    'por exemplo, 25.00. Convertido para unidades menores (centavos) para a API.',
  Description: 'Descrição',
  'Up to 200 characters. Name the product you really sell, as the Terms of Service require.':
    'Até 200 caracteres. Informe o produto que você realmente vende, como exigem os Termos de Serviço.',
  'Customer email': 'E-mail do cliente',
  'Optional.': 'Opcional.',
  Metadata: 'Metadados',
  'Optional, up to 10 pairs. Never put secrets here.': 'Opcional, até 10 pares. Nunca coloque segredos aqui.',
  'Optional. 1-64 characters: letters, numbers, _ or -.': 'Opcional. 1 a 64 caracteres: letras, números, _ ou -.',
  'Return URL': 'URL de retorno',
  'Optional. https:// (http://localhost works in development).': 'Opcional. https:// (http://localhost funciona em desenvolvimento).',
  'Amount in EUR (major units)': 'Valor em EUR (unidades maiores)',
  'e.g. 100.00. The 23% VAT is added on top for the customer.': 'por exemplo, 100.00. O IVA de 23% é somado por cima, para o cliente.',
  'Customer name': 'Nome do cliente',
  'The full name of the person who pays.': 'O nome completo de quem paga.',
  'MB WAY phone number': 'Número de telefone MB WAY',
  'A Portuguese mobile number, e.g. 912345678 or +351912345678.': 'Um celular português, por exemplo 912345678 ou +351912345678.',
  'The customer’s 9-digit Portuguese tax number, e.g. 123456789.':
    'O número de contribuinte português de 9 dígitos do cliente, por exemplo 123456789.',
  'Paste a session id to get a ready-to-run request.': 'Cole um id de sessão para obter uma requisição pronta para executar.',
  'Payment session id': 'Id da sessão de pagamento',
  'The id returned when you created the session (cashew_id_ + 15 characters).':
    'O id devolvido quando você criou a sessão (cashew_id_ + 15 caracteres).',
  'List payment sessions': 'Listar sessões de pagamento',
  'Choose filters and page size.': 'Escolha os filtros e o tamanho da página.',
  '1 to 100 (default 25).': 'De 1 a 100 (padrão 25).',
  Status: 'Status',
  Any: 'Qualquer',
  Cursor: 'Cursor',
  'Optional: the nextCursor of the previous page.': 'Opcional: o nextCursor da página anterior.',
  'Refund a payment': 'Reembolsar um pagamento',
  'Leave the amount empty for a full refund, or enter a part of the payment for a partial refund.':
    'Deixe o valor vazio para um reembolso total, ou informe uma parte do pagamento para um reembolso parcial.',
  'Optional. Empty = everything that is left.': 'Opcional. Vazio = tudo o que resta.',
  'No parameters: the balance of the key’s mode is returned.': 'Sem parâmetros: o saldo do modo da chave é devolvido.',
  'Your server': 'Seu servidor',
  'returns checkoutUrl': 'devolve o checkoutUrl',
  Customer: 'Cliente',
  'pays on /pay/:id': 'paga em /pay/:id',
  'Customer’s phone': 'Celular do cliente',
  'MB WAY app asks them': 'o app MB WAY pergunta a ele',
  'approves the payment': 'aprova o pagamento',
  'webhook or GET /v1/payment-sessions/:id': 'webhook ou GET /v1/payment-sessions/:id',
  'Your server creates a payment session with a secret key. Cash.ew returns a checkout URL. The customer pays on the hosted checkout page, where Cash.ew collects the card details. Your server then retrieves the session to read the final status.':
    'O seu servidor cria uma sessão de pagamento com uma chave secreta. A Cash.ew devolve uma URL de checkout. O cliente paga na página de checkout hospedada, onde a Cash.ew coleta os dados do cartão. Em seguida, o seu servidor consulta a sessão para ler o status final.',
  'Card details are typed into Cash.ew’s secure, encrypted card fields on the checkout page and never reach your server. Cash.ew confirms the result with the card network and records it, so you always read the outcome from the API.':
    'Os dados do cartão são digitados nos campos de cartão seguros e criptografados da Cash.ew, na página de checkout, e nunca chegam ao seu servidor. A Cash.ew confirma o resultado com a bandeira do cartão e o registra, então você sempre lê o resultado pela API.',
  'Your server creates a payment session with paymentMethod mbway and the customer’s phone number and NIF. Cash.ew asks the customer in their MB WAY app. The customer approves the payment in the app. Cash.ew tells your server by webhook, and you can always read the result with GET /v1/payment-sessions/:id.':
    'O seu servidor cria uma sessão de pagamento com paymentMethod mbway e o número de telefone e o NIF do cliente. A Cash.ew consulta o cliente no app MB WAY dele. O cliente aprova o pagamento no app. A Cash.ew avisa o seu servidor por webhook, e você sempre pode ler o resultado com GET /v1/payment-sessions/:id.',
  'The customer never types a card. They approve in the MB WAY app, usually within a minute. The result is confirmed by Cash.ew before it reaches you.':
    'O cliente nunca digita um cartão. Ele aprova no app MB WAY, geralmente em até um minuto. O resultado é confirmado pela Cash.ew antes de chegar a você.',
  'Enter an amount.': 'Informe um valor.',
  'Use numbers only, with at most 2 decimals (e.g. 25.00).': 'Use somente números, com no máximo 2 casas decimais (por exemplo, 25.00).',
  'The minimum is 0.50.': 'O mínimo é 0,50.',
  'The maximum is 999,999.99.': 'O máximo é 999.999,99.',
  'Use 1 to 64 characters: letters, numbers, "_" or "-".': 'Use de 1 a 64 caracteres: letras, números, "_" ou "-".',
  'Metadata keys must be unique and not empty.': 'As chaves dos metadados devem ser únicas e não podem ficar vazias.',
  'Use a whole number from 1 to 100.': 'Use um número inteiro de 1 a 100.',
  'Use numbers only, with at most 2 decimals (e.g. 10.00).': 'Use somente números, com no máximo 2 casas decimais (por exemplo, 10.00).',
  'Ids look like cashew_id_ followed by 15 letters and numbers (older ones: pay_ followed by 22 characters).':
    'Os ids têm o formato cashew_id_ seguido de 15 letras e números (os mais antigos: pay_ seguido de 22 caracteres).',
  'Payment succeeds': 'Pagamento aprovado',
  'Requires 3-D Secure authentication': 'Exige autenticação 3-D Secure',
  'Declined: insufficient funds': 'Recusado: saldo insuficiente',
  'Declined: generic decline': 'Recusado: recusa genérica',
  'Declined: expired card': 'Recusado: cartão expirado',
  'Declined: incorrect CVC': 'Recusado: CVC incorreto',
  'Any future date, e.g. 12/34': 'Qualquer data futura, por exemplo 12/34',
  'Any 3 digits (4 for American Express)': 'Quaisquer 3 dígitos (4 para American Express)',
  'Any, e.g. 12345': 'Qualquer um, por exemplo 12345',
  'Accept card payments in USD and EUR, MB WAY in Portugal (EUR) and Pix in Brazil (BRL), with a hosted checkout page. Your server talks to a small JSON API; your customers pay on a secure Cash.ew page.':
    'Aceite pagamentos com cartão em USD e EUR, MB WAY em Portugal (EUR) e Pix no Brasil (BRL), com uma página de checkout hospedada. Seu servidor conversa com uma API JSON simples; seus clientes pagam em uma página segura da Cash.ew.',
  '`usd`, `eur` and `brl` (any letter case). Responses use upper case. BRL is paid with Pix only.':
    '`usd`, `eur` e `brl` (maiúsculas ou minúsculas). As respostas usam maiúsculas. O BRL é pago somente com Pix.',
  '**Cards** in USD and EUR ([Cards](#cards)), **MB WAY** in Portugal (EUR only, the customer approves in the MB WAY app: [MB WAY](#mbway)) and **Pix** in Brazil (BRL only, the customer pays in their bank app: [Pix](#pix)). Not sure which one you need? Use [What do you want to accept?](#accept).':
    '**Cartões** em USD e EUR ([Cards](#cards)), **MB WAY** em Portugal (somente EUR, o cliente aprova no app MB WAY: [MB WAY](#mbway)) e **Pix** no Brasil (somente BRL, o cliente paga no app do banco: [Pix](#pix)). Não sabe qual precisa? Use [What do you want to accept?](#accept).',
  'What do you want to accept?': 'O que você quer aceitar?',
  'Pick where your customers are and how they pay: you get the exact request, the rules that matter and the guide to follow.':
    'Escolha onde estão seus clientes e como eles pagam: você recebe a requisição exata, as regras que importam e o guia a seguir.',
  'Anywhere in the world': 'Em qualquer lugar do mundo',
  'Your customers pay in US dollars or euros.': 'Seus clientes pagam em dólares americanos ou euros.',
  Portugal: 'Portugal',
  'Your customers pay in euros.': 'Seus clientes pagam em euros.',
  Brazil: 'Brasil',
  'Your customers pay in Brazilian reais.': 'Seus clientes pagam em reais.',
  'Cards, Apple Pay and Google Pay': 'Cartões, Apple Pay e Google Pay',
  'The customer pays with a Visa or Mastercard card, or with Apple Pay or Google Pay, on the Cash.ew hosted checkout.':
    'O cliente paga com um cartão Visa ou Mastercard, ou com Apple Pay ou Google Pay, no checkout hospedado da Cash.ew.',
  'Open the cards guide': 'Abrir o guia de cartões',
  'A card payment in USD': 'Um pagamento com cartão em USD',
  '`usd` or `eur`. Amounts are in cents; the minimum is `50`.': '`usd` ou `eur`. Os valores são em centavos; o mínimo é `50`.',
  'What you send': 'O que você envia',
  'Nothing extra: `paymentMethod` is left out, because card is the default. Send the customer to `checkoutUrl`.':
    'Nada de especial: `paymentMethod` fica de fora, porque o cartão é o padrão. Envie o cliente para `checkoutUrl`.',
  'What the customer gives': 'O que o cliente informa',
  'Their card, typed into Cash.ew’s secure card fields (or Apple Pay or Google Pay). It never reaches your server.':
    'O cartão, digitado nos campos seguros da Cash.ew (ou o Apple Pay ou Google Pay). Ele nunca chega ao seu servidor.',
  'Test data': 'Dados de teste',
  'The Cash.ew test cards, for example `4242 4242 4242 4242`.': 'Os cartões de teste da Cash.ew, por exemplo `4242 4242 4242 4242`.',
  States: 'Estados',
  '`open`, then `succeeded` or `failed`; a `succeeded` payment can become `refunded`.':
    '`open`, depois `succeeded` ou `failed`; um pagamento `succeeded` pode virar `refunded`.',
  '`payment.succeeded`, `payment.failed` and `payment.refunded`.': '`payment.succeeded`, `payment.failed` e `payment.refunded`.',
  'Full or partial, through the API. The result is immediate.': 'Total ou parcial, pela API. O resultado é imediato.',
  'Cards work in USD and EUR. They are not available in BRL.': 'Cartões funcionam em USD e EUR. Não estão disponíveis em BRL.',
  'The customer types their Portuguese mobile number and approves the payment in the MB WAY app.':
    'O cliente digita o celular português e aprova o pagamento no app MB WAY.',
  'Open the MB WAY guide': 'Abrir o guia do MB WAY',
  'An MB WAY payment, EUR 100.00': 'Um pagamento MB WAY, EUR 100.00',
  '`eur` only. Any other currency answers `mbway_currency_must_be_eur`.':
    'Somente `eur`. Qualquer outra moeda responde `mbway_currency_must_be_eur`.',
  '`paymentMethod: "mbway"` and `customer` with `name`, `phone` and `taxId` (their NIF); or `paymentMethods` and let the hosted page ask.':
    '`paymentMethod: "mbway"` e `customer` com `name`, `phone` e `taxId` (o NIF); ou `paymentMethods` e deixe a página hospedada perguntar.',
  'A Portuguese mobile number and their NIF; then they approve in the MB WAY app.':
    'Um celular português e o NIF; depois aprovam no app MB WAY.',
  'The simulator’s phone numbers, for example `910000001` (approved after about 5 seconds).':
    'Os números de telefone do simulador, por exemplo `910000001` (aprovado após cerca de 5 segundos).',
  '`open` while the customer is asked, then `succeeded` or `failed` (declined, rejected or expired).':
    '`open` enquanto o cliente é consultado, depois `succeeded` ou `failed` (recusado, rejeitado ou expirado).',
  '`payment.succeeded` and `payment.failed`.': '`payment.succeeded` e `payment.failed`.',
  'Not through the API: a refund answers `409 payment_not_refundable`. Contact support.':
    'Não pela API: um estorno responde `409 payment_not_refundable`. Fale com o suporte.',
  '23% VAT is added on top of your price and paid by the customer; you receive your price. The same phone can be asked 3 times per hour.':
    'IVA de 23% é somado ao seu preço e pago pelo cliente; você recebe o seu preço. O mesmo telefone pode ser consultado 3 vezes por hora.',
  Pix: 'Pix',
  'The customer scans a QR code or pastes a “copia e cola” code in their bank app and pays on the spot.':
    'O cliente escaneia um QR code ou cola um código “copia e cola” no app do banco e paga na hora.',
  'Open the Pix guide': 'Abrir o guia do Pix',
  'A Pix payment, BRL 150.00': 'Um pagamento Pix, BRL 150.00',
  '`brl` only, and Pix is the only way to be paid in BRL. Pix in another currency answers `pix_currency_must_be_brl`; BRL with another method answers `brl_requires_pix`.':
    'Somente `brl`, e o Pix é a única forma de receber em BRL. Pix em outra moeda responde `pix_currency_must_be_brl`; BRL com outro método responde `brl_requires_pix`.',
  '`paymentMethod: "pix"` and `customer` with `name` and `taxId` (their CPF or CNPJ), plus an e-mail in `customerEmail`; or `paymentMethods: ["pix"]` and let the hosted page ask.':
    '`paymentMethod: "pix"` e `customer` com `name` e `taxId` (o CPF ou CNPJ), mais um e-mail em `customerEmail`; ou `paymentMethods: ["pix"]` e deixe a página hospedada perguntar.',
  'Their name, CPF or CNPJ and e-mail; then they pay the code in their bank app.':
    'Nome, CPF ou CNPJ e e-mail; depois pagam o código no app do banco.',
  'The simulator’s CPF numbers, for example `52998224725` (paid after about 5 seconds).':
    'Os CPFs do simulador, por exemplo `52998224725` (pago após cerca de 5 segundos).',
  '`pending`, then `paid` or `expired`; a paid charge can be `refund_requested` then `refunded`, or `med` when the customer’s bank takes it back.':
    '`pending`, depois `paid` ou `expired`; uma cobrança paga pode ir para `refund_requested` e depois `refunded`, ou `med` quando o banco do cliente pede o dinheiro de volta.',
  '`payment.succeeded` when it is paid and `payment.refunded` when a refund is confirmed. Nothing is sent when a code expires.':
    '`payment.succeeded` quando é pago e `payment.refunded` quando um estorno é confirmado. Nada é enviado quando um código expira.',
  'Through the API, the whole amount only. The bank confirms it a little later.':
    'Pela API, somente o valor total. O banco confirma um pouco depois.',
  'No tax is added: the customer pays your price. A code can be paid for 24 hours.':
    'Nenhum imposto é somado: o cliente paga o seu preço. Um código pode ser pago por 24 horas.',
  'One API for every method': 'Uma API para todos os métodos',
  'Cards, MB WAY and Pix all use the same call, `POST /v1/payment-sessions`, the same webhooks and the same way to read the result. What changes is the currency, the `paymentMethod` and the `customer`.':
    'Cartões, MB WAY e Pix usam a mesma chamada, `POST /v1/payment-sessions`, os mesmos webhooks e a mesma forma de ler o resultado. O que muda é a moeda, o `paymentMethod` e o `customer`.',
  'At a glance': 'Em resumo',
  'Which method for which customer': 'Qual método para qual cliente',
  Method: 'Método',
  Country: 'País',
  'The customer': 'O cliente',
  'Refunds through the API': 'Estornos pela API',
  Cards: 'Cartões',
  Anywhere: 'Qualquer lugar',
  'omit it (card is the default)': 'omita (cartão é o padrão)',
  'Yes, full or partial': 'Sim, total ou parcial',
  'Apple Pay and Google Pay': 'Apple Pay e Google Pay',
  'omit it: they are part of the card form': 'omita: fazem parte do formulário de cartão',
  'name, phone and NIF': 'nome, telefone e NIF',
  No: 'Não',
  'name, CPF or CNPJ and e-mail': 'nome, CPF ou CNPJ e e-mail',
  'Yes, the whole amount': 'Sim, o valor total',
  'You can offer **several ways on one link**: `paymentMethods: ["card","mbway"]` for euros. Pix is on its own, because it is the only way to pay in BRL.':
    'Você pode oferecer **várias formas em um link**: `paymentMethods: ["card","mbway"]` para euros. O Pix fica sozinho, porque é a única forma de receber em BRL.',
  'The **currency decides the method**: `brl` is always Pix, and a Pix request in another currency is refused.':
    'A **moeda define o método**: `brl` é sempre Pix, e uma requisição de Pix em outra moeda é recusada.',
  'Test mode needs no real card, phone or bank: each guide has its test data.':
    'O modo de teste não precisa de cartão, celular ou banco reais: cada guia tem seus dados de teste.',
  'Accept Visa and Mastercard cards in US dollars and euros, with Apple Pay and Google Pay on the same checkout. Your server never sees a card number.':
    'Aceite cartões Visa e Mastercard em dólares americanos e euros, com Apple Pay e Google Pay no mesmo checkout. Seu servidor nunca vê o número do cartão.',
  'Create a payment session in `usd` or `eur` **without** a `paymentMethod`, and send the customer to `checkoutUrl`. Cash.ew collects the card on its own page and tells you the result. Cards are not available in BRL: for Brazil see [Pix (Brazil)](#pix).':
    'Crie uma sessão de pagamento em `usd` ou `eur` **sem** `paymentMethod` e envie o cliente para `checkoutUrl`. A Cash.ew coleta o cartão na própria página e informa o resultado. Cartões não estão disponíveis em BRL: para o Brasil veja [Pix (Brazil)](#pix).',
  'Your server calls `POST /v1/payment-sessions` with the amount and the currency.':
    'Seu servidor chama `POST /v1/payment-sessions` com o valor e a moeda.',
  'Cash.ew returns a `checkoutUrl`. You send the customer there.': 'A Cash.ew devolve um `checkoutUrl`. Você envia o cliente para lá.',
  'The customer pays on the hosted page: card number, or Apple Pay or Google Pay where their browser and wallet support them.':
    'O cliente paga na página hospedada: número do cartão, ou Apple Pay ou Google Pay onde o navegador e a carteira deles permitirem.',
  'Cash.ew confirms the payment with the card network, books it and tells your server by **webhook**. You can also read the payment at any time.':
    'A Cash.ew confirma o pagamento com a bandeira do cartão, registra e avisa seu servidor por **webhook**. Você também pode consultar o pagamento a qualquer momento.',
  'Where cards work': 'Onde os cartões funcionam',
  '`currency` value': 'Valor de `currency`',
  'Minimum amount': 'Valor mínimo',
  'US dollar': 'Dólar americano',
  Yes: 'Sim',
  Euro: 'Euro',
  'Brazilian real': 'Real brasileiro',
  'not applicable': 'não se aplica',
  'No: BRL is paid with Pix only': 'Não: o BRL é pago somente com Pix',
  'Amounts are integers in minor units: `2500` is 25.00. The currency is case-insensitive; responses use upper case.':
    'Os valores são números inteiros em unidades menores: `2500` é 25.00. A moeda não diferencia maiúsculas de minúsculas; as respostas usam maiúsculas.',
  'Create a card payment': 'Criar um pagamento com cartão',
  'This is the call of [Create a payment](#create-payment): nothing about the card goes in it. Leave `paymentMethod` out (card is the default).':
    'Esta é a chamada de [Create a payment](#create-payment): nada sobre o cartão vai nela. Deixe `paymentMethod` de fora (cartão é o padrão).',
  'Card payment, USD 25.00': 'Pagamento com cartão, USD 25.00',
  'Card payment, EUR 19.99': 'Pagamento com cartão, EUR 19.99',
  'Send the customer to `checkoutUrl`. The fields, the statuses and the errors are in [Create a payment](#create-payment) and [Retrieve a payment](#retrieve-payment).':
    'Envie o cliente para `checkoutUrl`. Os campos, os status e os erros estão em [Create a payment](#create-payment) e [Retrieve a payment](#retrieve-payment).',
  'Apple Pay and Google Pay are part of the card form of the hosted checkout. **There is nothing to add to your integration**: no extra field, no extra call.':
    'Apple Pay e Google Pay fazem parte do formulário de cartão do checkout hospedado. **Não há nada a acrescentar na sua integração**: nenhum campo extra, nenhuma chamada extra.',
  'They appear only where the customer’s browser, device and wallet support them (for example Apple Pay in Safari on an iPhone or a Mac, Google Pay in Chrome).':
    'Aparecem apenas onde o navegador, o aparelho e a carteira do cliente permitem (por exemplo, Apple Pay no Safari de um iPhone ou Mac, Google Pay no Chrome).',
  'They use the same currencies, the same webhooks and the same refunds as a card.':
    'Usam as mesmas moedas, os mesmos webhooks e os mesmos estornos de um cartão.',
  'For your server the payment is a card payment: the response is the same.':
    'Para o seu servidor, o pagamento é um pagamento com cartão: a resposta é a mesma.',
  'With your `sk_test_…` key no real card is charged. Use the test cards on the hosted page; any future expiry, any CVC and any postal code work.':
    'Com a sua chave `sk_test_…` nenhum cartão real é cobrado. Use os cartões de teste na página hospedada; qualquer validade futura, qualquer CVC e qualquer CEP funcionam.',
  'There are 7 test cards: they cover an approved payment, 3-D Secure and the common declines.':
    'Há 7 cartões de teste: eles cobrem um pagamento aprovado, o 3-D Secure e as recusas mais comuns.',
  'What each status means': 'O que cada status significa',
  'The customer has not paid yet.': 'O cliente ainda não pagou.',
  'Wait. Do **not** deliver yet.': 'Aguarde. **Não** entregue ainda.',
  'The card was charged. The money is in your balance.': 'O cartão foi cobrado. O dinheiro está no seu saldo.',
  'The card was declined.': 'O cartão foi recusado.',
  'Tell the customer. They can try again on the same link.': 'Avise o cliente. Ele pode tentar de novo no mesmo link.',
  'The whole amount was returned.': 'O valor total foi devolvido.',
  'Update the order.': 'Atualize o pedido.',
  'The link was not paid within 24 hours.': 'O link não foi pago em 24 horas.',
  'Create a new payment session.': 'Crie uma nova sessão de pagamento.',
  'Webhooks, refunds and limits': 'Webhooks, estornos e limites',
  'Webhooks: `payment.succeeded`, `payment.failed` and `payment.refunded`. See [Webhooks overview](#webhooks-overview).':
    'Webhooks: `payment.succeeded`, `payment.failed` e `payment.refunded`. Veja [Webhooks overview](#webhooks-overview).',
  'Refunds: full or partial, through `POST /v1/payment-sessions/:id/refunds`. See [Refunds](#refunds).':
    'Estornos: totais ou parciais, por `POST /v1/payment-sessions/:id/refunds`. Veja [Refunds](#refunds).',
  'Local payments': 'Pagamentos locais',
  'Pix (Brazil)': 'Pix (Brasil)',
  'Let your customers in Brazil pay with Pix: they scan a QR code or paste a “copia e cola” code in their bank app and the money arrives in seconds.':
    'Deixe seus clientes no Brasil pagarem com Pix: eles escaneiam um QR code ou colam um código “copia e cola” no app do banco e o dinheiro chega em segundos.',
  'Create a payment session in BRL with paymentMethod "pix": the response carries the Pix code.':
    'Cria uma sessão de pagamento em BRL com paymentMethod "pix": a resposta traz o código Pix.',
  'Use the same call as for cards, price in **BRL**, add `"paymentMethod": "pix"` and the payer’s name, CPF or CNPJ and e-mail. The response has the Pix code in `pix.copyPaste`. The customer pays in their bank app. You get the result by webhook, or by reading the payment.':
    'Use a mesma chamada dos cartões, preço em **BRL**, acrescente `"paymentMethod": "pix"` e o nome, o CPF ou CNPJ e o e-mail de quem paga. A resposta traz o código Pix em `pix.copyPaste`. O cliente paga no app do banco. Você recebe o resultado por webhook, ou lendo o pagamento.',
  'What is Pix?': 'O que é o Pix?',
  'Pix is the instant payment system of Brazil. The customer opens their bank app, scans a QR code or pastes a code, checks the amount and confirms. The money moves in seconds, at any hour, every day.':
    'O Pix é o sistema de pagamentos instantâneos do Brasil. O cliente abre o app do banco, escaneia um QR code ou cola um código, confere o valor e confirma. O dinheiro se move em segundos, a qualquer hora, todos os dias.',
  'With Cash.ew you do not need a separate contract or a separate integration: it is one more way to pay, in the same API. Pix is the only way to be paid in Brazilian reais.':
    'Com a Cash.ew você não precisa de um contrato nem de uma integração separados: é mais uma forma de pagar, na mesma API. O Pix é a única forma de receber em reais.',
  'Your customer chooses **Pix** in your shop and gives their name, CPF or CNPJ and e-mail.':
    'Seu cliente escolhe **Pix** na sua loja e informa nome, CPF ou CNPJ e e-mail.',
  'Your server calls `POST /v1/payment-sessions` with `currency: "brl"` and `paymentMethod: "pix"`.':
    'Seu servidor chama `POST /v1/payment-sessions` com `currency: "brl"` e `paymentMethod: "pix"`.',
  'Cash.ew returns the **Pix code** (`pix.copyPaste`) and the `checkoutUrl`. The charge is `pending`.':
    'A Cash.ew devolve o **código Pix** (`pix.copyPaste`) e o `checkoutUrl`. A cobrança fica `pending`.',
  'The customer **scans the QR code or pastes the code** in their bank app and pays. A code can be paid for 24 hours.':
    'O cliente **escaneia o QR code ou cola o código** no app do banco e paga. Um código pode ser pago por 24 horas.',
  'Cash.ew checks every Pix payment with the payment network before it counts. A payment is only marked paid when it is confirmed, so you never have to trust the customer’s browser.':
    'A Cash.ew confere cada pagamento Pix com a rede de pagamentos antes de contá-lo. Um pagamento só é marcado como pago quando é confirmado, então você nunca precisa confiar no navegador do cliente.',
  'Brazilian real only. Send `"currency": "brl"`. Pix does not exist in other currencies, and BRL cannot be paid by card.':
    'Somente real brasileiro. Envie `"currency": "brl"`. O Pix não existe em outras moedas, e o BRL não pode ser pago com cartão.',
  'The payer’s CPF or CNPJ': 'O CPF ou CNPJ de quem paga',
  'Their **CPF** (11 digits) or, for a company, **CNPJ** (14 characters). Pix requires it.':
    'O **CPF** (11 dígitos) ou, para uma empresa, o **CNPJ** (14 caracteres). O Pix exige.',
  'The payer’s name and e-mail': 'O nome e o e-mail de quem paga',
  'The full name of the person who pays, and an e-mail address.': 'O nome completo da pessoa que paga e um endereço de e-mail.',
  'Pix in live mode must be switched on for your account. Until it is, live requests answer `503 payments_unavailable`. Test mode always works. Ask support to enable it when you are ready.':
    'O Pix em modo de produção precisa estar ativado na sua conta. Até lá, as requisições em produção respondem `503 payments_unavailable`. O modo de teste sempre funciona. Peça ao suporte para ativar quando estiver pronto.',
  'There is **no tax on top**: the customer pays your price and **you receive your price**, before Cash.ew’s fee. The fee is calculated on your price. Your rate is in Settings > Pricing.':
    '**Nenhum imposto é somado**: o cliente paga o seu preço e **você recebe o seu preço**, antes da taxa da Cash.ew. A taxa é calculada sobre o seu preço. A sua tarifa está em Configurações > Preços.',
  'Create a Pix payment': 'Criar um pagamento Pix',
  'The price in centavos: 15000 = R$150.00. This is exactly what the customer pays and what you receive (before fees). No tax is added on top.':
    'O preço em centavos: 15000 = R$150.00. É exatamente o que o cliente paga e o que você recebe (antes das taxas). Nenhum imposto é somado.',
  'Always "brl". Pix exists only in Brazilian reais (any other currency is refused with `pix_currency_must_be_brl`), and BRL can only be paid with Pix (another method is refused with `brl_requires_pix`).':
    'Sempre "brl". O Pix existe somente em reais (qualquer outra moeda é recusada com `pix_currency_must_be_brl`), e o BRL só pode ser pago com Pix (outro método é recusado com `brl_requires_pix`).',
  'Send "pix" to get the Pix code right away, in the response. (With `paymentMethods: ["pix"]` or no method at all the hosted page asks the payer instead: see “Or let the customer pay on the hosted page”.)':
    'Envie "pix" para receber o código Pix já na resposta. (Com `paymentMethods: ["pix"]` ou sem método nenhum, a página hospedada pergunta a quem paga: veja “Ou deixe o cliente pagar na página hospedada”.)',
  'The person who pays. `name` and `taxId` are required.': 'A pessoa que paga. `name` e `taxId` são obrigatórios.',
  'Their CPF (11 digits) or, for a company, their CNPJ (14 characters). Dots, dashes and slashes are fine: "529.982.247-25" works. Cash.ew checks the check digits. It is passed on to process the payment and is not kept.':
    'O CPF (11 dígitos) ou, para uma empresa, o CNPJ (14 caracteres). Pontos, traços e barras não atrapalham: "529.982.247-25" funciona. A Cash.ew confere os dígitos verificadores. É repassado para processar o pagamento e não é guardado.',
  'The payer’s e-mail. Pix needs one: send it here, or as `customer.email`. It is passed on to process the payment and is not kept.':
    'O e-mail de quem paga. O Pix exige um: envie aqui ou como `customer.email`. É repassado para processar o pagamento e não é guardado.',
  'unless customer.email is sent': 'a menos que customer.email seja enviado',
  'Optional. A Brazilian mobile number with area code, with or without +55: "(11) 91234-5678" works.':
    'Opcional. Um celular brasileiro com DDD, com ou sem +55: "(11) 91234-5678" funciona.',
  'Pix payment, BRL 150.00': 'Pagamento Pix, BRL 150.00',
  'Send an `Idempotency-Key` header (like in the example). If your request times out and you send it again with the same key, Cash.ew returns the same payment and the **same code**: it does not create a second one. See [Idempotency & retries](#idempotency).':
    'Envie um cabeçalho `Idempotency-Key` (como no exemplo). Se a sua requisição expirar e você enviá-la de novo com a mesma chave, a Cash.ew devolve o mesmo pagamento e o **mesmo código**: não cria um segundo. Veja [Idempotency & retries](#idempotency).',
  'The fields that are new for Pix': 'Os campos novos do Pix',
  'The session: "open" while the code can be paid, then "succeeded" (paid), "refunded" (refunded in full) or "expired". A Pix payment that the bank took back (MED) stays "succeeded": read `pix.status`.':
    'A sessão: "open" enquanto o código pode ser pago, depois "succeeded" (pago), "refunded" (estornado por inteiro) ou "expired". Um pagamento Pix que o banco pediu de volta (MED) continua "succeeded": leia `pix.status`.',
  'The price you set, in centavos, and the currency.': 'O preço que você definiu, em centavos, e a moeda.',
  '`["pix"]` for this payment.': '`["pix"]` para este pagamento.',
  'Appears once the payment exists: how it was paid.': 'Aparece quando o pagamento existe: como foi pago.',
  '"pending", "paid", "refund_requested", "refunded", "med" or "expired". See “The states of a Pix payment” below.':
    '"pending", "paid", "refund_requested", "refunded", "med" ou "expired". Veja “Os estados de um pagamento Pix” abaixo.',
  'The amount in centavos: the same as `amount`.': 'O valor em centavos: o mesmo de `amount`.',
  'The code can be paid until this moment (24 hours after it was created).':
    'O código pode ser pago até este momento (24 horas depois de criado).',
  'When the payment was recognised. Null while pending or expired.':
    'Quando o pagamento foi reconhecido. Nulo enquanto pendente ou expirado.',
  'When the refund was confirmed. Null otherwise.': 'Quando o estorno foi confirmado. Nulo nos outros casos.',
  'Why a code was not paid: `pix_expired` or `pix_canceled`. Null otherwise.':
    'Por que um código não foi pago: `pix_expired` ou `pix_canceled`. Nulo nos outros casos.',
  'The “copia e cola” code: the customer pastes it in their bank app, or you turn it into a QR code. Only while `pix.status` is "pending"; null afterwards.':
    'O código “copia e cola”: o cliente cola no app do banco, ou você o transforma em QR code. Somente enquanto `pix.status` é "pending"; nulo depois.',
  'Show the customer the code in `pix.copyPaste` with a copy button, or turn it into a QR code with any QR library. Or send them to `checkoutUrl`, where Cash.ew shows both.':
    'Mostre ao cliente o código de `pix.copyPaste` com um botão de copiar, ou transforme-o em QR code com qualquer biblioteca de QR. Ou envie-o para `checkoutUrl`, onde a Cash.ew mostra os dois.',
  'Do not want to collect the CPF or CNPJ yourself? Create the payment link with `paymentMethods: ["pix"]` (or just `currency: "brl"`) and send the customer to `checkoutUrl`. The page asks for their name, CPF or CNPJ and e-mail, then shows the QR code and the code to copy, and updates by itself when the payment arrives.':
    'Não quer coletar o CPF ou CNPJ por conta própria? Crie o link de pagamento com `paymentMethods: ["pix"]` (ou só `currency: "brl"`) e envie o cliente para `checkoutUrl`. A página pede nome, CPF ou CNPJ e e-mail, mostra o QR code e o código para copiar, e se atualiza sozinha quando o pagamento chega.',
  'A link that asks the payer on the hosted page': 'Um link que pergunta a quem paga na página hospedada',
  '`paymentMethods` is a list: `["pix"]`. Pix cannot be offered next to cards, because BRL has no cards. It needs `"currency": "brl"`.':
    '`paymentMethods` é uma lista: `["pix"]`. O Pix não pode ser oferecido junto com cartões, porque o BRL não tem cartões. Exige `"currency": "brl"`.',
  'Send either `paymentMethod` or `paymentMethods`, not both. Without either, a BRL payment is a Pix payment.':
    'Envie `paymentMethod` ou `paymentMethods`, não os dois. Sem nenhum dos dois, um pagamento em BRL é um pagamento Pix.',
  'The page does not ask for the e-mail when you already sent `customerEmail`.':
    'A página não pergunta o e-mail quando você já enviou `customerEmail`.',
  'The states of a Pix payment': 'Os estados de um pagamento Pix',
  'The code was generated and nobody has paid yet.': 'O código foi gerado e ninguém pagou ainda.',
  'Wait. Show the code. Do **not** deliver yet.': 'Aguarde. Mostre o código. **Não** entregue ainda.',
  'The payment was recognised. The money is in your balance.': 'O pagamento foi reconhecido. O dinheiro está no seu saldo.',
  'You asked for a full refund and the bank is processing it.': 'Você pediu o estorno total e o banco está processando.',
  'Wait for `refunded`. Do not refund again.': 'Aguarde `refunded`. Não estorne de novo.',
  'The whole amount went back to the customer.': 'O valor total voltou para o cliente.',
  'The customer’s bank took the money back through the MED (Mecanismo Especial de Devolução) and a chargeback opened.':
    'O banco do cliente pediu o dinheiro de volta pelo MED (Mecanismo Especial de Devolução) e uma contestação (chargeback) foi aberta.',
  'Answer it in Chargebacks. See “The MED” below.': 'Responda em Chargebacks. Veja “O MED” abaixo.',
  '`expired` or `open`': '`expired` ou `open`',
  'It can no longer be paid: time ran out, or it was cancelled. No money moved.':
    'Não pode mais ser pago: o prazo acabou, ou foi cancelado. Nenhum dinheiro se moveu.',
  'Offer a new code.': 'Ofereça um novo código.',
  'What each state does to your balance': 'O que cada estado faz no seu saldo',
  State: 'Estado',
  'Your balance': 'Seu saldo',
  'Nothing. It is not a payment yet.': 'Nada. Ainda não é um pagamento.',
  'The amount, minus Cash.ew’s fee, is added (pending first, then available after the settlement time).':
    'O valor, menos a taxa da Cash.ew, é somado (primeiro pendente, depois disponível após o prazo de liquidação).',
  'Nothing changes yet: the money leaves your balance when the refund is confirmed.':
    'Nada muda ainda: o dinheiro sai do seu saldo quando o estorno é confirmado.',
  'The refunded amount leaves your balance. The fee is not returned.': 'O valor estornado sai do seu saldo. A taxa não é devolvida.',
  'The amount leaves your balance at once, while the chargeback is open. It comes back if it is decided in your favour.':
    'O valor sai do seu saldo na hora, enquanto o chargeback está aberto. Volta se a decisão for a seu favor.',
  'Nothing. No money moved.': 'Nada. Nenhum dinheiro se moveu.',
  'Why a code was not paid (`pix.failureCode`)': 'Por que um código não foi pago (`pix.failureCode`)',
  'The Pix code was not paid in time.': 'O código Pix não foi pago a tempo.',
  'The Pix code was cancelled and can no longer be paid.': 'O código Pix foi cancelado e não pode mais ser pago.',
  'A payment that was paid': 'Um pagamento que foi pago',
  'A code that expired': 'Um código que expirou',
  'While the customer has not paid, the payment session is `open` and `pix.status` is `pending`: a payment (a `succeeded` one) only exists once money moved. A pending or expired code is never counted in your balance, your reports or your approval rate. The dashboard shows them in the Pix list, so you can follow them.':
    'Enquanto o cliente não paga, a sessão de pagamento é `open` e `pix.status` é `pending`: um pagamento (um `succeeded`) só existe quando o dinheiro se moveu. Um código pendente ou expirado nunca entra no seu saldo, nos seus relatórios nem na sua taxa de aprovação. O painel mostra os dois na lista Pix, para você acompanhar.',
  'Webhooks for Pix': 'Webhooks do Pix',
  'Pix uses the **same webhooks as every other payment**, signed the same way. Nothing new to set up. The object inside has two extra fields: `paymentMethod` (`"pix"`) and the `pix` object.':
    'O Pix usa os **mesmos webhooks de qualquer outro pagamento**, assinados do mesmo jeito. Nada novo para configurar. O objeto lá dentro tem dois campos a mais: `paymentMethod` (`"pix"`) e o objeto `pix`.',
  'When each event is sent': 'Quando cada evento é enviado',
  'The Pix payment was recognised (`pix.status` is `paid`).': 'O pagamento Pix foi reconhecido (`pix.status` é `paid`).',
  'The bank confirmed a refund (`pix.status` is `refunded`).': 'O banco confirmou um estorno (`pix.status` é `refunded`).',
  'payment.succeeded for a Pix payment': 'payment.succeeded de um pagamento Pix',
  'Nothing is sent when a code **expires**, and nothing when a **MED** opens: read the payment (`GET /v1/payment-sessions/:id`) to see `pix.status`. A MED also shows in Chargebacks in the dashboard, with an e-mail to you.':
    'Nada é enviado quando um código **expira**, nem quando um **MED** é aberto: leia o pagamento (`GET /v1/payment-sessions/:id`) para ver `pix.status`. Um MED também aparece em Chargebacks no painel, com um e-mail para você.',
  'Refund a Pix payment': 'Estornar um pagamento Pix',
  'A paid Pix payment can be refunded through the API, **in full only**: Pix does not do partial refunds. The refund is requested at once and **confirmed by the bank a little later**, so the answer says `pending`.':
    'Um pagamento Pix pago pode ser estornado pela API, **somente por inteiro**: o Pix não faz estorno parcial. O estorno é solicitado na hora e **confirmado pelo banco um pouco depois**, por isso a resposta diz `pending`.',
  'Refund a Pix payment in full': 'Estornar um pagamento Pix por inteiro',
  'Send `{}` (no `amount`). An `amount` smaller than the payment is refused: Pix payments are refunded in full.':
    'Envie `{}` (sem `amount`). Um `amount` menor que o pagamento é recusado: pagamentos Pix são estornados por inteiro.',
  'Right after the request `pix.status` is `refund_requested`. When the bank confirms, it becomes `refunded`, the payment’s `status` becomes `refunded` and `payment.refunded` is sent.':
    'Logo após a solicitação, `pix.status` é `refund_requested`. Quando o banco confirma, vira `refunded`, o `status` do pagamento vira `refunded` e `payment.refunded` é enviado.',
  'The fee charged on the payment is not returned.': 'A taxa cobrada sobre o pagamento não é devolvida.',
  'A payment with an open chargeback (a MED) cannot be refunded.': 'Um pagamento com chargeback aberto (um MED) não pode ser estornado.',
  'After the request: the payment while the refund is processed': 'Depois da solicitação: o pagamento enquanto o estorno é processado',
  'After the bank confirmed': 'Depois que o banco confirmou',
  'A partial refund is refused': 'Um estorno parcial é recusado',
  'The MED': 'O MED',
  'The **MED** (Mecanismo Especial de Devolução) lets the customer’s bank take a Pix payment back, for example after a fraud or an error reported by the customer. It is not a refund you decide: it is like a card chargeback.':
    'O **MED** (Mecanismo Especial de Devolução) permite que o banco do cliente peça um pagamento Pix de volta, por exemplo após uma fraude ou um erro informado pelo cliente. Não é um estorno que você decide: é parecido com um chargeback de cartão.',
  '`pix.status` becomes `med` and a **chargeback** opens on the payment. The amount leaves your balance at once.':
    '`pix.status` vira `med` e um **chargeback** é aberto no pagamento. O valor sai do seu saldo na hora.',
  'You are asked to answer it in **Chargebacks** in the dashboard, before the deadline: contest it with an explanation, or accept it. If it is decided in your favour, the money comes back. See the Chargebacks documentation of your dashboard.':
    'Você deve responder em **Chargebacks** no painel, antes do prazo: contestar com uma explicação ou aceitar. Se a decisão for a seu favor, o dinheiro volta. Veja a documentação de Chargebacks do seu painel.',
  'The payment’s `status` stays `succeeded`. The chargeback is a record of its own.':
    'O `status` do pagamento continua `succeeded`. O chargeback é um registro à parte.',
  'No webhook is sent for a MED: you are notified in the dashboard and by e-mail.':
    'Nenhum webhook é enviado para um MED: você é avisado no painel e por e-mail.',
  'A payment that was taken back by the MED': 'Um pagamento que foi pedido de volta pelo MED',
  'Test Pix': 'Testar o Pix',
  'With your **`sk_test_…`** key, Pix runs in a **simulator**: no bank is involved and no money moves. The CPF you send decides what happens, so you can test every case.':
    'Com a sua chave **`sk_test_…`**, o Pix roda em um **simulador**: nenhum banco é envolvido e nenhum dinheiro se move. O CPF que você envia define o que acontece, então você testa todos os casos.',
  'Test CPF numbers': 'CPFs de teste',
  'The customer pays: the payment succeeds': 'O cliente paga: o pagamento é aprovado',
  'About 5 seconds after the code': 'Cerca de 5 segundos após o código',
  'Nobody pays: the charge expires': 'Ninguém paga: a cobrança expira',
  'The customer pays, then the bank returns it (MED): a chargeback opens':
    'O cliente paga e depois o banco devolve (MED): um chargeback é aberto',
  'Pays after 5 s, MED after 20 s': 'Paga após 5 s, MED após 20 s',
  'Pix is unavailable: error processor_unavailable (503), nothing is created':
    'O Pix está indisponível: erro processor_unavailable (503), nada é criado',
  '**Any other valid CPF or CNPJ** is paid after about 5 seconds.':
    '**Qualquer outro CPF ou CNPJ válido** é pago após cerca de 5 segundos.',
  'A code nobody pays expires after 120 seconds in test mode. The MED opens 20 seconds after the code was generated. A refund is confirmed about 3 seconds after you request it.':
    'Um código que ninguém paga expira após 120 segundos no modo de teste. O MED é aberto 20 segundos depois que o código foi gerado. Um estorno é confirmado cerca de 3 segundos depois de solicitado.',
  'The same CPF or CNPJ can ask for at most 10 codes per hour, and one payment link for at most 5: use different numbers when you test many payments.':
    'O mesmo CPF ou CNPJ pode pedir no máximo 10 códigos por hora, e um link de pagamento no máximo 5: use números diferentes quando testar muitos pagamentos.',
  'The hosted page in test mode lists these numbers.': 'A página hospedada em modo de teste lista esses números.',
  'Run the request above, then read the payment two or three times: it moves from `pending` to `paid`. Then refund it and read it again.':
    'Execute a requisição acima e leia o pagamento duas ou três vezes: ele passa de `pending` para `paid`. Depois estorne e leia de novo.',
  'Ask for Pix to be enabled': 'Peça para ativar o Pix',
  'Contact support so that Pix is switched on for your live account.': 'Fale com o suporte para ativar o Pix na sua conta de produção.',
  'Webhooks are separate for test and live. Create a live endpoint for `payment.succeeded` and `payment.refunded`.':
    'Os webhooks são separados para teste e produção. Crie um endpoint de produção para `payment.succeeded` e `payment.refunded`.',
  'Pay R$1.00 yourself with your own bank app and check that the order is delivered once.':
    'Pague R$1.00 você mesmo com o seu app de banco e confira se o pedido é entregue uma vez.',
  'Show the customer a clear message when a code expires, and let them ask for a new one. Watch Chargebacks for the MED.':
    'Mostre ao cliente uma mensagem clara quando um código expirar e deixe-o pedir um novo. Fique de olho nos Chargebacks por causa do MED.',
  'Pix errors': 'Erros do Pix',
  'Pix errors and how to fix them': 'Erros do Pix e como corrigi-los',
  'You asked for Pix with a currency other than BRL.': 'Você pediu Pix com uma moeda diferente de BRL.',
  'Use `"currency": "brl"` with Pix.': 'Use `"currency": "brl"` com o Pix.',
  'You asked for BRL with another method (a card or MB WAY).': 'Você pediu BRL com outro método (cartão ou MB WAY).',
  'BRL is paid only with Pix: use `"paymentMethod": "pix"`, or leave the method out.':
    'O BRL é pago somente com Pix: use `"paymentMethod": "pix"`, ou deixe o método de fora.',
  'The CPF or CNPJ is not valid (wrong length or wrong check digits).':
    'O CPF ou CNPJ não é válido (tamanho ou dígitos verificadores errados).',
  'Ask the customer to check their CPF (11 digits) or CNPJ (14 characters).':
    'Peça ao cliente para conferir o CPF (11 dígitos) ou CNPJ (14 caracteres).',
  'The phone is not a Brazilian mobile number with area code.': 'O telefone não é um celular brasileiro com DDD.',
  'Send a number like (11) 91234-5678 (with or without +55), or leave `customer.phone` out.':
    'Envie um número como (11) 91234-5678 (com ou sem +55), ou deixe `customer.phone` de fora.',
  'Something else is wrong: a missing name or e-mail, both `paymentMethod` and `paymentMethods`, an unknown field, or a refund of only part of the amount.':
    'Há outro problema: nome ou e-mail ausente, `paymentMethod` e `paymentMethods` juntos, um campo desconhecido, ou um estorno de apenas parte do valor.',
  'Pix is not switched on for live mode on your account.': 'O Pix não está ativado em produção na sua conta.',
  'Pix could not be reached. Nothing was created.': 'Não foi possível acessar o Pix. Nada foi criado.',
  'Too many requests, or the same CPF or CNPJ asked for too many codes.':
    'Muitas requisições, ou o mesmo CPF ou CNPJ pediu códigos demais.',
  'The payment is not paid, is already refunded or being refunded, has an open chargeback, or the bank cannot refund it now.':
    'O pagamento não foi pago, já foi estornado ou está sendo estornado, tem um chargeback aberto, ou o banco não pode estorná-lo agora.',
  'Read the payment: `pix.status` says where it stands.': 'Leia o pagamento: `pix.status` diz em que pé ele está.',
  'Example: Pix with another currency': 'Exemplo: Pix com outra moeda',
  'Example: BRL with another method': 'Exemplo: BRL com outro método',
  'Example: invalid CPF or CNPJ': 'Exemplo: CPF ou CNPJ inválido',
  '**Brazilian reais only.** Pix exists only in BRL, and BRL is paid only with Pix.':
    '**Somente reais.** O Pix existe somente em BRL, e o BRL é pago somente com Pix.',
  '**A code can be paid for 24 hours.** After that `pix.status` is `expired`; the customer needs a new code.':
    '**Um código pode ser pago por 24 horas.** Depois disso `pix.status` é `expired`; o cliente precisa de um novo código.',
  '**Whole refunds only.** A Pix payment is refunded in full, and the bank confirms it a little later.':
    '**Somente estornos totais.** Um pagamento Pix é estornado por inteiro, e o banco confirma um pouco depois.',
  '**Amount limits** are set by the customer’s bank (for example at night). A payment above the customer’s limit does not go through, and the code stays `pending` until it expires.':
    '**Os limites de valor** são definidos pelo banco do cliente (por exemplo, à noite). Um pagamento acima do limite do cliente não passa, e o código continua `pending` até expirar.',
  '**Your fee** is calculated on your price. See your rates in Settings > Pricing.':
    '**A sua taxa** é calculada sobre o seu preço. Veja suas tarifas em Configurações > Preços.',
  '**Privacy.** The payer’s name, CPF or CNPJ and e-mail are passed on to process the payment and are not kept. Cash.ew keeps no document number.':
    '**Privacidade.** O nome, o CPF ou CNPJ e o e-mail de quem paga são repassados para processar o pagamento e não são guardados. A Cash.ew não guarda o número do documento.',
  '**Withdrawals.** Reais you receive are a BRL balance. A withdrawal is paid in USDT: BRL is converted at the rate Cash.ew has set for it, which is shown before you confirm, and the minimum is in BRL. See [Balance](#balance).':
    '**Saques.** Os reais que você recebe formam um saldo em BRL. O saque é pago em USDT: o BRL é convertido pela cotação que a Cash.ew definiu para ele, mostrada antes de você confirmar, e o mínimo é em BRL. Veja [Balance](#balance).',
  'No. They only need a bank app that supports Pix.': 'Não. Só precisam de um app de banco que aceite Pix.',
  'Where does the customer find the code?': 'Onde o cliente encontra o código?',
  'On your page, from `pix.copyPaste` (or on the hosted checkout). The customer copies it and pastes it in the “Pix copia e cola” option of their bank app, or scans the QR code.':
    'Na sua página, a partir de `pix.copyPaste` (ou no checkout hospedado). O cliente copia e cola na opção “Pix copia e cola” do app do banco, ou escaneia o QR code.',
  '24 hours. `pix.expiresAt` tells you the exact moment.': '24 horas. `pix.expiresAt` mostra o momento exato.',
  'Can I charge in dollars or euros?': 'Posso cobrar em dólares ou euros?',
  'Not with Pix. Pix is only in BRL; use cards for USD and EUR.': 'Não com Pix. O Pix é somente em BRL; use cartões para USD e EUR.',
  'Can I accept cards in BRL?': 'Posso aceitar cartões em BRL?',
  'No. BRL is paid only with Pix.': 'Não. O BRL é pago somente com Pix.',
  'Can I refund only part of a Pix payment?': 'Posso estornar só uma parte de um pagamento Pix?',
  'No. A Pix payment is refunded in full.': 'Não. Um pagamento Pix é estornado por inteiro.',
  'What is the MED?': 'O que é o MED?',
  'A way for the customer’s bank to take a Pix payment back. It opens a chargeback you answer in the dashboard.':
    'Uma forma de o banco do cliente pedir um pagamento Pix de volta. Ele abre um chargeback que você responde no painel.',
  'No. Pix uses `payment.succeeded` and `payment.refunded`, like cards.':
    'Não. O Pix usa `payment.succeeded` e `payment.refunded`, como os cartões.',
  'Payments API': 'API de pagamentos',
  '"usd", "eur" or "brl". Case-insensitive ("USD" and " Eur " work); responses always use upper case. Other currencies are rejected. "brl" can only be paid with Pix: see [Pix (Brazil)](#pix).':
    '"usd", "eur" ou "brl". Não diferencia maiúsculas de minúsculas ("USD" e " Eur " funcionam); as respostas sempre usam maiúsculas. Outras moedas são recusadas. "brl" só pode ser pago com Pix: veja [Pix (Brazil)](#pix).',
  '"card" (the default for USD and EUR), "mbway" or "pix". With "mbway" (EUR only) the customer is asked in their MB WAY app right away: see [MB WAY (Portugal)](#mbway). With "pix" (BRL only) the response carries the Pix code: see [Pix (Brazil)](#pix). Both need `customer`.':
    '"card" (o padrão para USD e EUR), "mbway" ou "pix". Com "mbway" (somente EUR) o cliente é consultado no app MB WAY na hora: veja [MB WAY (Portugal)](#mbway). Com "pix" (somente BRL) a resposta traz o código Pix: veja [Pix (Brazil)](#pix). Os dois exigem `customer`.',
  'The ways the hosted checkout offers: `["card","mbway"]` shows a choice (EUR only); `["pix"]` is for BRL. Send either `paymentMethod` or `paymentMethods`.':
    'As formas que o checkout hospedado oferece: `["card","mbway"]` mostra uma escolha (somente EUR); `["pix"]` é para BRL. Envie `paymentMethod` ou `paymentMethods`.',
  'The payer of an MB WAY payment (`name`, `phone`, a Portuguese mobile number, and `taxId`, their NIF) or of a Pix payment (`name` and `taxId`, their CPF or CNPJ; optionally `email` and `phone`). Not used for cards.':
    'Quem paga um pagamento MB WAY (`name`, `phone`, um celular português, e `taxId`, o NIF) ou um pagamento Pix (`name` e `taxId`, o CPF ou CNPJ; opcionalmente `email` e `phone`). Não é usado para cartões.',
  'with paymentMethod "mbway" or "pix"': 'com paymentMethod "mbway" ou "pix"',
  'Only on Pix (BRL) links: the Pix charge (`pending`, `paid`, `refund_requested`, `refunded`, `med` or `expired`, with the code to pay while it is pending). `paymentMethods` and `paymentMethod` are present too. See [Pix (Brazil)](#pix).':
    'Somente em links Pix (BRL): a cobrança Pix (`pending`, `paid`, `refund_requested`, `refunded`, `med` ou `expired`, com o código para pagar enquanto está pendente). `paymentMethods` e `paymentMethod` também aparecem. Veja [Pix (Brazil)](#pix).',
  'A link waiting for the customer to pay. It is not a payment yet: nothing has been charged.':
    'Um link esperando o cliente pagar. Ainda não é um pagamento: nada foi cobrado.',
  'The payment was received: the card was charged, MB WAY was approved or Pix was paid. Funds enter your balance, net of your fee: the percentage of the amount first, then the fixed amount, at the rate shown in Settings > Pricing. Partial refunds keep this status.':
    'O pagamento foi recebido: o cartão foi cobrado, o MB WAY foi aprovado ou o Pix foi pago. Os fundos entram no seu saldo, líquidos da sua taxa: primeiro a porcentagem do valor, depois o valor fixo, na tarifa mostrada em Configurações > Preços. Estornos parciais mantêm este status.',
  'An amount below `50` (0.50) or a currency other than `usd`, `eur` or `brl`: both answer `400 validation_error` with the field named in `fields`.':
    'Um valor abaixo de `50` (0.50) ou uma moeda diferente de `usd`, `eur` ou `brl`: os dois respondem `400 validation_error` com o campo indicado em `fields`.',
  '`usd`, `eur` or `brl` (any case).': '`usd`, `eur` ou `brl` (maiúsculas ou minúsculas).',
  'Pix payments are refunded in full, and the bank confirms later': 'Pagamentos Pix são estornados por inteiro, e o banco confirma depois',
  'A Pix payment can only be refunded for its whole amount (send `{}`). The answer is `pending`; the payment becomes `refunded` when the bank confirms. See [Refund a Pix payment](#pix/refunds).':
    'Um pagamento Pix só pode ser estornado pelo valor total (envie `{}`). A resposta é `pending`; o pagamento vira `refunded` quando o banco confirma. Veja [Refund a Pix payment](#pix/refunds).',
  'Refund all or part of a succeeded payment (a Pix payment: all of it).':
    'Estorna todo ou parte de um pagamento aprovado (um pagamento Pix: todo).',
  'Only `succeeded` payments can be refunded. Partial refunds are allowed for cards: you can refund several times until the full amount has been returned, then the payment’s status becomes `refunded`. A Pix payment is refunded in full only. Processing fees are not returned. The refund `status` is `succeeded` or `pending` (a Pix refund stays `pending` until the bank confirms it).':
    'Somente pagamentos `succeeded` podem ser estornados. Estornos parciais são permitidos para cartões: você pode estornar várias vezes até devolver o valor total, e então o status do pagamento vira `refunded`. Um pagamento Pix é estornado somente por inteiro. As taxas de processamento não são devolvidas. O `status` do estorno é `succeeded` ou `pending` (um estorno Pix fica `pending` até o banco confirmar).',
  'Refunding part of a Pix payment: Pix payments are refunded in full only.':
    'Estornar parte de um pagamento Pix: pagamentos Pix são estornados somente por inteiro.',
  'Available and pending funds in USD, EUR and BRL.': 'Fundos disponíveis e pendentes em USD, EUR e BRL.',
  '`"USD"`, `"EUR"` or `"BRL"`.': '`"USD"`, `"EUR"` ou `"BRL"`.',
  'Pix (Brazil, BRL) runs in a built-in **simulator** with test keys: no bank is involved and no money moves. The CPF you send decides the outcome (paid, expired, MED, unavailable). See the full table of test numbers in [Pix (Brazil)](#pix).':
    'O Pix (Brasil, BRL) roda em um **simulador** embutido com as chaves de teste: nenhum banco é envolvido e nenhum dinheiro se move. O CPF que você envia define o resultado (pago, expirado, MED, indisponível). Veja a tabela completa de números de teste em [Pix (Brazil)](#pix).',
  'Also try Pix': 'Experimente também o Pix',
  'Create a BRL payment with `"paymentMethod": "pix"` and the test CPF `52998224725`, then read it twice: it goes from `pending` to `paid`. See [Test Pix](#pix/test).':
    'Crie um pagamento em BRL com `"paymentMethod": "pix"` e o CPF de teste `52998224725`, depois leia duas vezes: ele passa de `pending` para `paid`. Veja [Test Pix](#pix/test).',
  'Pix exists only in BRL: you asked for it with another currency.': 'O Pix existe somente em BRL: você pediu com outra moeda.',
  'BRL is paid only with Pix: you asked for BRL with another method (a card or MB WAY).':
    'O BRL é pago somente com Pix: você pediu BRL com outro método (cartão ou MB WAY).',
  'Pix: the CPF or CNPJ is not valid (wrong length or wrong check digits).':
    'Pix: o CPF ou CNPJ não é válido (tamanho ou dígitos verificadores errados).',
  'Pix: the phone is not a Brazilian mobile number with area code.': 'Pix: o telefone não é um celular brasileiro com DDD.',
  'The payment has not succeeded, is already fully refunded, the amount exceeds what is left to refund, the refund could not be processed, or it is an MB WAY payment (those cannot be refunded through the API), or a Pix payment that is being refunded or has a chargeback open.':
    'O pagamento não foi aprovado, já foi estornado por inteiro, o valor excede o que resta estornar, o estorno não pôde ser processado, ou é um pagamento MB WAY (esses não podem ser estornados pela API), ou um pagamento Pix que está sendo estornado ou tem um chargeback aberto.',
  'MB WAY or Pix is not switched on for live mode on your account yet: ask support. Test mode is not affected.':
    'O MB WAY ou o Pix ainda não está ativado em produção na sua conta: fale com o suporte. O modo de teste não é afetado.',
  'Pix could not be reached. Nothing was created; safe to retry (with the same Idempotency-Key).':
    'Não foi possível acessar o Pix. Nada foi criado; pode tentar de novo (com o mesmo Idempotency-Key).',
  'MB WAY has one more limit: the **same phone number** can be asked at most **3 times per hour**, and one payment link at most 5 times per hour (so nobody can bother a customer’s phone). Pix has the same idea: the **same CPF or CNPJ** can ask for at most **10 codes per hour**, and one payment link for at most 5. Over the limit you get `429 rate_limited`.':
    'O MB WAY tem mais um limite: o **mesmo telefone** pode ser consultado no máximo **3 vezes por hora**, e um link de pagamento no máximo 5 vezes por hora (para ninguém incomodar o celular de um cliente). O Pix segue a mesma ideia: o **mesmo CPF ou CNPJ** pode pedir no máximo **10 códigos por hora**, e um link de pagamento no máximo 5. Acima do limite você recebe `429 rate_limited`.',
  'Taking Pix payments?': 'Vai receber pagamentos Pix?',
  'Pix has to be switched on for your live account (ask support). Until then live Pix requests answer `503 payments_unavailable`. See [Pix (Brazil)](#pix).':
    'O Pix precisa estar ativado na sua conta de produção (peça ao suporte). Até lá, as requisições Pix em produção respondem `503 payments_unavailable`. Veja [Pix (Brazil)](#pix).',
  'Amount in BRL (major units)': 'Valor em BRL (unidade principal)',
  'e.g. 150.00. The customer pays exactly this amount.': 'ex.: 150.00. O cliente paga exatamente este valor.',
  'Payer name': 'Nome de quem paga',
  'CPF or CNPJ': 'CPF ou CNPJ',
  'The payer’s CPF (11 digits) or CNPJ (14 characters), with or without dots and dashes, e.g. 529.982.247-25.':
    'O CPF (11 dígitos) ou CNPJ (14 caracteres) de quem paga, com ou sem pontos e traços, ex.: 529.982.247-25.',
  'Payer e-mail': 'E-mail de quem paga',
  'Needed by Pix. It is sent with the payment and not kept.': 'Necessário para o Pix. É enviado com o pagamento e não é guardado.',
  'Payer phone': 'Telefone de quem paga',
  'Optional. A Brazilian mobile number with area code, e.g. (11) 91234-5678.':
    'Opcional. Um celular brasileiro com DDD, ex.: (11) 91234-5678.',
  'scans or pastes the Pix code': 'escaneia ou cola o código Pix',
  'Customer’s bank': 'Banco do cliente',
  'moves the money by Pix': 'move o dinheiro por Pix',
  'the code can be paid': 'o código pode ser pago',
  'money received': 'dinheiro recebido',
  'a full refund is on its way': 'um estorno total está a caminho',
  'the money went back': 'o dinheiro voltou',
  'nobody paid in time, or it was cancelled': 'ninguém pagou a tempo, ou foi cancelado',
  'the customer’s bank took it back (MED)': 'o banco do cliente pediu de volta (MED)',
  'Your server creates a payment session in BRL with paymentMethod pix and the payer’s name and CPF or CNPJ, or sends the customer to the hosted checkout. Cash.ew returns the Pix code. The customer scans the QR code or pastes the code in their bank app and pays. Cash.ew confirms the payment, tells your server by webhook, and you can always read the result with GET /v1/payment-sessions/:id.':
    'Seu servidor cria uma sessão de pagamento em BRL com paymentMethod pix e o nome e o CPF ou CNPJ de quem paga, ou envia o cliente para o checkout hospedado. A Cash.ew devolve o código Pix. O cliente escaneia o QR code ou cola o código no app do banco e paga. A Cash.ew confirma o pagamento, avisa seu servidor por webhook, e você sempre pode ler o resultado com GET /v1/payment-sessions/:id.',
  'The customer pays in their own bank app, usually within seconds. Cash.ew confirms every Pix payment before it reaches you, so you never have to trust the customer’s browser.':
    'O cliente paga no próprio app do banco, normalmente em segundos. A Cash.ew confirma cada pagamento Pix antes de ele chegar até você, então você nunca precisa confiar no navegador do cliente.',
  'A Pix charge starts as pending. When it is paid it becomes paid. A paid charge can be refunded in full: it goes to refund_requested and then to refunded. A pending charge that nobody pays becomes expired. A paid charge can also be taken back by the customer’s bank through the MED, and then it is med.':
    'Uma cobrança Pix começa como pending. Quando é paga, vira paid. Uma cobrança paga pode ser estornada por inteiro: vai para refund_requested e depois para refunded. Uma cobrança pending que ninguém paga vira expired. Uma cobrança paga também pode ser pedida de volta pelo banco do cliente pelo MED, e então fica med.',
  'pending and expired never move money. A paid charge is in your balance; a refund takes the amount out once it is confirmed, and a MED takes it out at once (a chargeback opens).':
    'pending e expired nunca movem dinheiro. Uma cobrança paga está no seu saldo; um estorno tira o valor quando é confirmado, e um MED tira na hora (um chargeback é aberto).',
  'Enter the payer’s e-mail: Pix needs one.': 'Informe o e-mail de quem paga: o Pix exige um.',
  'Offers the ways the link allows: the card form, MB WAY for a link in EUR that offers it ([MB WAY](#mbway)), or Pix for a link in BRL, with the QR code and the code to copy ([Pix](#pix)).':
    'Oferece as formas que o link permite: o formulário de cartão, o MB WAY em um link em EUR que o ofereça ([MB WAY](#mbway)), ou o Pix em um link em BRL, com o QR code e o código para copiar ([Pix](#pix)).',
  'PIX OUT (Pix withdrawals)': 'PIX OUT (saques por Pix)',
  'Let your own server send a withdrawal of your BRL balance to any Pix key, with a secret API key. It is off until Cash.ew and you have both switched it on.':
    'Deixe o seu próprio servidor enviar um saque do seu saldo em BRL para qualquer chave Pix, com uma chave secreta de API. Fica desativado até a Cash.ew e você ativarem.',
  'Request a Pix withdrawal of your BRL balance to a Pix key. The recipient receives `amount`; the fee is added on top.':
    'Solicite um saque por Pix do seu saldo em BRL para uma chave Pix. O destinatário recebe `amount`; a taxa é somada por cima.',
  '10 requests/min per key': '10 requisições/min por chave',
  'This moves real money out of your balance': 'Isto tira dinheiro de verdade do seu saldo',
  'Anyone who holds a key with the PIX OUT permission can send your available balance to any Pix key. Keep it on one server, never in client-side code, and revoke it if it may have leaked. A Pix payment cannot be undone once it is sent.':
    'Quem tiver uma chave com a permissão PIX OUT pode enviar o seu saldo disponível para qualquer chave Pix. Mantenha-a em um único servidor, nunca em código do lado do cliente, e revogue-a se ela puder ter vazado. Um pagamento Pix não pode ser desfeito depois de enviado.',
  'Switching it on': 'Como ativar',
  'Ask Cash.ew to allow PIX OUT for your account (contact support). Our team switches it on after a check.':
    'Peça à Cash.ew para liberar o PIX OUT na sua conta (fale com o suporte). Nossa equipe o libera depois de uma conferência.',
  'The account **owner** switches it on in Settings › Withdrawals › PIX OUT, with a code from the authenticator app and the password. Everyone on the account gets an e-mail.':
    'O **titular** da conta o ativa em Configurações › Saques › PIX OUT, com um código do aplicativo autenticador e a senha. Todas as pessoas da conta recebem um e-mail.',
  'The owner creates a **live secret key with the PIX OUT permission** in Developers. Keys you already have never get it.':
    'O titular cria uma **chave secreta de produção com a permissão PIX OUT** em Desenvolvedores. As chaves que você já tem nunca recebem essa permissão.',
  'After switching it on, and after creating such a key, there is a short waiting period (24 hours by default) before the API accepts anything.':
    'Depois de ativar, e depois de criar uma chave assim, há um curto período de espera (24 horas por padrão) antes de a API aceitar qualquer pedido.',
  'Either side can switch it off at any time. If **Cash.ew** switches it off, everything stops at once and your own switch is cleared too: you have to switch it on again. A **test** key (`sk_test_`) always works as a simulation and moves no money.':
    'Qualquer um dos lados pode desativá-lo a qualquer momento. Se a **Cash.ew** o desativar, tudo para na hora e a sua própria chave também é desligada: você precisa ativá-lo de novo. Uma chave de **teste** (`sk_test_`) sempre funciona como simulação e não move dinheiro.',
  'Request a withdrawal': 'Solicitar um saque',
  'One of `cpf`, `cnpj`, `email`, `phone`, `random`. The key is read as the type you send: a CPF is never taken for a phone number.':
    'Um entre `cpf`, `cnpj`, `email`, `phone`, `random`. A chave é lida como o tipo que você enviar: um CPF nunca é tomado por um telefone.',
  'The Pix key of the recipient, in the usual way of writing it ("529.982.247-25" works). It is checked for its type and never returned in full.':
    'A chave Pix do destinatário, escrita do jeito de sempre ("529.982.247-25" funciona). Ela é conferida pelo tipo e nunca é devolvida por inteiro.',
  'What the **recipient receives**, in centavos: 50000 = R$500.00. The fee is added on top and both leave your balance.':
    'O que o **destinatário recebe**, em centavos: 50000 = R$500.00. A taxa é somada por cima e as duas saem do seu saldo.',
  'Up to 140 characters, for you.': 'Até 140 caracteres, para você.',
  'Your own data, echoed back. Never put secrets in it.': 'Seus próprios dados, devolvidos como vieram. Nunca coloque segredos nele.',
  'The **`Idempotency-Key` header is required** (16 to 64 characters: letters, digits, `-` and `_`). Use a new one for every withdrawal and **reuse it when you retry** after a timeout: the same key with the same request returns the first withdrawal (`200`, header `idempotent-replayed: true`) and never sends money twice. The same key with a different request is a `409 idempotency_conflict`.':
    'O **cabeçalho `Idempotency-Key` é obrigatório** (16 a 64 caracteres: letras, dígitos, `-` e `_`). Use um novo para cada saque e **reutilize-o ao tentar de novo** depois de um timeout: a mesma chave com a mesma requisição devolve o primeiro saque (`200`, cabeçalho `idempotent-replayed: true`) e nunca envia o dinheiro duas vezes. A mesma chave com outra requisição é um `409 idempotency_conflict`.',
  'Request a Pix withdrawal': 'Solicitar um saque por Pix',
  'What the recipient receives (centavos).': 'O que o destinatário recebe (centavos).',
  'The flat fee, added on top.': 'A taxa fixa, somada por cima.',
  'What left your balance: `amount + fee`.': 'O que saiu do seu saldo: `amount + fee`.',
  'The key, masked. The full key is never returned.': 'A chave, mascarada. A chave inteira nunca é devolvida.',
  'The bank’s id of the Pix payment, once it is `paid`.': 'O id do banco para o pagamento Pix, quando ele está `paid`.',
  'The life of a Pix withdrawal': 'A vida de um saque por Pix',
  'A large amount waits for a member of our team to approve it. You can cancel it in the dashboard meanwhile.':
    'Um valor alto espera uma pessoa da nossa equipe aprová-lo. Enquanto isso, você pode cancelá-lo no painel.',
  'Requested and debited. Our team sends it next. Cancelable in the dashboard until it starts.':
    'Solicitado e debitado. Nossa equipe o envia em seguida. Pode ser cancelado no painel até começar.',
  'Being sent.': 'Sendo enviado.',
  'Sent. `endToEndId` is the bank’s proof.': 'Enviado. `endToEndId` é a prova do banco.',
  'It could not be sent. The **whole** amount, fee included, is back in your balance. `failureReason` says why.':
    'Não foi possível enviar. O valor **inteiro**, taxa incluída, voltou ao seu saldo. `failureReason` diz o motivo.',
  'Canceled by you while it was `pending`: everything is back in your balance.':
    'Cancelado por você enquanto estava `pending`: tudo voltou ao seu saldo.',
  'Read one withdrawal': 'Consultar um saque',
  '`GET /v1/pix-payouts` lists them (`status`, `limit`, `cursor`). You are also told by the webhooks you already have: `payout.paid` and `payout.failed` carry the same fields (`rail: "pix"`, `netAmount`, `endToEndId`).':
    '`GET /v1/pix-payouts` os lista (`status`, `limit`, `cursor`). Você também é avisado pelos webhooks que já tem: `payout.paid` e `payout.failed` trazem os mesmos campos (`rail: "pix"`, `netAmount`, `endToEndId`).',
  'Limits and checks': 'Limites e conferências',
  'What you may ask for right now': 'O que você pode pedir agora',
  'What is checked before any money moves': 'O que é conferido antes de qualquer dinheiro se mover',
  Check: 'Conferência',
  'Smallest amount the recipient can receive': 'Menor valor que o destinatário pode receber',
  'Fee per withdrawal (added on top)': 'Taxa por saque (somada por cima)',
  'Most debited by one withdrawal (`amount + fee`)': 'Máximo debitado por um saque (`amount + fee`)',
  'Most debited in a rolling 24 hours (pending ones count)': 'Máximo debitado em 24 horas corridas (os pendentes contam)',
  'Withdrawals per hour': 'Saques por hora',
  'From this total, our team approves it first': 'A partir deste total, nossa equipe aprova antes',
  'The terms can differ for your account. The balance is checked to the centavo at the moment of the request, and the same recipient and amount asked again within two minutes under **another** idempotency key is refused as a probable duplicate (`409 duplicate_payout`).':
    'As condições podem ser diferentes para a sua conta. O saldo é conferido até o centavo no momento do pedido, e o mesmo destinatário e valor pedidos de novo em até dois minutos com **outra** chave de idempotência são recusados como provável duplicidade (`409 duplicate_payout`).',
  'Answers to expect': 'Respostas esperadas',
  'The answers to expect': 'As respostas esperadas',
  'PIX OUT is off (Cash.ew or the owner has not switched it on, it is in its waiting period, the account is paused), or this key does not carry the permission. Nothing was debited.':
    'O PIX OUT está desativado (a Cash.ew ou o titular não o ativou, ele está no período de espera, a conta está pausada) ou esta chave não tem a permissão. Nada foi debitado.',
  'The key is missing, revoked or wrong.': 'A chave está ausente, revogada ou errada.',
  'The body or the `Idempotency-Key` is not valid (a key that is not what its type says, an amount below the minimum…). `fields` names what.':
    'O corpo ou o `Idempotency-Key` não é válido (uma chave que não é do tipo informado, um valor abaixo do mínimo…). `fields` diz o quê.',
  'Your available balance cannot cover `amount + fee`.': 'O seu saldo disponível não cobre `amount + fee`.',
  'Above the limit of one withdrawal or of 24 hours.': 'Acima do limite de um saque ou de 24 horas.',
  'Too many withdrawals in the last hour (`429`, `retry-after`).': 'Saques demais na última hora (`429`, `retry-after`).',
  'The same recipient and amount a moment ago under another idempotency key.':
    'O mesmo destinatário e valor há instantes, com outra chave de idempotência.',
  'This `Idempotency-Key` was used for a different request.': 'Este `Idempotency-Key` foi usado para outra requisição.',
  'The account is blocked.': 'A conta está bloqueada.',
  'PIX OUT is not on': 'O PIX OUT não está ativado',
  'Sending a new `Idempotency-Key` when you retry: you may pay twice. Reuse the key of the first attempt.':
    'Enviar um `Idempotency-Key` novo ao tentar de novo: você pode pagar duas vezes. Reutilize a chave da primeira tentativa.',
  'Treating a timeout as a failure: read the withdrawal (or retry with the **same** key) before sending another.':
    'Tratar um timeout como falha: consulte o saque (ou tente de novo com a **mesma** chave) antes de enviar outro.',
  'Putting the key in a mobile app or a web page: anyone can then empty your balance.':
    'Colocar a chave em um aplicativo de celular ou em uma página web: qualquer pessoa poderá então esvaziar o seu saldo.',
};
export default catalogue;
