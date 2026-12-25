# facin estúdio

Agenda e painel para estúdios (pilates, yoga, funcional): aulas com vagas,
professores, alunos, pacotes, assinaturas, produtos, caixa, lembretes por
WhatsApp e retenção. Hono no Cloudflare Workers + D1 + Preact, vários
estúdios no mesmo banco (um `tenant_id` por estúdio).

O antigo "Studio OS" (Express + SQLite + EJS, Docker) que vivia neste
repositório não era usado pelo Worker e foi apagado.

## Desenvolvimento

```sh
npm ci
npm test          # node --test nos src/**/*.test.ts, com SQLite em memória
npm run build     # vite build -> dist/ (servido pelo Worker via [assets])
npx wrangler dev  # Worker local
```

- Worker: `src/server/index.ts` (`main` do `wrangler.toml`).
- Banco novo: `src/server/schema.sql`. Banco existente: os arquivos de
  `src/server/migrations/`, em ordem.
- `src/server/core/` é o núcleo comum dos apps facin (cripto, limite,
  Google, Pix, thelinkpays). Não edite aqui: ele vem da barbearia por
  `scripts/sincronizar-core.mjs`, e `core/core.test.ts` falha se divergir.

## Segurança

O que o Worker garante hoje:

- **Painel só com o token do próprio estúdio.** Toda rota do dono exige um
  token assinado com o segredo do estúdio (`owner_auth.jwt_secret`) e com o
  mesmo tenant do pedido. Não existe mais modo piloto aberto, Cloudflare
  Access nem PIN/segredo global por variável (`FACIN_OWNER_PIN`,
  `FACIN_JWT_SECRET`, `CF_ACCESS_*`).
- **PIN.** `/api/owner/setup` sem login só cria o primeiro PIN do piloto
  `default` numa instalação nova; para qualquer outro estúdio, 404. Um
  estúdio cadastrado cria o PIN já logado na conta, uma vez só.
- **Google.** O ID token é conferido no Google (assinatura, `aud`, `iss`,
  validade, e-mail verificado). Sem `GOOGLE_CLIENT_ID`, o login com Google
  responde 503. A conta é achada só pelo `google_sub`: um e-mail que já tem
  conta com senha e não tem esse Google responde 409 (entre com a senha).
- **Tentativas.** Contadas antes de conferir, numa instrução só (pedidos em
  paralelo não furam): 5 tentativas de PIN por estúdio ou de senha por
  e-mail (20 por IP) em 15 minutos bloqueiam, e cada bloqueio seguido dobra
  (até 24 h); no máximo 5 cadastros por IP por hora. PIN e senha usam
  PBKDF2; o hash antigo é trocado no próximo login certo.
- **Isolamento.** Ids do corpo (aula, professor, aluno, pacote, produto) são
  conferidos no estúdio do pedido, e todo JOIN compara o `tenant_id`.
- **Rotas públicas.** Estúdio que não existe responde 404. Reservar: até 10
  por hora por IP e estúdio. Ver, cancelar e remarcar pedem o código do
  agendamento e o telefone juntos (até 10 tentativas em 15 minutos por IP)
  e devolvem só data, hora, aula, professor e situação. A reserva pública
  não muda o nome de um aluno que já existe e não gasta pacote nem
  assinatura: o dono aplica o crédito no painel ("Usar pacote ou
  assinatura do aluno").
- **Plano.** O dono não marca o plano pago; ele vem do thelinkpays ou do
  suporte (`/api/suporte/plano`, com `FACIN_SUPORTE_TOKEN`).
- **Pix e nome por estúdio.** Cada estúdio cadastra a própria chave Pix em
  Configurações. `FACIN_PIX_*` e `FACIN_SHOP_NAME` só valem para o piloto
  `default`.
- **Códigos AGD-N** vêm de um contador atômico do D1, sem repetir.
- **Endereço (slug)** troca uma vez só e antes do plano pago (conferido no
  thelinkpays na hora), levando todas as tabelas do estúdio numa transação.
  O endereço novo tem de estar livre em todas as tabelas, inclusive de
  estúdio antigo sem linha em `tenants` (senão 409; nada é apagado). O
  endereço antigo fica reservado e a vitrine antiga avisa o novo.

Migração a aplicar no D1 existente, antes do deploy:

```sh
wrangler d1 execute db-estudio --remote --file=src/server/migrations/006-seguranca.sql
```

Segredos do Worker (`wrangler secret put`): `THELINKPAYS_SECRET`,
`GOOGLE_CLIENT_ID` (opcional) e `FACIN_SUPORTE_TOKEN` (opcional).

## Licença

MIT

## Plano pago pelo thelinkpays

O plano pago deste app é vendido como assinatura no [thelinkpays](https://thelinkpays.com).
O app conta o uso no plano grátis e, quando o dono quer mais, o botão
"Assinar o plano pago" abre o checkout no thelinkpays. Ao voltar, o app
confere o plano e libera o pago.

- `THELINKPAYS_URL` fica em `wrangler.toml` (`[vars]`).
- `THELINKPAYS_SECRET` (chave `tlp_sk_…`) é segredo do Worker: no painel da
  Cloudflare, em Settings › Variables and secrets, tipo Secret. A chave sai do
  Studio do thelinkpays, em Apps, e aparece uma vez só.
- Sem a chave, o app segue como antes (ativação manual pelo suporte).
- Publicação: cada merge no branch principal publica pelo Workers Builds.
