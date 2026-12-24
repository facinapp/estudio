# facin.app · estudio

Aulas, alunos, pacotes e agenda para estúdios (pilates, yoga, dança). Um dos 20 apps da facin, vendido por assinatura no thelinkpays. Worker `facin-estudio`, D1 `db-estudio`. O `wrangler.toml` não declara rota nem domínio: o endereço de produção não se confere por este repositório.

## Comandos

```bash
npm ci
npm test         # node --test com SQLite em memória; 71 testes em ~2 s
npm run build    # vite build, gera dist/
```

Não existe lint nem typecheck: `npx tsc --noEmit` falha no código atual (215 erros: imports com `.ts` e erros de tipo reais), então não serve de verificação. A prova de que uma mudança funciona é `npm test` e `npm run build` passando. O CI (`.github/workflows/ci.yml`) roda só `npm ci` e `npm test` em todo PR; o build não é coberto, rode à mão.

## Mapa

O código vivo é o Worker: `wrangler.toml` aponta `main` para `src/server/index.ts` e serve `dist/`; o `package.json` só tem hono, preact e tailwind; `npm test` só executa `src/**/*.test.ts`.

- `src/server/index.ts`: monta o app Hono e a guarda de `/api/*`. A lista `ABERTO` e o prefixo `/api/public/` são as únicas rotas de API sem login.
- `src/server/routes/`: uma rota por área (`public`, `owner`, `auth`, `plano`, `settings`, `thelinkpays`...). `plano.ts` também guarda `POST /api/suporte/plano`.
- `src/server/lib/`: regras de negócio. `tenancy.ts` resolve o estúdio do pedido, `auth.ts` valida o dono, `bookings.ts` e `create-booking.ts` são a agenda, `plano*.ts` e `thelinkpays*.ts` cuidam do plano e dos limites.
- `src/server/schema.sql`: o schema inteiro. Os testes sobem este arquivo num SQLite em memória (`makeTestDb()` em `test-db.ts`).
- `src/server/migrations/`: SQL numerado para bancos que já existem, aplicado à mão com `wrangler d1 execute db-estudio --remote --file=...`.
- `src/client/`: painel em Preact e Tailwind 4. `src/client/public/` são as telas sem login (landing, vitrine, agendar).
- `src/shared/`: código usado pelos dois lados.

**Código morto, não mexa nem use como referência:** sobra do molde "Studio OS" (Express), que também é um app de estúdio e confunde fácil com este. `src/app.js`, `src/server.js`, `src/routes/`, `src/services/`, `src/db/`, `src/lib/*.js`, `views/`, `test/`, `scripts/`, `Dockerfile`, `docker-compose.yml`, `.env.example`, `SPEC.md` e quase todo o `README.md` (só a última seção fala deste app). Express e better-sqlite3 não estão no `package.json` nem no lockfile. Exceção: `public/` (htmx, pico, `sw.js`, manifest do Studio OS) é copiada pelo Vite para `dist/` e portanto vai ao ar.

## Regras que não podem quebrar

1. **Toda query filtra `tenant_id`.** Cada estúdio é um tenant dentro do mesmo D1. Um id que chega no corpo ou na URL (`aluno_id`, `professor_id`, `aula_id`, `pacote_id`...) é conferido contra o tenant antes de usar, e todo JOIN repete o filtro.
   Estado atual: os JOINs de `BOOKING_SELECT` (`lib/bookings.ts:75-77`, `:124`) não repetem `tenant_id`; com JWT do Access o tenant vem de `?tenant=` ou `x-facin-tenant` (`lib/auth.ts:207`, `:247`); o contador `AGD-N` é global, não por estúdio (`lib/identifiers.ts:16`).
2. **Sem credencial válida, `/api/*` responde 401.** Não existe modo aberto. Rota nova nasce protegida; só entra em `ABERTO` ou em `/api/public/` com motivo escrito no PR.
   Estado atual: ainda existe modo piloto: sem Access configurado e sem PIN, o pedido sem token entra como dono (`lib/auth.ts:212-218`, `:252-255`). `/api/owner/setup` está em `ABERTO` (`index.ts:47`) e cria o PIN de qualquer tenant sem PIN (`routes/owner.ts:38`). `/api/auth/google` aceita o id_token sem verificar assinatura (`routes/auth.ts:40`, `:130`). PIN e senha usam um SHA-256 salgado (`lib/owner-crypto.ts:48`) e não há limite de tentativas.
3. **Rota pública não devolve dado pessoal só com o telefone** e não dispara chamada ao thelinkpays.
   Estado atual: `/api/public/meus-agendamentos` devolve os agendamentos do aluno (nome, aulas, valores) só com o telefone (`routes/public.ts:225`). Nenhuma rota pública chama o thelinkpays.
4. **O plano só muda pelo thelinkpays ou pelo suporte** (`POST /api/suporte/plano` com `FACIN_SUPORTE_TOKEN`). O dono não se promove sozinho.
   Estado atual: a troca de endereço em `/api/auth/slug` não leva `tenant_plano` nem `uso_mensal` (`routes/auth.ts:185`): o plano fica preso ao slug antigo e quem ocupar esse slug depois o herda.
5. **Segredos nunca entram no git**: `THELINKPAYS_SECRET`, `FACIN_JWT_SECRET`, `FACIN_SUPORTE_TOKEN`, `FACIN_OWNER_PIN` e PINs são secrets do Worker. `wrangler.toml` só leva vars públicas.

Mudança que encosta em auth, tenancy, cobrança ou rota pública vem com teste que prova a regra (por exemplo, o estúdio B tentando ler o estúdio A e recebendo 404 ou 401). Não escreva código novo que dependa do modo piloto.

## Testes

Não há `makeClient`. Cada arquivo de teste tem um `setup()` local que chama `makeTestDb()` e `createApp()` e devolve `req(path, init, headers)`; o banco vai em `env.DB`. Tenant e token vão nos headers (`x-facin-tenant`, `authorization`). Passar `CF_ACCESS_TEAM_DOMAIN` e `CF_ACCESS_AUD` no env liga o modo estrito. Os testes ficam em `src/**/*.test.ts`.

## Entrega

- Branch padrão: `main`. O README diz que **cada merge nela publica pelo Workers Builds** (configuração da Cloudflare, não conferível daqui). Por isso o trabalho termina em PR aberto com CI verde; merge e deploy são do Tales.
- Nunca rodar `wrangler deploy`, `wrangler d1 execute --remote` nem `wrangler secret` sem pedido explícito.
- Mudança de schema: `schema.sql` sozinho não altera o D1 de produção, que já tem dados. Inclua a migração em `src/server/migrations/` e diga no PR qual comando o Tales precisa rodar.
- Faça o que foi pedido. Não corrija, otimize nem estenda nada fora do pedido, a menos que o pedido não funcione sem isso; o que encontrar pelo caminho vai como nota no PR.
- Antes de dizer que terminou, rode `npm test` e `npm run build` e relate o resultado real.

## Os outros 19 apps

Os repositórios `facinapp/*` nasceram do mesmo molde e repetem `lib/auth.ts`, `lib/tenancy.ts`, `lib/owner-crypto.ts` e a camada do thelinkpays. Uma correção nesses arquivos quase sempre vale para os outros, então avise no PR quando for o caso em vez de corrigir só aqui em silêncio.
