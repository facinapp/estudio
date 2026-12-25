/**
 * Auth de tenants — cadastro de estúdios, login e Google (Fase 3).
 *
 * Fluxos:
 *   - POST /api/auth/cadastro: cria a conta do estúdio (e-mail + senha),
 *     o tenant com slug único e o seed próprio. Devolve token + tenant.
 *   - POST /api/auth/login: e-mail + senha -> token + tenant.
 *   - POST /api/auth/google: id_token do Google (GIS), conferido no Google
 *     (core/google.ts: assinatura, aud, iss, exp, e-mail verificado) ->
 *     conta só por google_sub E com o mesmo e-mail da conta (um google_sub
 *     plantado pelo código antigo não abre a conta de outro e-mail: 409);
 *     e-mail que já tem conta sem esse Google dá 409 (entre com a senha).
 *     Cria o tenant quando é a primeira vez.
 *     Sem GOOGLE_CLIENT_ID, 503.
 *   - POST /api/auth/slug: troca o endereço do tenant uma vez só, antes do
 *     plano pago, movendo TODAS as tabelas do tenant.
 *
 * Saíram as rotas do Cloudflare Access (/api/auth/access/*) e a
 * /api/auth/tenants, que criava estúdio para qualquer e-mail e devolvia o
 * tenant de uma conta existente.
 *
 * Limites (core/limite.ts, `tentar`, que conta antes de conferir): login
 * com 5 tentativas por e-mail ou 20 por IP em 15 min bloqueia, e cada
 * bloqueio seguido dobra; cadastro (e-mail ou Google) no máximo 5 por IP
 * por hora.
 *
 * O token é SEMPRE um JWT HMAC assinado com o jwt_secret da linha
 * owner_auth do tenant. O cadastro só cria estúdio num endereço livre em
 * todas as tabelas (lib/endereco.ts), então nunca recebe o segredo de um
 * estúdio que já existe. Não há segredo derivado do e-mail.
 */
import { Hono } from "hono";
import { batch, get, run } from "../db.ts";
import { tenantId, slugifyTenant, isValidTenantSlug, DEFAULT_TENANT } from "../lib/tenancy.ts";
import { signOwnerToken, hashPin, verifyPin, hashLegado } from "../core/cripto.ts";
import { verificarIdTokenGoogle } from "../core/google.ts";
import {
  LIMITE_CONTA, LIMITE_IP, LIMITE_CADASTRO, ipDoPedido, tentar, devolverTentativa,
  limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { ensureOwnerAuthRow, requireOwner } from "../lib/auth.ts";
import { getPlano } from "../lib/plano.ts";
import { planoThelinkpays, thelinkpaysLigado } from "../lib/thelinkpays.ts";
import { TABELAS_DO_TENANT, PREFIXO_MOVIDO, situacaoDoEndereco } from "../lib/endereco.ts";
import { seedTenant } from "../seed.ts";
import { getSettings, saveSettings, defaultSettings, nomeDaLoja } from "../lib/settings.ts";

export const authRoutes = new Hono();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function issueToken(tenant: string): Promise<string> {
  const secret = await ensureOwnerAuthRow(tenant);
  return signOwnerToken(secret, tenant, 24 * 60 * 60);
}

/**
 * Cria um estúdio NOVO para o e-mail. O endereço sai do nome do estúdio; se
 * ele já estiver em uso em qualquer tabela (inclusive estúdio antigo sem
 * linha em `tenants`), vira `<nome>-2`, `<nome>-3`... Nunca reaproveita a
 * linha `owner_auth` (nem o segredo do token) de outro estúdio.
 */
async function criarEstudioParaEmail(
  email: string, nomeEstudio: string, googleSub?: string,
): Promise<string> {
  let slug = slugifyTenant(nomeEstudio) || slugifyTenant(email.split("@")[0]);
  if (!isValidTenantSlug(slug)) slug = `estudio-${Date.now().toString(36)}`;
  let candidate = slug;
  let n = 2;
  for (;;) {
    if ((await situacaoDoEndereco(candidate)) === "livre") {
      // INSERT OR IGNORE: dois cadastros ao mesmo tempo com o mesmo nome não
      // ficam com o mesmo endereço; quem perde tenta o próximo.
      const res = await run("INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES (?, ?, '')", [candidate, nomeEstudio]);
      if (res.changes) break;
    }
    candidate = `${slug}-${n++}`;
  }
  await run(
    "INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub) VALUES (?, ?, ?, '', ?)",
    [candidate, email, nomeEstudio, googleSub ?? ""],
  );
  await ensureOwnerAuthRow(candidate);
  await seedTenant(candidate, nomeEstudio);
  const settings = defaultSettings();
  settings.nome = nomeEstudio;
  await saveSettings(candidate, settings);
  return candidate;
}

authRoutes.post("/api/auth/cadastro", async (c) => {
  // Conta a tentativa antes de tudo (numa instrução só): rajada em paralelo
  // não passa do limite. Erro de digitação no formulário devolve a tentativa.
  const chaveIp = `comecar:${ipDoPedido(c)}`;
  const espera = await tentar([[chaveIp, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const body = await c.req.json().catch(() => null) as {
    email?: string; senha?: string; nome?: string; nome_estudio?: string;
  } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  const nomeEstudio = String(body?.nome_estudio ?? body?.nome ?? "").trim();
  let invalido = "";
  if (!EMAIL_RE.test(email)) invalido = "E-mail inválido.";
  else if (senha.length < 6) invalido = "A senha precisa de pelo menos 6 caracteres.";
  else if (nomeEstudio.length < 2) invalido = "Informe o nome do estúdio.";
  if (invalido) {
    await devolverTentativa(chaveIp);
    return c.json({ error: invalido }, 400);
  }
  const dupe = await get<{ email: string }>(
    "SELECT email FROM tenant_contas WHERE email = ?", [email],
  );
  if (dupe) return c.json({ error: "Este e-mail já tem conta." }, 409);
  const senhaHash = await hashPin(senha);
  const tenant = await criarEstudioParaEmail(email, nomeEstudio);
  await run("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?", [senhaHash, email]);
  const token = await issueToken(tenant);
  return c.json({ ok: true, token, tenant }, 201);
});

authRoutes.post("/api/auth/login", async (c) => {
  const body = await c.req.json().catch(() => null) as { email?: string; senha?: string } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  if (!EMAIL_RE.test(email) || !senha) return c.json({ error: "E-mail ou senha inválidos." }, 400);
  // Conta ANTES de conferir: 30 senhas em paralelo não passam do limite.
  const chaveConta = `senha:${email}`;
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const conta = await get<{ tenant_id: string; senha_hash: string }>(
    "SELECT tenant_id, senha_hash FROM tenant_contas WHERE email = ?", [email],
  );
  if (!conta || !conta.senha_hash || !(await verifyPin(senha, conta.senha_hash))) {
    return c.json({ error: "E-mail ou senha incorretos." }, 401);
  }
  await limparTentativas(chaveConta);
  if (hashLegado(conta.senha_hash)) {
    await run("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?", [await hashPin(senha), email]);
  }
  const token = await issueToken(conta.tenant_id);
  return c.json({ ok: true, token, tenant: conta.tenant_id });
});

authRoutes.post("/api/auth/google", async (c) => {
  const clientId = (c.env as Record<string, unknown> | undefined)?.GOOGLE_CLIENT_ID;
  if (typeof clientId !== "string" || !clientId) {
    return c.json({ error: "O login com Google ainda não foi configurado — entre com e-mail e senha." }, 503);
  }
  const body = await c.req.json().catch(() => null) as { id_token?: string; nome_estudio?: string } | null;
  const claims = await verificarIdTokenGoogle(clientId, String(body?.id_token ?? ""));
  if (claims) claims.email = claims.email.toLowerCase();
  if (!claims) return c.json({ error: "Não consegui confirmar sua conta Google — tente de novo." }, 401);
  // Entra só a conta ligada a ESTE Google (google_sub). O e-mail sozinho não
  // basta: o cadastro não confirma e-mail, então qualquer um pode ter criado
  // uma conta com o e-mail de outra pessoa e esperar ela entrar pelo Google.
  const conta = await get<{ tenant_id: string; email: string }>(
    "SELECT tenant_id, email FROM tenant_contas WHERE google_sub = ? AND google_sub <> ''", [claims.sub],
  );
  if (conta) {
    // O código antigo gravava o `sub` de um token sem assinatura em qualquer
    // conta: um id plantado antes do deploy não pode abrir a conta de outra
    // pessoa. O e-mail confirmado pelo Google tem de ser o da conta.
    if (String(conta.email ?? "").trim().toLowerCase() !== claims.email) {
      return c.json({ error: "Esta conta Google não é a do estúdio. Entre com e-mail e senha ou fale com o suporte." }, 409);
    }
    const token = await issueToken(conta.tenant_id);
    return c.json({ ok: true, token, tenant: conta.tenant_id });
  }
  const porEmail = await get<{ tenant_id: string; senha_hash: string; google_sub: string | null }>(
    "SELECT tenant_id, senha_hash, google_sub FROM tenant_contas WHERE email = ?", [claims.email],
  );
  // Conta só Google (sem senha) cujo google_sub foi limpo depois do deploy
  // (roteiro de produção): o Google confirmou este e-mail, liga de novo.
  // Conta com senha nunca liga por aqui (pré-cadastro com e-mail alheio).
  if (porEmail && !porEmail.senha_hash && !porEmail.google_sub) {
    const ligou = await run(
      "UPDATE tenant_contas SET google_sub = ? WHERE email = ? AND senha_hash = '' AND COALESCE(google_sub, '') = ''",
      [claims.sub, claims.email],
    );
    if (ligou.changes) {
      const token = await issueToken(porEmail.tenant_id);
      return c.json({ ok: true, token, tenant: porEmail.tenant_id });
    }
  }
  if (porEmail) {
    return c.json({ error: "Este e-mail já tem conta com senha. Entre com e-mail e senha." }, 409);
  }
  // Primeira entrada pelo Google cria o estúdio: conta como cadastro.
  const chaveIp = `comecar:${ipDoPedido(c)}`;
  const espera = await tentar([[chaveIp, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const nomeEstudio = String(body?.nome_estudio ?? claims.nome ?? "").trim() || "Meu estúdio";
  const tenant = await criarEstudioParaEmail(claims.email, nomeEstudio, claims.sub);
  const token = await issueToken(tenant);
  return c.json({ ok: true, token, tenant, created: true }, 201);
});

/**
 * Troca o endereço (slug) do estúdio. Uma vez só, e antes do plano pago:
 * depois disso o endereço já está em cartão, anúncio e na conta do
 * thelinkpays (que é o tenant_id), e quem troca é o suporte. Move TODAS as
 * tabelas do tenant, inclusive plano, uso do mês e configurações, numa
 * transação só.
 *
 * O endereço novo tem de estar livre em TODAS as tabelas: um estúdio antigo
 * sem linha em `tenants` continua sendo de alguém, e a troca nunca apaga
 * nem funde dados dele (409). A única linha apagada é a de plano grátis que
 * a vitrine cria sozinha para um endereço sem estúdio.
 *
 * O endereço antigo fica reservado (linha em `tenants` sem dono, marcada
 * `movido:<novo>`): ninguém se cadastra com ele para receber os alunos do
 * link antigo, nem herda a conta do thelinkpays.
 */
authRoutes.post("/api/auth/slug", async (c) => {
  const owner = await requireOwner(c as never);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const tenant = owner.tenant;
  const body = await c.req.json().catch(() => null) as { slug?: string } | null;
  const slug = String(body?.slug ?? "").trim().toLowerCase();
  if (!isValidTenantSlug(slug)) return c.json({ error: "Slug inválido. Use letras minúsculas, números e hífen." }, 400);
  if (slug === tenant) return c.json({ error: "Este já é o endereço do estúdio." }, 400);
  // O piloto `default` sempre responde na vitrine (lib/endereco.ts): trocando,
  // ele seguiria no ar sem dono. Fica com o suporte.
  if (tenant === DEFAULT_TENANT) {
    return c.json({ error: "O endereço do estúdio piloto não muda por aqui. Fale com o suporte." }, 403);
  }
  const atual = await get<{ slug_trocado_em: string }>(
    "SELECT slug_trocado_em FROM tenants WHERE tenant_id = ?", [tenant],
  );
  if (!atual || atual.slug_trocado_em) {
    return c.json({ error: "O endereço já foi trocado uma vez. Para trocar de novo, fale com o suporte." }, 403);
  }
  // O plano local só vira pago quando o dono abre a tela do plano. Antes de
  // trocar, pergunta ao thelinkpays: quem acabou de pagar não troca, e sem
  // resposta não dá para saber.
  if (thelinkpaysLigado()) {
    const remoto = await planoThelinkpays(tenant);
    if (!remoto) return c.json({ error: "Não consegui conferir o plano agora. Tente de novo em alguns minutos." }, 503);
    if (remoto.plan === "paid") {
      return c.json({ error: "Com o plano pago ativo, a troca de endereço é feita pelo suporte." }, 403);
    }
  }
  if ((await getPlano(tenant)).plano === "pago") {
    return c.json({ error: "Com o plano pago ativo, a troca de endereço é feita pelo suporte." }, 403);
  }
  const situacao = await situacaoDoEndereco(slug);
  if (situacao === "ocupado") return c.json({ error: "Este endereço já está em uso." }, 409);
  const passos: Array<{ sql: string; params: unknown[] }> = [];
  if (situacao === "solto") {
    passos.push({ sql: "DELETE FROM tenant_plano WHERE tenant_id = ? AND plano <> 'pago'", params: [slug] });
  }
  // `AND slug_trocado_em = ''`: numa segunda troca simultânea do mesmo dono,
  // a linha do endereço antigo já é a de reserva; o UPDATE não pega nada, o
  // INSERT da reserva no fim bate na chave e o batch inteiro volta (409).
  passos.push({
    sql: "UPDATE tenants SET tenant_id = ?, slug_trocado_em = datetime('now') WHERE tenant_id = ? AND slug_trocado_em = ''",
    params: [slug, tenant],
  });
  for (const table of TABELAS_DO_TENANT) {
    passos.push({ sql: `UPDATE ${table} SET tenant_id = ? WHERE tenant_id = ?`, params: [slug, tenant] });
  }
  passos.push({
    sql: "INSERT INTO tenants (tenant_id, nome, whatsapp, slug_trocado_em) VALUES (?, '', '', ?)",
    params: [tenant, `${PREFIXO_MOVIDO}${slug}`],
  });
  try {
    await batch(passos);
  } catch {
    // Outro estúdio pegou o endereço no mesmo instante: nada foi mudado.
    return c.json({ error: "Este endereço já está em uso." }, 409);
  }
  const token = await issueToken(slug);
  return c.json({ ok: true, tenant: slug, token });
});

authRoutes.get("/api/auth/me", async (c) => {
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json({ tenant, shopName: await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined) });
});
