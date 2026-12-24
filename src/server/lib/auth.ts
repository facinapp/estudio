/**
 * Auth do dono — PIN (Fase 2) + conta (e-mail/senha) + Cloudflare Access.
 *
 * O PIN vive SÓ como hash (sal + SHA-256) na tabela `owner_auth` do D1.
 * O token de sessão é um JWT HMAC assinado com o segredo da mesma linha
 * (ou FACIN_JWT_SECRET, quando configurado). Sem PIN criado, o painel
 * fica em modo piloto ABERTO (sem token) nas rotas que usam
 * `requireOwner`. Com PIN criado, as rotas do dono exigem o token —
 * exceto o login e o setup.
 *
 * O JWT do Access válido vale como login do dono (plano A): quando
 * CF_ACCESS_TEAM_DOMAIN + CF_ACCESS_AUD estão configurados e o header
 * `CF-Access-JWT-Assertion` é válido, as guardas aceitam sem PIN.
 * Com CF_ACCESS_AUD="PREENCHER_APOS_ACCESS" (placeholder, aplicação
 * ainda não criada), o Access conta como não configurado.
 *
 * `requireOwnerStrict` é para `/api/owner/*`: aceita QUALQUER credencial
 * válida — (a) JWT do Cloudflare Access, quando configurado e presente;
 * OU (b) token do dono (sessão de conta e-mail/senha ou sessão de PIN),
 * validado com o jwt_secret da linha owner_auth do tenant. Sem
 * credencial válida é 401. Nunca modo piloto aberto nestas rotas quando
 * o Access está configurado. O Access é o portão das páginas; o login
 * do produto sustenta o painel sozinho.
 */
import { get, run } from "../db.ts";
import { signOwnerToken, verifyOwnerToken, hashPin, verifyPin, isValidPin, generateJwtSecret } from "../core/cripto.ts";

/** Lê o payload do token SEM verificar a assinatura: só para saber de qual
 * tenant buscar o segredo. A verificação vem logo depois. */
function parseOwnerTokenPayload(token: string): { tenant?: string; email?: string; exp?: number } | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const data = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)), (ch) => ch.charCodeAt(0))));
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}
import { verifyAccessRequest } from "./access.ts";
import { tenantId } from "./tenancy.ts";

export interface OwnerClaims {
  tenant: string;
  email?: string;
  iss?: string;
}

export interface OwnerAuth {
  token: string;
  tenant: string;
  email?: string;
}

export { isValidPin };

interface OwnerAuthRow {
  pin_hash: string;
  jwt_secret: string;
}

async function getOwnerAuth(tenant: string): Promise<OwnerAuthRow | null> {
  const row = await get<OwnerAuthRow>(
    "SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  return row ?? null;
}

/**
 * Garante a linha owner_auth do tenant com um jwt_secret persistido.
 * pin_hash vazio = conta sem PIN (só login por e-mail/senha/Access).
 * Sempre devolve o segredo que está no banco (re-lê após INSERT).
 */
export async function ensureOwnerAuthRow(tenant: string): Promise<string> {
  const existing = await getOwnerAuth(tenant);
  if (existing?.jwt_secret) return existing.jwt_secret;
  const secret = generateJwtSecret();
  await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)",
    [tenant, secret],
  );
  const row = await getOwnerAuth(tenant);
  if (!row?.jwt_secret) {
    throw new Error("Não foi possível criar o segredo da conta.");
  }
  return row.jwt_secret;
}

function envSecret(c: { env?: Record<string, unknown> }): string | null {
  const env = c.env?.FACIN_JWT_SECRET;
  return typeof env === "string" && env.length >= 16 ? env : null;
}

function envPin(c: { env?: Record<string, unknown> }): string | null {
  const env = c.env?.FACIN_OWNER_PIN;
  return typeof env === "string" && isValidPin(env) ? env : null;
}

/** O tenant já tem PIN (no D1 ou na env)? Uma linha de owner_auth com
 * pin_hash vazio (criada só para guardar o segredo da conta do tenant)
 * NÃO conta como PIN. */
export async function ownerHasPin(c: { env?: Record<string, unknown> }, tenant: string): Promise<boolean> {
  if (envPin(c)) return true;
  const row = await getOwnerAuth(tenant);
  return row !== null && row.pin_hash !== "";
}

export function accessConfigured(c: { env?: Record<string, unknown> }): boolean {
  const team = c.env?.CF_ACCESS_TEAM_DOMAIN;
  const aud = c.env?.CF_ACCESS_AUD;
  return (
    typeof team === "string" && team.length > 0 &&
    typeof aud === "string" && aud.length > 0 && !aud.startsWith("PREENCHER_")
  );
}

/** Tenant explícito na URL (?tenant=) ou no header x-facin-tenant. */
function explicitRequestTenant(c: {
  req?: { header?: (name: string) => string | undefined; query?: (name: string) => string | undefined | null };
}): string | null {
  try {
    const fromQuery = c.req?.query?.("tenant");
    if (typeof fromQuery === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(fromQuery)) return fromQuery;
  } catch { /* sem query */ }
  const fromHeader = c.req?.header?.("x-facin-tenant");
  if (typeof fromHeader === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(fromHeader)) return fromHeader;
  return null;
}

/** Cria o PIN do dono (só a primeira vez; segunda tentativa dá 409). */
export async function setupOwnerPin(
  c: { env?: Record<string, unknown> },
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido. Use de 4 a 8 dígitos." };
  const existing = await getOwnerAuth(tenant);
  if (existing?.pin_hash) return { ok: false, error: "PIN já criado para este estúdio." };
  if (envPin(c)) return { ok: false, error: "PIN já criado para este estúdio." };
  const existingSecret = existing?.jwt_secret;
  const secret = existingSecret || generateJwtSecret();
  await run(
    `INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET pin_hash = excluded.pin_hash, updated_at = datetime('now')`,
    [tenant, await hashPin(pin), secret],
  );
  return { ok: true };
}

/** Valida o PIN e devolve o token de sessão (24h). */
export async function loginOwnerPin(
  c: { env?: Record<string, unknown> },
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; token?: string; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido." };
  const env = envPin(c);
  if (env) {
    if (pin !== env) return { ok: false, error: "PIN incorreto." };
    const secret = envSecret(c) ?? `facin:${tenant}:${env}`;
    return { ok: true, token: await signOwnerToken(secret, tenant, 24 * 60 * 60) };
  }
  const row = await getOwnerAuth(tenant);
  if (!row || !row.pin_hash) return { ok: false, error: "Nenhum PIN criado para este estúdio." };
  if (!(await verifyPin(pin, row.pin_hash))) {
    return { ok: false, error: "PIN incorreto." };
  }
  const secret = envSecret(c) ?? row.jwt_secret;
  return { ok: true, token: await signOwnerToken(secret, tenant, 24 * 60 * 60) };
}

/**
 * Valida só o Bearer do dono (conta ou PIN). Sem modo piloto.
 * O tenant do claim precisa bater com o tenant explícito da requisição
 * (header/query); sem tenant explícito, vale o claim do token.
 */
async function verifyOwnerBearer(
  c: {
    env?: Record<string, unknown>;
    req?: { header?: (name: string) => string | undefined; query?: (name: string) => string | undefined | null };
    set?: (key: string, value: unknown) => void;
  },
): Promise<OwnerClaims | null> {
  const auth = c.req?.header?.("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) return null;
  const payload = parseOwnerTokenPayload(token);
  if (!payload?.tenant) return null;
  const explicit = explicitRequestTenant(c);
  if (explicit && explicit !== payload.tenant) return null;
  const tenant = payload.tenant;
  const row = await getOwnerAuth(tenant);
  const secret = envSecret(c) ?? row?.jwt_secret ?? null;
  if (!secret) return null;
  const valid = await verifyOwnerToken(token, secret, tenant);
  if (!valid) return null;
  try { c.set?.("tenantId", tenant); } catch { /* contexto sem Variables */ }
  return { tenant, iss: "pin" };
}

/**
 * Valida o token do dono de um pedido. Devolve os claims ou null.
 * Ordem: JWT do Access (plano A) -> token da conta/PIN -> modo piloto
 * aberto (só quando não há PIN nem Access configurado).
 *
 * Com Bearer token, o tenant vem do próprio JWT (não do header/env):
 * assim o painel funciona depois do cadastro mesmo quando o Worker tem
 * FACIN_TENANT_ID=default e o cliente ainda não mandou x-facin-tenant.
 */
export async function verifyOwner(
  c: {
    env?: Record<string, unknown>;
    req?: { header?: (name: string) => string | undefined; query?: (name: string) => string | undefined | null };
    set?: (key: string, value: unknown) => void;
  },
): Promise<OwnerClaims | null> {
  const access = await verifyAccessRequest(c);
  if (access) {
    const tenant = tenantId(c);
    return { tenant, email: access.email, iss: access.iss };
  }
  const bearer = await verifyOwnerBearer(c);
  if (bearer) return bearer;
  const tenant = tenantId(c);
  const auth = c.req?.header?.("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (token) return null;
  if (accessConfigured(c)) return null;
  if (await ownerHasPin(c, tenant)) return null;
  return { tenant };
}

/** Guarda de rota do dono: sem login válido, 401. */
export async function requireOwner(
  c: {
    env?: Record<string, unknown>;
    req?: { header?: (name: string) => string | undefined; query?: (name: string) => string | undefined | null };
    set?: (key: string, value: unknown) => void;
  },
): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/**
 * Guarda de `/api/owner/*`: Access JWT válido OU token do dono
 * (conta/PIN) válido. Sem credencial → null (401). Com Access
 * configurado, nunca modo piloto. Sem Access, piloto só se não há PIN
 * (comportamento histórico das fases 1–2).
 */
export async function requireOwnerStrict(
  c: {
    env?: Record<string, unknown>;
    req?: { header?: (name: string) => string | undefined; query?: (name: string) => string | undefined | null };
    set?: (key: string, value: unknown) => void;
  },
): Promise<OwnerClaims | null> {
  const access = await verifyAccessRequest(c);
  if (access) {
    const tenant = tenantId(c);
    return { tenant, email: access.email, iss: access.iss };
  }
  const bearer = await verifyOwnerBearer(c);
  if (bearer) return bearer;
  if (accessConfigured(c)) return null;
  const tenant = tenantId(c);
  if (await ownerHasPin(c, tenant)) return null;
  return { tenant };
}

/** Decodifica o token (sem verificar) para ler o tenant — usado no login Google. */
export function parseOwnerToken(token: string): { tenant?: string; email?: string } | null {
  return parseOwnerTokenPayload(token);
}
