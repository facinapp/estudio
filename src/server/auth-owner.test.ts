/**
 * Correção 1 — token da conta valida na guarda do dono.
 * (a) cadastro → token acessa rota do dono com 200
 * (b) login → idem
 * (c) token do tenant A não acessa dados do tenant B
 * (d) isolação cruzada mesmo com header x-facin-tenant do outro
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { get } from "./db.ts";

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
  return { req, env };
}

const auth = (token: string, tenant?: string) => ({
  authorization: `Bearer ${token}`,
  ...(tenant ? { "x-facin-tenant": tenant } : {}),
});

test("auth-owner: (a) cadastro cria owner_auth e o token acessa rota do dono", async () => {
  const { req } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "dona@studioflor.com",
      senha: "senha123",
      nome_estudio: "Estúdio Yoga Flor",
    }),
  });
  assert.equal(cad.res.status, 201, JSON.stringify(cad.body));
  assert.ok(cad.body.token);
  assert.equal(cad.body.tenant, "estudio-yoga-flor");

  const row = await get<{ jwt_secret: string; pin_hash: string }>(
    "SELECT jwt_secret, pin_hash FROM owner_auth WHERE tenant_id = ?",
    ["estudio-yoga-flor"],
  );
  assert.ok(row?.jwt_secret && row.jwt_secret.length >= 32);
  assert.equal(row?.pin_hash, "");

  // Sem header de tenant e com FACIN_TENANT_ID=default — o JWT carrega o tenant.
  const resumo = await req("/api/owner/resumo", undefined, auth(cad.body.token as string));
  assert.equal(resumo.res.status, 200, JSON.stringify(resumo.body));
  assert.ok(resumo.body.shopName);

  const settings = await req("/api/settings", undefined, auth(cad.body.token as string));
  assert.equal(settings.res.status, 200, JSON.stringify(settings.body));
  assert.equal(settings.body.nome, "Estúdio Yoga Flor");

  const aulas = await req("/api/owner/aulas", undefined, auth(cad.body.token as string));
  assert.equal(aulas.res.status, 200);
  assert.equal(aulas.body.aulas.length, 8);
});

test("auth-owner: (b) login garante owner_auth ausente e o token acessa o painel", async () => {
  const { req } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "dona@pilates.com",
      senha: "senha123",
      nome_estudio: "Pilates Centro",
    }),
  });
  assert.equal(cad.res.status, 201);

  // Simula linha ausente (tenant antigo) — apaga e reloga.
  const { run } = await import("./db.ts");
  await run("DELETE FROM owner_auth WHERE tenant_id = ?", [cad.body.tenant]);

  const login = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@pilates.com", senha: "senha123" }),
  });
  assert.equal(login.res.status, 200, JSON.stringify(login.body));
  assert.ok(login.body.token);

  const row = await get<{ jwt_secret: string }>(
    "SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?",
    [login.body.tenant],
  );
  assert.ok(row?.jwt_secret);

  const me = await req("/api/owner/me", undefined, auth(login.body.token as string));
  assert.equal(me.res.status, 200, JSON.stringify(me.body));
  assert.equal(me.body.tenant, login.body.tenant);
});

test("auth-owner: (c)(d) token do tenant A não lê dados do tenant B", async () => {
  const { req } = setup();
  const a = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "a@estudio.com",
      senha: "senha123",
      nome_estudio: "Estúdio Alfa",
    }),
  });
  const b = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "b@estudio.com",
      senha: "senha123",
      nome_estudio: "Estúdio Beta",
    }),
  });
  assert.equal(a.res.status, 201);
  assert.equal(b.res.status, 201);
  assert.notEqual(a.body.tenant, b.body.tenant);

  // Token A com header do B: tenant do token ≠ tenant da requisição → 401.
  const cruzado = await req(
    "/api/owner/aulas",
    undefined,
    auth(a.body.token as string, b.body.tenant as string),
  );
  assert.equal(cruzado.res.status, 401);

  // Cada token só lê o próprio tenant.
  const aulasA = await req("/api/owner/aulas", undefined, auth(a.body.token as string, a.body.tenant as string));
  assert.equal(aulasA.res.status, 200);
  const aulaId = aulasA.body.aulas[0].id as number;
  await req(`/api/owner/aulas/${aulaId}`, {
    method: "PUT",
    body: JSON.stringify({ name: "Aula exclusiva Alfa" }),
  }, auth(a.body.token as string, a.body.tenant as string));

  const aulasA2 = await req("/api/owner/aulas", undefined, auth(a.body.token as string, a.body.tenant as string));
  assert.ok(aulasA2.body.aulas.some((x: any) => x.name === "Aula exclusiva Alfa"));

  const aulasB = await req("/api/owner/aulas", undefined, auth(b.body.token as string, b.body.tenant as string));
  assert.equal(aulasB.res.status, 200);
  assert.ok(!aulasB.body.aulas.some((x: any) => x.name === "Aula exclusiva Alfa"));

  // Token adulterado → 401.
  const fake = `${(a.body.token as string).split(".").slice(0, 2).join(".")}.assinatura-falsa`;
  const denied = await req("/api/owner/resumo", undefined, auth(fake, a.body.tenant as string));
  assert.equal(denied.res.status, 401);
});

test("auth-owner: fluxo painel — settings salva e criar aula aparece na lista", async () => {
  const { req } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "dona@ajustes.com",
      senha: "senha123",
      nome_estudio: "Estúdio Ajustes",
    }),
  });
  const token = cad.body.token as string;
  const headers = auth(token);

  const getCfg = await req("/api/settings", undefined, headers);
  assert.equal(getCfg.res.status, 200);
  assert.equal(getCfg.body.nome, "Estúdio Ajustes");

  const put = await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({
      ...getCfg.body,
      nome: "Estúdio Ajustes Renomeado",
      intervalo_min: 45,
    }),
  }, headers);
  assert.equal(put.res.status, 200, JSON.stringify(put.body));
  assert.equal(put.body.settings.nome, "Estúdio Ajustes Renomeado");
  assert.equal(put.body.settings.intervalo_min, 45);

  const criar = await req("/api/owner/aulas", {
    method: "POST",
    body: JSON.stringify({
      name: "Yoga Noturno", description: "Turma da noite",
      duration: 50, price: 40, capacidade: 12, color: "#12663D", category: "yoga", ativo: 1,
    }),
  }, headers);
  assert.equal(criar.res.status, 201, JSON.stringify(criar.body));

  const lista = await req("/api/owner/aulas", undefined, headers);
  assert.ok(lista.body.aulas.some((a: any) => a.name === "Yoga Noturno"));

  const id = lista.body.aulas.find((a: any) => a.name === "Yoga Noturno").id as number;
  const off = await req(`/api/owner/aulas/${id}`, {
    method: "PUT", body: JSON.stringify({ ativo: 0 }),
  }, headers);
  assert.equal(off.res.status, 200);

  const pub = await req(`/api/public/aulas?tenant=${cad.body.tenant}`);
  assert.ok(!pub.body.aulas.some((a: any) => a.name === "Yoga Noturno"));
});

test("auth-owner: agendamento público com ?tenant= não vaza o catálogo default", async () => {
  const { req } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "dona@flow.com",
      senha: "senha123",
      nome_estudio: "Flow Studio",
    }),
  });
  const tenant = cad.body.tenant as string;
  const aulasTenant = await req(`/api/public/aulas?tenant=${tenant}`);
  assert.equal(aulasTenant.res.status, 200);
  assert.equal(aulasTenant.body.aulas.length, 8);
  const aulaId = aulasTenant.body.aulas.find((a: any) => a.name === "Yoga Flow").id as number;
  const profs = await req(`/api/public/professores?tenant=${tenant}`);
  const professorId = profs.body.professores[0].id as number;

  // Data do próximo dia útil
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0);
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  // Confirmação SEM tenant falha (aula do tenant não existe no default).
  const semTenant = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluna", telefone: "(81) 99999-7777",
      aula_id: aulaId, professor_id: professorId,
      data: iso, hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(semTenant.res.status, 400);

  const comTenant = await req(`/api/public/agendamentos?tenant=${tenant}`, {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluna", telefone: "(81) 99999-7777",
      aula_id: aulaId, professor_id: professorId,
      data: iso, hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(comTenant.res.status, 201, JSON.stringify(comTenant.body));
  assert.ok(comTenant.body.identifier);

  const loja = await req(`/api/public/loja?tenant=${tenant}`);
  assert.equal(loja.body.nome, "Flow Studio");
});
