# Colocando o Cash.ew no ar (Supabase + Render)

> **Para a dona do projeto, não para os lojistas.** Este guia cita o processador de cartões e os fornecedores de hospedagem. Não copie para a documentação dos
> lojistas nem para o kit de LLM (`frontend/public/llms*.txt`): os lojistas nunca devem saber qual processador está por trás do Cash.ew.
> English version: [`deployment.md`](deployment.md).

Você não precisa ser técnica. Tudo abaixo é "clique aqui, cole ali". Quando um comando é necessário, ele está escrito por inteiro e você só copia.
Reserve **meio dia** na primeira vez (a maior parte é esperar a verificação do domínio de e-mail). Se algo não parecer com o que o guia diz, vá para a
[seção 10, Solução de problemas](#10-solução-de-problemas).

**Como o sistema fica pronto**

```
 Navegador do cliente / lojista
          │  https://app.seu-dominio.com   (HTTPS, certificado cuidado pelo Render)
          ▼
 ┌─────────────────────────  Render: UM serviço web  ─────────────────────────────────┐
 │  o site (app React compilado)  +  a API (/api, /v1, /webhooks)  +  /healthz /readyz │
 └───────┬───────────────────────────────┬───────────────────────────────┬────────────┘
         │ SQL com TLS                   │ SMTP (STARTTLS)               │ HTTPS
         ▼                               ▼                               ▼
  Postgres do Supabase            Provedor de e-mail              Processador de cartões
  (todos os dados, backups)       (Resend / Postmark / SES)       (Stripe, modo de teste primeiro)
```

Por que **um** serviço para o site e a API: o cookie de login fica preso a um endereço exato (`__Host-` e `SameSite=Strict`), então o site e a API precisam
estar no mesmo endereço. Por isso também não existe um site separado na Vercel/Netlify.

---

## 0. O que você precisa

**Contas** (todas têm um jeito gratuito de começar):

| O quê                                        | Para quê                               | Link                                              |
| -------------------------------------------- | -------------------------------------- | ------------------------------------------------- |
| GitHub                                       | guarda o código (privado)              | github.com                                        |
| Supabase                                     | o banco de dados                       | supabase.com                                      |
| Render                                       | roda o site + a API                    | render.com                                        |
| Um provedor de e-mail (escolha um)           | envia os códigos de cadastro e avisos  | resend.com / postmarkapp.com / aws.amazon.com/ses |
| Um nome de domínio (ex.: `cash.ew` ou outro) | seu endereço e seu remetente de e-mail | qualquer registrador                              |
| Stripe (depois, modo de teste primeiro)      | pagamentos com cartão                  | stripe.com                                        |

**No seu computador:** Git e Node 22 ou mais novo com npm (só para dois comandos pequenos: gerar segredos e o primeiro envio do código).
Confira com `node -v` (deve mostrar `v22.13` ou maior) e `git --version`.

**Custo mensal aproximado** (os preços mudam: confira em cada site antes de decidir; valores indicativos, em dólares):

| Serviço                | Plano grátis: qual é a pegadinha?                                                                                                                                    | O que escolher para clientes de verdade                                                                                                                            |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Supabase               | Grátis: banco pequeno, **sem backups**, o projeto é **pausado após cerca de uma semana sem uso**.                                                                    | **Pro, cerca de US$ 25**: sempre ligado, backups diários (7 dias). A recuperação em ponto no tempo é um extra pago: vale a pena quando houver dinheiro circulando. |
| Render                 | Serviço web grátis: **dorme após 15 minutos** (a próxima visita espera ~1 minuto) e **não tem disco** (documentos de KYC enviados se perderiam a cada deploy).       | **Starter, cerca de US$ 7** + **disco cerca de US$ 0,25/GB** (1 GB basta no início). O `render.yaml` já pede isso.                                                 |
| E-mail                 | Resend grátis: cerca de 3.000 e-mails/mês (100/dia). Postmark: 100/mês para testes. Amazon SES: paga por uso (cerca de US$ 0,10 por 1.000) após uma aprovação curta. | Qualquer um; Resend ou Postmark são os mais fáceis. Planos pagos a partir de ~US$ 15-20.                                                                           |
| Domínio                | -                                                                                                                                                                    | cerca de US$ 10-15 por ano                                                                                                                                         |
| Processador de cartões | Sem mensalidade; uma porcentagem por pagamento (veja os preços da Stripe).                                                                                           | -                                                                                                                                                                  |

**Resumo honesto:** para _experimentar_ dá para usar os planos grátis (Render grátis + Supabase grátis), aceitando que dorme, que os uploads não sobrevivem e que não há backups. Para
**qualquer coisa com pessoas reais**, use Render Starter + disco e Supabase Pro: cerca de **US$ 32 por mês**, mais e-mail e domínio.

Uma observação sobre o disco do Render: um serviço com disco roda **uma instância** e cada nova versão o reinicia (alguns segundos fora do ar). Isso é aceitável para começar. Mais tarde os uploads
de documentos podem ir para um armazenamento de objetos e o disco pode sair (veja `docs/security.md`, seção 11).

---

## 1. Coloque o código no GitHub (privado)

1. Em github.com clique em **New repository**. Nome `cashew-platform`, escolha **Private**, **não** marque README. Clique em **Create**.
2. Abra um terminal na pasta do projeto (a que contém `package.json` e `render.yaml`) e rode, uma linha por vez:

```bash
git init -b main
git add -A
```

3. **Confirme que nenhum segredo vai subir.** Nenhum dos comandos deve mostrar `.env` ou `backend/data` na lista "para commit":

```bash
git status --ignored
npm run check:secrets
git ls-files | grep -E '(^|/)\.env($|\.)|/data/' | grep -v '\.env\.example'
```

- `git status --ignored` lista `backend/.env`, `backend/data/`, `node_modules/` e `frontend/dist/` em **"Ignored files"**: é isso que queremos.
- `npm run check:secrets` deve terminar com `no secrets found`.
- o último comando deve imprimir **nada**. Se imprimir um nome de arquivo, pare e peça ajuda antes de continuar.

4. Faça o primeiro commit e envie (troque `SEU-USUARIO`):

```bash
git commit -m "Initial commit"
git remote add origin https://github.com/SEU-USUARIO/cashew-platform.git
git push -u origin main
```

O GitHub pede para entrar na conta (se pedir senha, use um token de acesso pessoal; o GitHub explica como nessa mesma página).

---

## 2. Crie o banco de dados (Supabase)

1. Em supabase.com: **New project**. Nome `cashew`. **Região: East US (N. Virginia, `us-east-1`)**: precisa ser a mesma área do Render (este guia usa a **Virginia** do Render). Se o projeto já existe, mantenha a região dele: ela não pode ser movida. Escolha uma **senha forte para o banco**
   (deixe o Supabase gerar) e guarde no seu gerenciador de senhas. Clique em **Create new project** e espere cerca de 2 minutos.
2. **Desligue a Data API** (o app fala direto com o banco; ninguém deve alcançar os dados pela API pública do Supabase):
   **Project Settings > Data API** (em algumas versões chama **API**) > desligue **Enable Data API** > Save.
3. **Crie o usuário de banco que o app vai usar e depois as tabelas.** Abra **SQL Editor > New query**.
   1. Abra o arquivo `database/app-role.sql` do projeto, no seu computador, em um editor de texto. Ache a linha marcada `<<< CHANGE ME` e troque
      `CHANGE-ME-BEFORE-RUNNING` por uma senha longa e aleatória (20+ caracteres; gere uma com `openssl rand -base64 36 | tr '+/' '-_' | tr -d '='`).
      **Anote essa senha**: é a senha do usuário de banco do app (`cashew_app`), diferente da senha do projeto Supabase.
   2. Cole o arquivo inteiro no SQL Editor e clique em **Run**. Deve terminar sem erro. Depois apague essa consulta do histórico do editor
      (a senha está nela).
   3. Abra uma consulta **nova**, cole o arquivo inteiro `database/schema.sql` e clique em **Run**. Ele cria todas as tabelas, com row-level security ligado, e pode ser rodado duas vezes sem problema.
   4. Confira: o **Table Editor** agora lista tabelas como `accounts`, `users`, `payments`, `ledger_entries`, cada uma com o selo "RLS enabled".
      (Detalhes, backups e restauração: [`database/README.md`](../database/README.md).)
4. **Copie a connection string (a do pooler).** Clique em **Connect** (barra superior) > **Transaction pooler** > copie a URI. Ela parece com:

```
postgresql://postgres.abcdefghijklmnop:[YOUR-PASSWORD]@aws-0-us-east-1.pooler.supabase.com:6543/postgres
```

Edite em um editor de texto até ficar assim (três mudanças: o usuário, a senha e o final):

```
postgresql://cashew_app.abcdefghijklmnop:A-SENHA-DO-CASHEW_APP@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require
```

- o usuário é `cashew_app.` + o mesmo código do projeto que você vê depois de `postgres.`;
- a senha é a que você anotou no passo 3.1 (se tiver caracteres especiais como `@` ou `/`, use só letras, números, `-` e `_` para evitar problemas);
- acrescente `?sslmode=require` no final.
  **Não** use a string "Direct connection": ela não funciona a partir do Render. Essa string editada é o seu **`DATABASE_URL`** (você cola no passo 4).

---

## 3. Gere os dois segredos permanentes

Rode uma vez na pasta do projeto:

```bash
npm run secrets:generate
```

Ele imprime duas linhas, `ENCRYPTION_KEY=...` e `PASSWORD_PEPPER=...`. Nada é salvo no seu computador. **Copie as duas para o seu gerenciador de senhas agora.**

> **Nunca troque depois.** A `ENCRYPTION_KEY` tranca os documentos de verificação de identidade, dados bancários e segredos de 2FA: um valor novo torna tudo isso ilegível.
> O `PASSWORD_PEPPER` é misturado em toda senha: um valor novo invalida todas as senhas. Se você perdê-los, os dados se perdem. Por isso o Render **não** pode
> gerá-los para você (ele poderia gerar de novo mais tarde): você os cria uma vez, aqui.

---

## 4. Crie o serviço no Render

1. Em render.com: **New > Blueprint**. Conecte sua conta do GitHub, libere o acesso ao repositório `cashew-platform` e selecione-o. O Render lê o `render.yaml` e mostra um
   serviço web chamado **cashew** (região **Virginia**, plano **Starter**, disco de 1 GB).
   _Para mudar região ou plano, edite as linhas `region:` / `plan:` no `render.yaml` antes deste passo. A região não pode ser mudada depois._
2. O Render pede os valores que não estão no arquivo. Preencha assim:

| Nome                                               | O que colar                                                                                                                                                                                                                    |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `APP_ORIGIN`                                       | O endereço público, `https://` + o nome que você vai usar, **sem barra no final**. Por enquanto: `https://cashew.onrender.com` (veja a nota abaixo).                                                                           |
| `ENCRYPTION_KEY`                                   | Do passo 3.                                                                                                                                                                                                                    |
| `PASSWORD_PEPPER`                                  | Do passo 3.                                                                                                                                                                                                                    |
| `DATABASE_URL`                                     | A connection string editada do passo 2.4.                                                                                                                                                                                      |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Do passo 6. Se ainda não configurou o e-mail, ponha palavras provisórias agora e corrija no passo 6: o serviço vai informar "não pronto" até o e-mail funcionar, **e isso é proposital** (o cadastro não funciona sem e-mail). |

_Nota sobre o `APP_ORIGIN`:_ o Render dá ao serviço o endereço `https://<nome>.onrender.com`. Se `cashew` já estiver em uso, o Render acrescenta letras (por exemplo
`cashew-x7k2.onrender.com`). Depois que o serviço existir, copie o endereço real do topo da página; se for diferente do que você digitou, abra **Environment**, corrija o `APP_ORIGIN` e **Save**: o Render faz um novo deploy sozinho. 3. Clique em **Apply**. O primeiro build leva cerca de **5-10 minutos**. Abra o serviço > **Logs** e acompanhe. Um início saudável imprime, perto do fim, linhas como:
`payment gateways`, `mail transport verified`, `Server listening at http://0.0.0.0:10000`. 4. **Confira:** abra `https://<seu-endereço>/readyz` no navegador. Você deve ver:
`{"status":"ok","checks":{"database":"ok","mail":"ok","migrations":"ok"}}`. Depois abra o próprio endereço: a tela de login do Cash.ew aparece.

- `database: fail` -> o `DATABASE_URL` está errado (usuário, senha, `?sslmode=require`, endereço do pooler).
- `migrations: pending` -> o passo 2.3 (`schema.sql`) não foi rodado.
- `mail: failing` -> o passo 6 não terminou ou um valor SMTP está errado (os Logs dizem o tipo de problema, nunca o segredo).

5. **Confira se o proxy do Render é contado corretamente** (`TRUST_PROXY=1`). O app limita requisições por IP do visitante, então precisa ver o IP real, e não pode acreditar num IP inventado pelo visitante.
   1. No celular (dados móveis, não o Wi-Fi) abra `https://<seu-endereço>/api/health`.
   2. No Render > **Logs** ache a linha mais recente com `"url":"/api/health"`. O `remoteAddress` deve ser o **IP público do seu celular** (pesquise "qual é o meu IP" no celular para comparar).
   3. No computador rode `curl -s -o /dev/null -H "X-Forwarded-For: 9.9.9.9" https://<seu-endereço>/api/health` e veja a nova linha de log: o `remoteAddress` **não** pode ser `9.9.9.9`.
   - Se o `remoteAddress` for um endereço estranho igual para todo mundo (por exemplo começando com `10.`, `172.` ou `104.`), mude `TRUST_PROXY` para `2` em **Environment**, salve e repita.
   - Não use `true`: ele acredita em qualquer coisa que o visitante enviar.
6. Opcional, recomendado: em **Settings > Health Checks** confirme que o caminho é `/readyz`.

---

## 5. Seu próprio domínio e HTTPS

1. Render > seu serviço > **Settings > Custom Domains > Add Custom Domain**, informe por exemplo `app.seu-dominio.com`.
2. No seu registrador de domínio, adicione o registro DNS que o Render mostra (para um nome como `app`, um **CNAME** apontando para `cashew.onrender.com`). Clique em **Verify** no Render.
   O Render emite o **certificado HTTPS automaticamente** (alguns minutos).
3. Abra **Environment**, mude **`APP_ORIGIN`** para `https://app.seu-dominio.com` (exatamente como as pessoas vão digitar, sem barra no final, sem `www` a não ser que você use `www`) e **Save**. O Render faz novo deploy.
4. Daqui em diante use só esse endereço. (O endereço `onrender.com` continua respondendo, mas o login só funciona no endereço do `APP_ORIGIN`.)
5. Avise seu provedor de e-mail e a Stripe sobre o novo endereço quando necessário (passos 6 e 7).

---

## 6. E-mail que realmente chega (SMTP, SPF, DKIM, DMARC)

O Cash.ew envia o código de 6 dígitos do cadastro, códigos de conta de recebimento e avisos de segurança. Ele usa **SMTP**, então qualquer um dos três provedores abaixo funciona. Você precisa de **um endereço remetente no seu próprio domínio**,
por exemplo `no-reply@seu-dominio.com`, escrito no `MAIL_FROM` como `Cash.ew <no-reply@seu-dominio.com>`.

**O que são os três registros DNS, em uma linha cada** (o provedor mostra os valores exatos; você os adiciona no seu registrador de domínio):

| Registro  | Significado simples                                                             | Exemplo (nome -> valor)                                                                                     |
| --------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **SPF**   | "Estes servidores podem enviar e-mail em nome do meu domínio."                  | `seu-dominio.com` TXT `v=spf1 include:PROVEDOR ~all` (só **um** registro SPF por nome: junte os `include:`) |
| **DKIM**  | Uma assinatura em cada e-mail que prova que não foi alterado e é realmente seu. | o provedor dá um TXT ou CNAME como `selector._domainkey.seu-dominio.com`                                    |
| **DMARC** | "Se SPF/DKIM falharem, faça isto, e me mande relatórios."                       | `_dmarc.seu-dominio.com` TXT `v=DMARC1; p=none; rua=mailto:dmarc@seu-dominio.com` (comece com `p=none`)     |

Comece o DMARC com `p=none` (só relatórios). Depois de 2-4 semanas de relatórios limpos mude para `p=quarantine` e, mais tarde, `p=reject`. Espere o provedor mostrar seu domínio como **Verified** antes de testar.

Em todo provedor, os valores no Render são: `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` e `MAIL_FROM`. Mantenha `SMTP_PORT` `587` e `SMTP_SECURE` `false` (ou `465` e `true`); a conexão é sempre criptografada e o certificado é sempre verificado.

### Resend

1. resend.com > **Domains > Add Domain** (escolha a região da UE se houver). Adicione os registros DNS listados (SPF e DKIM; ficam num sub-nome `send.` e em `resend._domainkey`). Clique em **Verify**.
2. **API Keys > Create API Key** com "Sending access". Copie (começa com `re_`).
3. Valores no Render: `SMTP_HOST` = `smtp.resend.com`, `SMTP_USER` = `resend`, `SMTP_PASS` = a API key, `MAIL_FROM` = `Cash.ew <no-reply@seu-dominio.com>`.

### Postmark

1. postmarkapp.com > crie um **Server** > **Sender Signatures > Add Domain**. Adicione o registro TXT do **DKIM** e o CNAME do **Return-Path** que ele mostra (`pm-bounces` -> `pm.mtasv.net`). Clique em **Verify**.
2. Contas novas começam em modo "teste": peça à Postmark para **aprovar a conta** (um formulário curto) para poder enviar a clientes reais.
3. Server > **API Tokens**: copie o **Server API token**.
4. Valores no Render: `SMTP_HOST` = `smtp.postmarkapp.com`, `SMTP_USER` = o token, `SMTP_PASS` = o **mesmo** token, `MAIL_FROM` = um endereço no domínio verificado.

### Amazon SES

1. No console da AWS escolha a região (por exemplo **Europe (Frankfurt)**). **SES > Verified identities > Create identity > Domain**, ative o **Easy DKIM**: adicione os três registros CNAME que ele mostra. Opcionalmente defina um **custom MAIL FROM domain** (um registro MX e um TXT) para o SPF alinhar com seu domínio.
2. Uma conta SES nova fica no **sandbox** (só envia para endereços verificados): **Request production access** (formulário curto, em geral respondido em um dia).
3. **SMTP settings > Create SMTP credentials**. Guarde o usuário e a senha que aparecem uma única vez. (**Não** são suas chaves normais da AWS.)
4. Valores no Render: `SMTP_HOST` = `email-smtp.eu-central-1.amazonaws.com` (mesma região do passo 1), `SMTP_USER`/`SMTP_PASS` = as credenciais SMTP, `MAIL_FROM` = um endereço no domínio verificado.

**Coloque os valores no Render:** serviço > **Environment**: edite `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` > **Save**. O Render faz novo deploy. Quando o `/readyz` mostrar `"mail":"ok"`, o login SMTP funciona.

**Teste se o e-mail realmente chega e é confiável (entregabilidade):**

1. Vá em **mail-tester.com**: ele mostra um endereço de uso único. Cadastre-se no seu Cash.ew com **esse** endereço (o e-mail com o código de 6 dígitos é enviado a ele) e clique em "Then check your score". Mire em **9/10 ou mais**; ele diz o que corrigir (SPF, DKIM, DMARC, conteúdo).
2. Cadastre-se com seu próprio endereço Gmail. Abra o e-mail > **três pontinhos > Mostrar original**: `SPF`, `DKIM` e `DMARC` devem dizer **PASS**.
3. Opcional: registre o domínio no **Google Postmaster Tools** para acompanhar a reputação.

---

## 7. O processador de cartões (Stripe): chaves de teste primeiro

Sem chaves da Stripe o app usa um **sandbox** embutido (pagamentos simulados): bom para um primeiro contato. Para testar fluxos reais de cartão no **modo de teste** da Stripe (sem dinheiro real):

> **Configure as chaves no painel de equipe, não no Render:** entre em `/admin`, abra **Administration › Acquirer** e siga [`acquirer.md`](acquirer.md) (em inglês). As chaves são verificadas na Stripe, guardadas criptografadas e usadas na hora; toda alteração pede o código do seu autenticador. As variáveis `STRIPE_*` abaixo continuam funcionando como alternativa antiga.

1. No Dashboard da Stripe, mude para **Test mode**. **Developers > API keys**: copie a **Secret key** (`sk_test_...`) e a **Publishable key** (`pk_test_...`).
2. **Developers > Webhooks > Add endpoint**. URL: `https://app.seu-dominio.com/webhooks/stripe/test`. Eventos: `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`, `charge.succeeded`, `charge.refunded`. Salve e depois **revele o Signing secret** (`whsec_...`).
3. No Render > **Environment** adicione (são opcionais, por isso não estão no `render.yaml`):
   `STRIPE_TEST_SECRET_KEY`, `STRIPE_TEST_PUBLISHABLE_KEY`, `STRIPE_TEST_WEBHOOK_SECRET`. Salve (novo deploy).
4. Teste com o cartão de teste da Stripe `4242 4242 4242 4242`, qualquer data futura, qualquer CVC. O pagamento deve aparecer no painel.

**O modo real (dinheiro de verdade) é uma decisão separada.** Antes de usar `STRIPE_LIVE_*`: uma plataforma que processa pagamentos para **muitos lojistas** por uma única conta Stripe normalmente precisa do **Stripe Connect** ou de aprovação explícita da Stripe,
e os repasses para contas bancárias são hoje **apenas no razão (ledger)** (nenhuma transferência bancária real). Resolva os dois com a Stripe e com assessoria jurídica antes: veja [`security.md`](security.md) seção 11 e [`payments.md`](payments.md). O endpoint de webhook real é `https://app.seu-dominio.com/webhooks/stripe/live`.

---

## 8. Primeira execução: confira se tudo funciona

1. Abra `https://app.seu-dominio.com`, clique em **Create account** e preencha com **seu e-mail real**. O **código de 6 dígitos** deve chegar na sua caixa de entrada em até um minuto. Digite-o: você cai no painel.
2. **Ligue a autenticação em dois fatores**: **Settings > Security**, leia o QR code com um app autenticador e guarde os códigos de backup em lugar seguro.
3. Faça um **pagamento de teste de ponta a ponta**: **Developers > API keys > Create key** (em modo Test). Crie um link de pagamento (**Payments > Create payment**, ou o exemplo de API na página Developers), abra o link, pague (com o botão do sandbox ou o cartão de teste da Stripe) e veja o pagamento em **Payments** e o saldo em **Home**.
4. Saia e entre de novo.
5. No Render > **Logs** confirme que não há linhas vermelhas de `error`.
6. **Crie o primeiro administrador do painel interno** (`/admin`, [`admin.md`](admin.md), em inglês). No Render > seu serviço > **Shell** (ou na sua máquina, com `backend/.env` apontando para este banco) rode
   `npm run admin:create -- --email voce@sua-empresa.com --name "Seu Nome" --role admin` (no seu computador) ou, no Shell do Render, `node backend/dist/admin-create.js --email voce@sua-empresa.com --name "Seu Nome" --role admin` (o serviço não tem `tsx`). Ele mostra **uma única vez** uma senha temporária e uma chave do autenticador: coloque a chave num app autenticador,
   abra `https://app.seu-dominio.com/admin`, entre e escolha uma senha nova. Depois adicione `ADMIN_ALLOWED_IPS` (os endereços do seu escritório / VPN) em Render > Environment.

---

## 9. Checklist para entrar em produção (antes de clientes reais ou dinheiro real)

Nada aqui é opcional para um negócio de pagamentos. Marque cada item.

- [ ] **Textos legais e dados da empresa.** `frontend/src/features/legal/company.ts` ainda tem **valores de exemplo** (nome da empresa, endereço, número de registro, e-mails, lei aplicável). Troque pelos dados reais e peça a um advogado para revisar os Termos e a Política de Privacidade (LGPD/GDPR para clientes da UE). Faça commit e push (o Render faz novo deploy).
- [ ] **O e-mail é real e confiável:** SPF, DKIM e DMARC passam (passo 6), nota 9/10 ou mais no mail-tester, `/readyz` mostra `"mail":"ok"`. Mude o DMARC de `p=none` para `p=quarantine` depois de relatórios limpos.
- [ ] **Backups.** Supabase **Pro** (backups diários) e considere o extra **Point-in-Time Recovery**. Os snapshots do disco do Render são diários (confira nas configurações do disco). Faça um **teste de restauração** uma vez ([`database/README.md`](../database/README.md)). Guarde `ENCRYPTION_KEY` e `PASSWORD_PEPPER` em dois lugares seguros.
- [ ] **Monitoramento.** Crie um monitor grátis (UptimeRobot, Better Stack...) em `https://app.seu-dominio.com/readyz` que avise por e-mail/SMS quando não for 200. Ligue as notificações de falha do Render (Account Settings > Notifications).
- [ ] **Logs.** O Render guarda logs recentes; para retenção maior e busca adicione um **Log Stream** (Render Workspace Settings > Log Streams: Better Stack, Datadog, Papertrail...). Os logs não contêm senhas, códigos, tokens nem e-mails completos.
- [ ] **KYC e repasses.** As verificações de identidade e as contas de repasse são revisadas no **painel interno** (`/admin`, [`admin.md`](admin.md)): crie os administradores, defina `ADMIN_ALLOWED_IPS`, combine quem revisa e com quais critérios. Os repasses em si continuam só no razão: decida como vai movimentar dinheiro de verdade antes de ligar o modo real (`docs/security.md` seção 11 item 8).
- [ ] **Aprovação do processador de cartões** para o modo real (Connect ou equivalente), depois as chaves `STRIPE_LIVE_*` e o webhook real.
- [ ] **Planos pagos** no Render (Starter ou maior) e no Supabase (Pro). Planos grátis dormem, pausam e não têm backups.
- [ ] **Itens de segurança ainda em aberto** em `docs/security.md` seção 11 (verificação de senhas vazadas, teste de invasão, armazenamento de objetos para uploads, ...). Leia essa lista e decida.
- [ ] **Autenticação em dois fatores em toda conta** que alcança GitHub, Render, Supabase, Stripe, o provedor de e-mail e o registrador de domínio.

**Trocando segredos** (faça periodicamente e imediatamente após suspeita de vazamento):

| Segredo                             | Como                                                                                                                                                           |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Senha SMTP / API key                | Crie uma nova no provedor, ponha no `SMTP_PASS` do Render (e `SMTP_USER` se mudar), espere o deploy e o `"mail":"ok"`, depois apague a antiga.                 |
| Senha do banco (app)                | SQL Editor do Supabase: `ALTER ROLE cashew_app WITH PASSWORD 'nova-senha-longa';` e atualize o `DATABASE_URL` no Render na hora (um minuto de erros é normal). |
| Chaves / webhook Stripe             | Gere novas na Stripe e atualize as variáveis no Render juntas.                                                                                                 |
| `ENCRYPTION_KEY`, `PASSWORD_PEPPER` | **Não basta substituir.** Siga o roteiro em [`security.md`](security.md) seção 9 (re-criptografia / redefinição forçada de senhas).                            |

**Se algo der errado (noções de incidente):** (1) mantenha a calma e anote a hora e o que você vê; (2) para parar o tráfego, Render > **Suspend Service**; (3) troque o segredo que pode ter vazado
(tabela acima) e desconecte todo mundo (veja `security.md` seção 9); (4) leia os **Logs** e o log de auditoria para entender o que aconteceu; (5) houve dados pessoais? Na UE normalmente é preciso avisar a autoridade de proteção de dados
em até **72 horas** e as pessoas afetadas sem demora (consulte seu advogado); (6) depois da correção, registre o que aconteceu e o que muda.

---

## 10. Solução de problemas

**O serviço não iniciou.** Render > **Logs**. O app imprime todos os problemas de configuração de uma vez, nunca o valor de um segredo.

| Você vê                                                                                      | Significa / faça isto                                                                                                                          |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `Invalid environment configuration:` + uma lista `• NOME: ...`                               | Corrija cada variável listada em Render > Environment e Save. A lista diz o que está errado (faltando, sem `https://`, valor de exemplo, ...). |
| `DATABASE_URL: must connect as the least-privilege role cashew_app ...`                      | Você usou o usuário `postgres`. Use `cashew_app.<código-do-projeto>` (passo 2.4).                                                              |
| `DATABASE_URL: ... direct (IPv6-only) Supabase host ...`                                     | Use a string do **pooler** (`aws-0-...pooler.supabase.com`, porta 6543), não "Direct connection".                                              |
| `The database schema is not up to date`                                                      | Rode `database/schema.sql` no SQL Editor do Supabase (passo 2.3).                                                                              |
| `Cash.ew could not start: ... password authentication failed` / `ECONNREFUSED` / `ENOTFOUND` | Senha/host errado no `DATABASE_URL`. Confira o usuário (`cashew_app.<código>`), a senha (sem caracteres especiais), `?sslmode=require`.        |
| `The web app was not found`                                                                  | O build não gerou `frontend/dist`: abra o log do **build** (Events > o deploy que falhou) e leia o primeiro erro.                              |
| `MAIL_DRIVER: must be smtp in production`, `SMTP_HOST: required ...`                         | Faltam os valores do passo 6 no Render.                                                                                                        |
| Build: `vite: not found` / `tsup: not found`                                                 | O `buildCommand` deve manter `npm ci --include=dev` (o Render define NODE_ENV=production, o que pula as ferramentas de build caso contrário).  |
| Build encerrado / sem memória                                                                | Escolha temporariamente um plano maior para o build, ou tente de novo; depois volte.                                                           |

**O `/readyz` dá 503.** O JSON mostra qual verificação: `database: fail` (connection string), `migrations: pending` (rode `schema.sql`), `mail: failing` (SMTP). O Render mantém a versão anterior rodando até a nova ficar pronta, então um deploy ruim não derruba o site.

**O e-mail com o código de cadastro não chega.**

1. O `/readyz` deve dizer `"mail":"ok"`. Se `failing`: confira `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`; os Logs dizem `auth` (credenciais erradas), `tls` (porta/`SMTP_SECURE` errados), `connect`/`dns` (host errado).
2. Procure nos Logs por `mail sent` (entregue ao provedor) ou `mail delivery failed` com uma categoria.
3. O provedor aceitou mas não está na caixa de entrada: veja o **Spam**, depois o registro de atividade do provedor, depois SPF/DKIM/DMARC (passo 6). Contas SES novas no sandbox só enviam a endereços verificados. Contas Postmark novas precisam ser aprovadas.
4. O `MAIL_FROM` deve ser um endereço no domínio **verificado**.

**Consigo me cadastrar, mas o login não fica / "origin not allowed" / sou deslogada na hora.**

- O `APP_ORIGIN` deve ser **exatamente** o endereço da barra do navegador: `https://`, mesmo host (`app.` vs `www.`), sem barra no final, sem porta. Corrija em Environment.
- Os cookies exigem HTTPS; use o endereço `https://`. Não abra o site por um link `http://`.

**502 / "Bad Gateway" / "Service unavailable".** O serviço está iniciando (espere um minuto), caiu (Logs) ou está no **plano grátis e dormindo** (a primeira requisição o acorda, ~1 minuto). Nunca defina `PORT` você mesma e mantenha `HOST=0.0.0.0` (ambos já estão certos no `render.yaml`).

**Todo mundo recebe "Too many requests".** O `TRUST_PROXY` está baixo demais: todos os visitantes parecem um único IP. Refaça o passo 4.5.

**Os documentos enviados sumiram depois de um deploy.** O serviço não tem disco persistente (plano grátis) ou o `UPLOAD_DIR` não está no disco. No Starter com o disco do `render.yaml`, `UPLOAD_DIR=/var/data/uploads` sobrevive aos deploys.

---

## Mudando de região depois

O serviço roda na região **Virginia** do Render porque o projeto Supabase está na AWS `us-east-1` (N. Virginia): a API faz várias idas ao banco por requisição, então manter os dois na mesma área importa.
Clientes na Europa sentem cerca de **90-100 ms** a mais de latência de rede por requisição (a página é cacheada; o que se sente são as chamadas da API). Para aproximar da Europa depois:
crie um novo projeto Supabase na região da UE (rode `database/app-role.sql` e `database/schema.sql` nele), copie os dados com `pg_dump` / `pg_restore` (`database/README.md`, "Backup and restore"),
troque `region:` no `render.yaml` (a região de um serviço existente no Render não pode ser mudada: crie o serviço de novo e leve o conteúdo do disco) e aponte `DATABASE_URL` para o novo host do pooler.
A referência do projeto e o host do pooler nunca são escritos em arquivos deste repositório: são variáveis de ambiente configuradas no Render.

## Rodando em outro lugar (Docker, Fly.io, Railway, seu próprio servidor)

O repositório contém um `Dockerfile` (multi-stage, usuário sem privilégios, health check) que roda o mesmo serviço único em qualquer hospedagem de contêineres.

```bash
docker build -t cashew .
docker run --init -p 10000:10000 --env-file prod.env -v cashew-data:/var/data cashew
```

O `prod.env` tem as mesmas variáveis do `render.yaml` (veja `backend/.env.example`); nunca coloque no git. Observações: defina `TRUST_PROXY` com o número de proxies na frente do contêiner (Fly.io: `1`, Railway: `1`; confira a documentação deles),
monte um volume persistente em `/var/data` (uploads criptografados), use `/healthz` para a saúde do contêiner e `/readyz` para o balanceador, dê 10-30 segundos para o desligamento (o app drena as requisições no `SIGTERM`).
Rode só atrás de HTTPS. O banco continua sendo o Supabase (use o endereço do pooler) e o e-mail continua SMTP.

---

## Como isto foi verificado e o que não é coberto

- `npm run build` mais `npm run smoke:prod` iniciam o **servidor compilado em modo de produção** (mailer SMTP real contra um servidor de e-mail falso local, Postgres com TLS, um proxy HTTPS na frente como o do Render) e conduzem o Chrome pelo cadastro com o código recebido por e-mail, login, painel, todas as abas de Developers, um pagamento sandbox e saída, falhando em qualquer violação de Content-Security-Policy ou erro de console. O mesmo roda no GitHub Actions (`deploy-check`).
- Não coberto por verificações automáticas: as contas reais do Render, Supabase, provedor de e-mail e Stripe (precisam das suas credenciais), os campos de cartão hospedados da Stripe (carregam dos servidores da Stripe) e a entregabilidade real de e-mail (o passo 6 testa).

> **Campanhas e cota de e-mail.** O provedor de e-mail limita quantas mensagens você pode enviar (Resend grátis: cerca de 100 por dia, e só para o dono da conta até verificar um domínio de envio). As campanhas de e-mail ([marketing.md](marketing.md)) precisam de um domínio verificado e de um limite diário abaixo da sua cota (Marketing › Sending limits).
