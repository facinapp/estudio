/**
 * Onda 2 — requireOwnerStrict aceita token do produto/PIN mesmo com
 * Cloudflare Access configurado. Access é portão de página; o login do
 * produto sustenta o painel sozinho.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { run } from "./db.ts";

const ACCESS_ENV = {
  CF_ACCESS_TEAM_DOMAIN: "facin.cloudflareaccess.com",
  CF_ACCESS_AUD: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2",
};

function setup(envExtra: Record<string, unknown> = {}) {
  const { db } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, FACIN_TENANT_ID: "default", ...envExtra };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, {
      ...init,
      headers: { "content-type": "application/json", ...(headers ?? {}) },
    }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req };
}

const auth = (token: string, tenant?: string) => ({
  authorization: `Bearer ${token}`,
  ...(tenant ? { "x-facin-tenant": tenant } : {}),
});

test("owner-strict: token de login → GET /api/owner/aulas = 200 SEM header do Access", async () => {
  const { req } = setup(ACCESS_ENV);
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "dona@flow.com",
      senha: "senha123",
      nome_estudio: "Flow Studio",
    }),
  });
  assert.equal(cad.res.status, 201, JSON.stringify(cad.body));
  const login = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@flow.com", senha: "senha123" }),
  });
  assert.equal(login.res.status, 200);
  const token = login.body.token as string;
  const tenant = login.body.tenant as string;

  // Sem CF-Access-JWT-Assertion — só o Bearer do produto.
  const aulas = await req("/api/owner/aulas", undefined, auth(token, tenant));
  assert.equal(aulas.res.status, 200, JSON.stringify(aulas.body));
  assert.ok(aulas.body.aulas.length >= 1);

  const resumo = await req("/api/owner/resumo", undefined, auth(token));
  assert.equal(resumo.res.status, 200);
});

test("owner-strict: sem token → 401; token de outro tenant → 401", async () => {
  const { req } = setup(ACCESS_ENV);
  const a = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "a@x.com", senha: "senha123", nome_estudio: "Estúdio Alfa" }),
  });
  const b = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "b@x.com", senha: "senha123", nome_estudio: "Estúdio Beta" }),
  });
  assert.equal(a.res.status, 201);
  assert.equal(b.res.status, 201);

  const sem = await req("/api/owner/aulas");
  assert.equal(sem.res.status, 401);

  // Token A pedindo tenant B via header → 401.
  const cruzado = await req(
    "/api/owner/aulas",
    undefined,
    auth(a.body.token as string, b.body.tenant as string),
  );
  assert.equal(cruzado.res.status, 401);

  // Token adulterado → 401.
  const fake = `${(a.body.token as string).split(".").slice(0, 2).join(".")}.assinatura-falsa`;
  const bad = await req("/api/owner/aulas", undefined, auth(fake, a.body.tenant as string));
  assert.equal(bad.res.status, 401);
});

test("owner-strict: token de sessão por PIN → 200 com Access configurado", async () => {
  const { req } = setup(ACCESS_ENV);
  // Tenant default: cria PIN e entra.
  const setupPin = await req("/api/owner/setup", {
    method: "POST",
    body: JSON.stringify({ pin: "4321" }),
  });
  // Com Access configurado, setup ainda é público (ABERTO).
  assert.equal(setupPin.res.status, 200, JSON.stringify(setupPin.body));
  const login = await req("/api/owner/login", {
    method: "POST",
    body: JSON.stringify({ pin: "4321" }),
  });
  assert.equal(login.res.status, 200, JSON.stringify(login.body));
  const token = login.body.token as string;
  const aulas = await req("/api/owner/aulas", undefined, auth(token, "default"));
  assert.equal(aulas.res.status, 200, JSON.stringify(aulas.body));
  const me = await req("/api/owner/me", undefined, auth(token));
  assert.equal(me.res.status, 200);
  assert.equal(me.body.iss, "pin");
});

test("owner-strict: settings devolve tenants.nome quando configuracoes.nome está vazio", async () => {
  const { req } = setup(ACCESS_ENV);
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "nome@estudio.com",
      senha: "senha123",
      nome_estudio: "Estúdio Nome Cheio",
    }),
  });
  assert.equal(cad.res.status, 201);
  const token = cad.body.token as string;
  const tenant = cad.body.tenant as string;

  // Simula configuração sem nome (só tenants.nome preenchido).
  await run(
    "UPDATE configuracoes SET nome = '' WHERE tenant_id = ?",
    [tenant],
  );

  const get = await req("/api/settings", undefined, auth(token, tenant));
  assert.equal(get.res.status, 200, JSON.stringify(get.body));
  assert.equal(get.body.nome, "Estúdio Nome Cheio");

  const put = await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ ...get.body, nome: "Estúdio Nome Salvo" }),
  }, auth(token, tenant));
  assert.equal(put.res.status, 200, JSON.stringify(put.body));
  assert.equal(put.body.settings.nome, "Estúdio Nome Salvo");

  const again = await req("/api/settings", undefined, auth(token, tenant));
  assert.equal(again.body.nome, "Estúdio Nome Salvo");
});

test("owner-strict: com Access configurado, sem credencial continua 401; públicas seguem 200", async () => {
  const { req } = setup(ACCESS_ENV);
  assert.equal((await req("/api/owner/resumo")).res.status, 401);
  assert.equal((await req("/api/owner/caixa")).res.status, 401);
  const pub = await req("/api/public/aulas");
  assert.equal(pub.res.status, 200);
  assert.equal(pub.body.aulas.length, 8);
});
