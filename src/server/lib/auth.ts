/**
 * Auth do dono — token por tenant, segredo guardado no D1 (`owner_auth`).
 *
 * Cada tenant tem uma linha em `owner_auth` com o segredo que assina o token
 * dele e, quando o dono usa PIN, o hash do PIN (PBKDF2, core/cripto.ts).
 * Contas de e-mail/senha ou Google têm a linha com `pin_hash` vazio.
 *
 * Não existe modo aberto: sem token válido do próprio tenant, as rotas do
 * dono respondem 401, mesmo que o estúdio ainda não tenha PIN. Também não
 * existe mais Cloudflare Access nem PIN/segredo global por variável de
 * ambiente (FACIN_OWNER_PIN/FACIN_JWT_SECRET): um PIN do Worker valeria para
 * todos os estúdios, e o Access aceitava o tenant de qualquer header.
 *
 * O token só vale se foi assinado com o `jwt_secret` do tenant que ele traz
 * no claim. Quando o pedido nomeia um tenant (?tenant= ou x-facin-tenant),
 * ele precisa ser o mesmo do claim; sem tenant explícito, vale o do claim
 * (o painel funciona logo depois do cadastro, com FACIN_TENANT_ID=default).
 */
import { get, run } from "../db.ts";
import { signOwnerToken, verifyOwnerToken, hashPin, verifyPin, hashLegado, isValidPin, isValidPinNovo, generateJwtSecret } from "../core/cripto.ts";
import { DEFAULT_TENANT } from "./tenancy.ts";

export interface OwnerClaims {
  tenant: string;
  iss?: string;
}

export { isValidPin, isValidPinNovo };

interface OwnerAuthRow {
  pin_hash: string;
  jwt_secret: string;
}

type Ctx = {
  env?: Record<string, unknown>;
  req?: { header?: (name: string) => string | undefined; query?: (name: string) => string | undefined | null };
  set?: (key: string, value: unknown) => void;
};

const TENANT_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

async function getOwnerAuth(tenant: string): Promise<OwnerAuthRow | null> {
  const row = await get<OwnerAuthRow>(
    "SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  return row ?? null;
}

/**
 * Garante a linha owner_auth do tenant com um jwt_secret persistido.
 * pin_hash vazio = conta sem PIN (login por e-mail/senha ou Google).
 * Sempre devolve o segredo que está no banco (re-lê após INSERT).
 */
export async function ensureOwnerAuthRow(tenant: string): Promise<string> {
  const existing = await getOwnerAuth(tenant);
  if (existing?.jwt_secret) return existing.jwt_secret;
  await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)",
    [tenant, generateJwtSecret()],
  );
  const row = await getOwnerAuth(tenant);
  if (!row?.jwt_secret) {
    throw new Error("Não foi possível criar o segredo da conta.");
  }
  return row.jwt_secret;
}

/** O tenant já tem PIN? Uma linha de owner_auth com pin_hash vazio (conta
 * de e-mail/Google) NÃO conta como PIN. */
export async function ownerHasPin(_c: unknown, tenant: string): Promise<boolean> {
  const row = await getOwnerAuth(tenant);
  return row !== null && row.pin_hash !== "";
}

/**
 * Primeiro PIN do tenant piloto (`default`), só numa instalação nova, quando
 * ainda não existe nenhuma linha em `owner_auth`. Estúdios de verdade nascem
 * no cadastro já com a linha criada, então nunca passam por aqui, e ninguém
 * "reserva" ou toma um estúdio criando um PIN para ele.
 */
export async function podeCriarPrimeiroPin(tenant: string): Promise<boolean> {
  if (tenant !== DEFAULT_TENANT) return false;
  const any = await get<{ count: number }>("SELECT COUNT(*) as count FROM owner_auth").catch(() => null);
  return (any?.count ?? 0) === 0;
}

/** Comparação em tempo constante de dois segredos (texto). */
export function mesmoSegredo(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

/**
 * O pedido traz o segredo do suporte (`x-facin-suporte` igual a
 * FACIN_SUPORTE_TOKEN)? Sem o segredo configurado, nunca.
 */
export function pedidoDoSuporte(c: Ctx): boolean {
  const segredo = typeof c.env?.FACIN_SUPORTE_TOKEN === "string" ? c.env.FACIN_SUPORTE_TOKEN : "";
  if (!segredo) return false;
  const enviado = c.req?.header?.("x-facin-suporte") ?? "";
  return Boolean(enviado) && mesmoSegredo(enviado, segredo);
}

/**
 * Cria o PIN do dono do piloto, SÓ pelo suporte (`suporte` = o pedido trouxe
 * FACIN_SUPORTE_TOKEN). Anônimo, ou outro tenant: 404. 409 quando já existe
 * acesso, 400 quando o PIN é inválido (6 a 8 dígitos). Nunca sobrescreve uma
 * linha existente de `owner_auth`.
 */
export async function setupOwnerPin(
  _c: unknown,
  tenant: string,
  pin: string,
  suporte = false,
): Promise<{ ok: boolean; status?: 400 | 404 | 409; error?: string }> {
  const naoEncontrado = { ok: false, status: 404 as const, error: "Estúdio não encontrado. Para criar o seu, faça o cadastro com e-mail e senha." };
  if (!suporte) return naoEncontrado;
  if (await getOwnerAuth(tenant)) return { ok: false, status: 409, error: "O acesso deste estúdio já está criado — entre com o PIN ou com a conta." };
  if (!(await podeCriarPrimeiroPin(tenant))) return naoEncontrado;
  if (!isValidPinNovo(pin)) return { ok: false, status: 400, error: "PIN inválido. Use de 6 a 8 dígitos." };
  const res = await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)",
    [tenant, await hashPin(pin), generateJwtSecret()],
  );
  if (!res.changes) return { ok: false, status: 409, error: "O acesso deste estúdio já está criado — entre com o PIN ou com a conta." };
  return { ok: true };
}

/** Situação do acesso do estúdio: hash do PIN e hash da senha da conta. */
export async function acessoDoEstudio(tenant: string): Promise<{ pinHash: string; senhaHash: string; existe: boolean }> {
  const row = await getOwnerAuth(tenant);
  const conta = await get<{ senha_hash: string }>(
    "SELECT senha_hash FROM tenant_contas WHERE tenant_id = ? AND senha_hash <> '' ORDER BY id LIMIT 1", [tenant],
  ).catch(() => null);
  return { pinHash: row?.pin_hash ?? "", senhaHash: conta?.senha_hash ?? "", existe: row !== null };
}

/**
 * O dono (já com token) prova que é ele antes de criar ou trocar o PIN: com
 * o PIN atual, ou com a senha da conta. Um token roubado sozinho não basta:
 * com ele dava para pôr um PIN próprio e continuar entrando depois de o
 * token vencer. Só uma conta sem senha (só Google) e sem PIN cria o primeiro
 * PIN com o token.
 *
 * Devolve "ok", "faltou" (nada informado) ou "errado".
 */
export async function provaDoDono(
  acesso: { pinHash: string; senhaHash: string },
  prova: { pinAtual?: string; senha?: string },
): Promise<"ok" | "faltou" | "errado"> {
  const pinAtual = String(prova.pinAtual ?? "");
  const senha = String(prova.senha ?? "");
  if (!acesso.pinHash && !acesso.senhaHash) return "ok";
  if (!pinAtual && !senha) return "faltou";
  if (pinAtual && acesso.pinHash && isValidPin(pinAtual) && (await verifyPin(pinAtual, acesso.pinHash))) return "ok";
  if (senha && acesso.senhaHash && (await verifyPin(senha, acesso.senhaHash))) return "ok";
  return "errado";
}

/**
 * Grava o PIN novo (6 a 8 dígitos) e troca o `jwt_secret`: todo token
 * emitido antes deixa de valer. Só muda se o PIN ainda é o que foi conferido
 * (`pin_hash = ?`), para dois pedidos ao mesmo tempo não se atropelarem.
 * Devolve o token novo, ou null se o PIN mudou no meio.
 */
export async function gravarPinNovo(tenant: string, pinHashAnterior: string, pinNovo: string): Promise<string | null> {
  const segredo = generateJwtSecret();
  const res = await run(
    "UPDATE owner_auth SET pin_hash = ?, jwt_secret = ?, updated_at = datetime('now') WHERE tenant_id = ? AND pin_hash = ?",
    [await hashPin(pinNovo), segredo, tenant, pinHashAnterior],
  );
  if (!res.changes) return null;
  return signOwnerToken(segredo, tenant, 24 * 60 * 60);
}

/**
 * O suporte cria ou troca o PIN de um estúdio que existe (o piloto, ou quem
 * ficou sem entrar). Troca também o `jwt_secret`: os tokens antigos caem.
 */
export async function definirAcessoPeloSuporte(
  tenant: string, pin: string,
): Promise<{ ok: boolean; status?: 400 | 404; error?: string }> {
  if (tenant !== DEFAULT_TENANT) {
    const existe = await get<{ n: number }>("SELECT 1 as n FROM tenants WHERE tenant_id = ? AND slug_trocado_em NOT LIKE 'movido:%'", [tenant]);
    if (!existe) return { ok: false, status: 404, error: "Estúdio não encontrado." };
  }
  if (!isValidPinNovo(pin)) return { ok: false, status: 400, error: "PIN inválido. Use de 6 a 8 dígitos." };
  await run(
    `INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET pin_hash = excluded.pin_hash, jwt_secret = excluded.jwt_secret, updated_at = datetime('now')`,
    [tenant, await hashPin(pin), generateJwtSecret()],
  );
  return { ok: true };
}

/** Valida o PIN e devolve o token de sessão (24h). Hash antigo é refeito em PBKDF2. */
export async function loginOwnerPin(
  _c: unknown,
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; token?: string; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido." };
  const row = await getOwnerAuth(tenant);
  if (!row || !row.pin_hash) return { ok: false, error: "Nenhum PIN criado para este estúdio." };
  if (!(await verifyPin(pin, row.pin_hash))) {
    return { ok: false, error: "PIN incorreto." };
  }
  if (hashLegado(row.pin_hash)) {
    await run("UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ?", [await hashPin(pin), tenant])
      .catch(() => undefined);
  }
  return { ok: true, token: await signOwnerToken(row.jwt_secret, tenant, 24 * 60 * 60) };
}

/** Tenant explícito na URL (?tenant=) ou no header x-facin-tenant. */
function explicitRequestTenant(c: Ctx): string | null {
  try {
    const fromQuery = c.req?.query?.("tenant");
    if (typeof fromQuery === "string" && TENANT_RE.test(fromQuery)) return fromQuery;
  } catch { /* sem query */ }
  const fromHeader = c.req?.header?.("x-facin-tenant");
  if (typeof fromHeader === "string" && TENANT_RE.test(fromHeader)) return fromHeader;
  return null;
}

/** Lê o tenant do payload SEM verificar a assinatura: só para saber de qual
 * tenant buscar o segredo. A verificação vem logo depois, com esse segredo. */
function tenantDoToken(token: string): string | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const data = JSON.parse(new TextDecoder().decode(
      Uint8Array.from(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)), (ch) => ch.charCodeAt(0)),
    )) as { tenant?: unknown };
    return typeof data?.tenant === "string" && TENANT_RE.test(data.tenant) ? data.tenant : null;
  } catch {
    return null;
  }
}

/**
 * Valida o token do dono de um pedido. Devolve os claims ou null.
 * Só o Bearer assinado com o segredo do próprio tenant passa.
 */
export async function verifyOwner(c: Ctx): Promise<OwnerClaims | null> {
  const auth = c.req?.header?.("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return null;
  const tenant = tenantDoToken(token);
  if (!tenant) return null;
  const explicit = explicitRequestTenant(c);
  if (explicit && explicit !== tenant) return null;
  const row = await getOwnerAuth(tenant);
  if (!row?.jwt_secret) return null;
  if (!(await verifyOwnerToken(token, row.jwt_secret, tenant))) return null;
  try { c.set?.("tenantId", tenant); } catch { /* contexto sem Variables */ }
  return { tenant, iss: "facin" };
}

/** Guarda de rota do dono: sem login válido, null (a rota responde 401). */
export async function requireOwner(c: Ctx): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/** Guarda das rotas `/api/owner/*`. Mesma regra de `requireOwner`. */
export async function requireOwnerStrict(c: Ctx): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}
