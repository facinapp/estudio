import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { hashPin } from "./core/cripto.ts";
import { createBooking, usarCreditoNoAgendamento } from "./lib/create-booking.ts";

// Rodada 3 da revisão independente: Google plantado, PIN de 6 dígitos e troca
// com o PIN atual, primeiro PIN do piloto só pelo suporte, limites públicos
// por estúdio e só depois de validar, código com sufixo aleatório, corridas.
// Cada pedido leva só o que o teste passa (sem token automático).

function proximoDiaUtil(dias = 1): string {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function setup(envExtra: Record<string, unknown> = {}, mexerNoBanco?: (db: ReturnType<typeof makeTestDb>["db"]) => void) {
  const { db, sqlite } = makeTestDb();
  mexerNoBanco?.(db);
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, env);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
  };
  return { req, sqlite };
}

let contas = 0;
async function criarEstudio(req: ReturnType<typeof setup>["req"], nome: string) {
  const n = ++contas;
  const email = `r3dona${n}@estudio.com`;
  const r = await req("POST", "/api/auth/cadastro", { email, senha: "senha123", nome_estudio: nome }, { "cf-connecting-ip": `198.51.101.${n % 250}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant = r.body.tenant as string;
  return { tenant, email, token: r.body.token as string, auth: { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

async function primeiros(req: ReturnType<typeof setup>["req"], tenant: string) {
  const a = await req("GET", `/api/public/aulas?tenant=${tenant}`);
  const p = await req("GET", `/api/public/professores?tenant=${tenant}`);
  return { aula: a.body.aulas[0].id as number, professor: p.body.professores[0].id as number };
}

function googleResponde(t: { after: (fn: () => void) => void }, claims: Record<string, unknown>) {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente", iss: "accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), ...claims,
  }), { status: 200 })) as typeof fetch;
}

/* ---------- 1. Google plantado ---------- */

test("r3 google: id plantado na conta da vítima + token verdadeiro do atacante (outro e-mail) não entra", async (t) => {
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente" });
  const vitima = await criarEstudio(req, "Estúdio Plantado");
  // O código antigo gravava o sub de um token sem assinatura em qualquer conta.
  sqlite.prepare("UPDATE tenant_contas SET google_sub = 'sub-do-atacante' WHERE email = ?").run(vitima.email);
  googleResponde(t, { email: "atacante@gmail.com", sub: "sub-do-atacante" });
  const r = await req("POST", "/api/auth/google", { id_token: "token-verdadeiro-do-atacante" });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.token, undefined);
  assert.notEqual(r.body.tenant, vitima.tenant);
});

test("r3 google: a dona verdadeira, com o mesmo e-mail da conta, entra pelo google_sub", async (t) => {
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente" });
  const dona = await criarEstudio(req, "Estúdio Google");
  sqlite.prepare("UPDATE tenant_contas SET google_sub = 'sub-da-dona' WHERE email = ?").run(dona.email);
  googleResponde(t, { email: dona.email.toUpperCase(), sub: "sub-da-dona" });
  const r = await req("POST", "/api/auth/google", { id_token: "token-da-dona" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.tenant, dona.tenant);
});

test("r3 google: conta só Google com o google_sub limpo (passo 7 do roteiro) volta a entrar e liga de novo", async (t) => {
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente" });
  googleResponde(t, { email: "dona.google@gmail.com", sub: "sub-dona-google", name: "Estúdio Só Google" });
  const criado = await req("POST", "/api/auth/google", { id_token: "t1" }, { "cf-connecting-ip": "198.51.102.1" });
  assert.equal(criado.status, 201, JSON.stringify(criado.body));
  sqlite.prepare("UPDATE tenant_contas SET google_sub = ''").run();
  const volta = await req("POST", "/api/auth/google", { id_token: "t2" });
  assert.equal(volta.status, 200, JSON.stringify(volta.body));
  assert.equal(volta.body.tenant, criado.body.tenant);
  const row = sqlite.prepare("SELECT google_sub FROM tenant_contas WHERE email = 'dona.google@gmail.com'").get() as { google_sub: string };
  assert.equal(row.google_sub, "sub-dona-google");
});

/* ---------- 2. PIN novo de 6 a 8 dígitos; troca pede o atual ---------- */

test("r3 PIN: criar pelo token pede 6 a 8 dígitos e a senha da conta", async () => {
  const { req } = setup();
  const loja = await criarEstudio(req, "Estúdio PIN Novo");
  const curto = await req("POST", "/api/owner/pin", { pin_novo: "1234", senha: "senha123" }, loja.auth);
  assert.equal(curto.status, 400, JSON.stringify(curto.body));
  // Token roubado sem a senha: não cria PIN (nem pela rota antiga).
  assert.equal((await req("POST", "/api/owner/pin", { pin_novo: "246810" }, loja.auth)).status, 403);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246810" }, loja.auth)).status, 403);
  assert.equal((await req("POST", "/api/owner/pin", { pin_novo: "246810", senha: "errada99" }, loja.auth)).status, 403);
  const ok = await req("POST", "/api/owner/pin", { pin_novo: "246810", senha: "senha123" }, loja.auth);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const entra = await req("POST", `/api/owner/login?tenant=${loja.tenant}`, { pin: "246810" });
  assert.equal(entra.status, 200);
});

test("r3 PIN: trocar um PIN existente pede o PIN atual ou a senha e derruba os tokens antigos", async () => {
  const { req } = setup();
  const loja = await criarEstudio(req, "Estúdio Troca PIN");
  assert.equal((await req("POST", "/api/owner/pin", { pin_novo: "135790", senha: "senha123" }, loja.auth)).status, 200);
  const login = await req("POST", `/api/owner/login?tenant=${loja.tenant}`, { pin: "135790" });
  const auth = { authorization: `Bearer ${login.body.token}`, "x-facin-tenant": loja.tenant };
  // Token sozinho não troca.
  assert.equal((await req("POST", "/api/owner/pin", { pin_novo: "999999" }, auth)).status, 403);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "999999" }, auth)).status, 409);
  assert.equal((await req("POST", "/api/owner/pin", { pin_novo: "999999", pin_atual: "000000" }, auth)).status, 403);
  const troca = await req("POST", "/api/owner/pin", { pin_novo: "999999", pin_atual: "135790" }, auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  assert.ok(troca.body.token, "a troca devolve um token novo");
  // O token antigo (de quem roubou) deixa de valer; o novo vale.
  assert.equal((await req("GET", "/api/owner/me", undefined, auth)).status, 401);
  assert.equal((await req("GET", "/api/owner/me", undefined, { authorization: `Bearer ${troca.body.token}`, "x-facin-tenant": loja.tenant })).status, 200);
  assert.equal((await req("POST", `/api/owner/login?tenant=${loja.tenant}`, { pin: "135790" })).status, 401);
  assert.equal((await req("POST", `/api/owner/login?tenant=${loja.tenant}`, { pin: "999999" })).status, 200);
});

test("r3 PIN: errar o PIN atual na troca tem o mesmo limite do login", async () => {
  const { req } = setup();
  const loja = await criarEstudio(req, "Estúdio Chute PIN");
  assert.equal((await req("POST", "/api/owner/pin", { pin_novo: "112233", senha: "senha123" }, loja.auth)).status, 200);
  const login = await req("POST", `/api/owner/login?tenant=${loja.tenant}`, { pin: "112233" });
  const auth = { authorization: `Bearer ${login.body.token}`, "x-facin-tenant": loja.tenant };
  const respostas = await Promise.all(Array.from({ length: 20 }, (_, i) =>
    req("POST", "/api/owner/pin", { pin_novo: "445566", pin_atual: String(100000 + i) }, { ...auth, "cf-connecting-ip": `192.0.2.${i + 1}` })));
  assert.ok(respostas.filter((r) => r.status !== 429).length <= 5);
});

test("r3 PIN: PIN antigo de 4 dígitos continua entrando", async () => {
  const { req, sqlite } = setup();
  const loja = await criarEstudio(req, "Estúdio PIN Antigo");
  sqlite.prepare("UPDATE owner_auth SET pin_hash = ? WHERE tenant_id = ?").run(await hashPin("4321"), loja.tenant);
  assert.equal((await req("POST", `/api/owner/login?tenant=${loja.tenant}`, { pin: "4321" })).status, 200);
});

/* ---------- 3. Primeiro PIN do piloto só com o segredo do suporte ---------- */

test("r3 piloto: primeiro PIN do default só com FACIN_SUPORTE_TOKEN; sem o segredo, 404", async () => {
  const semSegredo = setup();
  assert.equal((await semSegredo.req("POST", "/api/owner/setup", { pin: "246810" })).status, 404);
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: "suporte-segredo-longo-e-aleatorio-123" });
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246810" })).status, 404);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246810" }, { "x-facin-suporte": "errado" })).status, 404);
  const curto = await req("POST", "/api/owner/setup", { pin: "2468" }, { "x-facin-suporte": "suporte-segredo-longo-e-aleatorio-123" });
  assert.equal(curto.status, 400);
  const ok = await req("POST", "/api/owner/setup", { pin: "246810" }, { "x-facin-suporte": "suporte-segredo-longo-e-aleatorio-123" });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal((sqlite.prepare("SELECT COUNT(*) as n FROM owner_auth WHERE tenant_id = 'default'").get() as { n: number }).n, 1);
});

test("r3 suporte: cria ou troca o PIN de um estúdio existente e derruba os tokens", async () => {
  const segredo = "suporte-segredo-longo-e-aleatorio-123";
  const { req } = setup({ FACIN_SUPORTE_TOKEN: segredo });
  const loja = await criarEstudio(req, "Estúdio Sem Acesso");
  assert.equal((await req("POST", "/api/suporte/acesso", { tenant: loja.tenant, pin: "246810" })).status, 403);
  assert.equal((await req("POST", "/api/suporte/acesso", { tenant: "nao-existe", pin: "246810" }, { "x-facin-suporte": segredo })).status, 404);
  const ok = await req("POST", "/api/suporte/acesso", { tenant: loja.tenant, pin: "246810" }, { "x-facin-suporte": segredo });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal((await req("GET", "/api/owner/me", undefined, loja.auth)).status, 401);
  assert.equal((await req("POST", `/api/owner/login?tenant=${loja.tenant}`, { pin: "246810" })).status, 200);
  const semSegredo = setup();
  assert.equal((await semSegredo.req("POST", "/api/suporte/acesso", { tenant: "default", pin: "246810" }, { "x-facin-suporte": "" })).status, 404);
});

/* ---------- 4. Limites públicos ---------- */

test("r3 limite público: erro de formulário não conta, nem em paralelo", async () => {
  const { req } = setup();
  const loja = await criarEstudio(req, "Estúdio Formulário");
  const { aula, professor } = await primeiros(req, loja.tenant);
  const ip = { "cf-connecting-ip": "203.0.113.50" };
  // Em paralelo: contar antes e devolver depois deixa o bloqueio disparar.
  const erros = await Promise.all(Array.from({ length: 40 }, () =>
    req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
      nome: "", telefone: "123", aula_id: aula, professor_id: professor, data: proximoDiaUtil(), hora: "08:00", termo_aceito: true,
    }, ip)));
  assert.ok(erros.every((r) => r.status === 400), JSON.stringify(erros.map((r) => r.status)));
  const valida = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Aluna Real", telefone: "(81) 97222-0000", aula_id: aula, professor_id: professor, data: proximoDiaUtil(), hora: "08:00", termo_aceito: true,
  }, ip);
  assert.equal(valida.status, 201, JSON.stringify(valida.body));
});

test("r3 limite de consulta: é por estúdio, não trava as outras lojas", async () => {
  const { req } = setup();
  const a = await criarEstudio(req, "Estúdio Consulta A");
  const b = await criarEstudio(req, "Estúdio Consulta B");
  const ip = { "cf-connecting-ip": "203.0.113.91" };
  let bloqueou = false;
  for (let i = 0; i < 25; i++) {
    const r = await req("GET", `/api/public/meus-agendamentos?telefone=81988880000&codigo=AGD-${i}-ABCDEF&tenant=${a.tenant}`, undefined, ip);
    if (r.status === 429) { bloqueou = true; break; }
  }
  assert.ok(bloqueou, "25 consultas sem bloqueio");
  const outra = await req("GET", `/api/public/meus-agendamentos?telefone=81988880000&codigo=AGD-1-ABCDEF&tenant=${b.tenant}`, undefined, ip);
  assert.equal(outra.status, 200, JSON.stringify(outra.body));
});

/* ---------- 5. Código com sufixo aleatório ---------- */

test("r3 código: novo tem sufixo aleatório; o do vizinho não se adivinha; antigo só no painel", async () => {
  const { req, sqlite } = setup();
  const loja = await criarEstudio(req, "Estúdio Código");
  const { aula, professor } = await primeiros(req, loja.tenant);
  const telefone = "(81) 97333-0000";
  const reservar = (hora: string, ip: string) => req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Aluna Código", telefone, aula_id: aula, professor_id: professor, data: proximoDiaUtil(), hora, termo_aceito: true,
  }, { "cf-connecting-ip": ip });
  const vizinha = await reservar("08:00", "203.0.113.120");
  const minha = await reservar("10:00", "203.0.113.121");
  assert.equal(minha.status, 201);
  const codigo = String(minha.body.identifier);
  assert.match(codigo, /^AGD-\d+-[A-HJ-NP-Z2-9]{6}$/);
  const [, numero] = codigo.split("-");
  // Mesmo sabendo o telefone e o próprio código: o número anterior com o
  // meu sufixo, ou só o número, não acham a reserva vizinha.
  for (const chute of [`AGD-${Number(numero) - 1}-${codigo.slice(-6)}`, `AGD-${Number(numero) - 1}`, `AGD-${Number(numero) - 1}-AAAAAA`]) {
    const r = await req("GET", `/api/public/meus-agendamentos?telefone=${encodeURIComponent(telefone)}&codigo=${chute}&tenant=${loja.tenant}`, undefined, { "cf-connecting-ip": "203.0.113.122" });
    assert.deepEqual(r.body.agendamentos ?? [], [], `achou com ${chute}`);
    const cancel = await req("POST", `/api/public/agendamentos/${chute}/cancelar?tenant=${loja.tenant}`, { telefone }, { "cf-connecting-ip": "203.0.113.122" });
    assert.notEqual(cancel.status, 200);
  }
  const certo = await req("GET", `/api/public/meus-agendamentos?telefone=${encodeURIComponent(telefone)}&codigo=${codigo}&tenant=${loja.tenant}`);
  assert.equal(certo.body.agendamentos.length, 1);
  assert.equal(vizinha.status, 201);
  // Código antigo (sem sufixo): a rota pública manda falar com o estúdio.
  sqlite.prepare("UPDATE agendamentos SET identifier = 'AGD-7' WHERE identifier = ?").run(String(vizinha.body.identifier));
  const antigo = await req("POST", `/api/public/agendamentos/AGD-7/cancelar?tenant=${loja.tenant}`, { telefone }, { "cf-connecting-ip": "203.0.113.123" });
  assert.equal(antigo.status, 400, JSON.stringify(antigo.body));
  assert.match(String(antigo.body.error), /estúdio/i);
  const status = sqlite.prepare("SELECT status FROM agendamentos WHERE identifier = 'AGD-7'").get() as { status: string };
  assert.equal(status.status, "agendado");
  const consulta = await req("GET", `/api/public/meus-agendamentos?telefone=${encodeURIComponent(telefone)}&codigo=AGD-7&tenant=${loja.tenant}`, undefined, { "cf-connecting-ip": "203.0.113.123" });
  assert.equal(consulta.status, 400);
  // O dono continua vendo e mexendo nele.
  const painel = await req("GET", `/api/owner/agendamentos?data=${proximoDiaUtil()}`, undefined, loja.auth);
  assert.ok(JSON.stringify(painel.body).includes("AGD-7"));
});

/* ---------- 6/7. Endereço e corridas ---------- */

test("r3 endereço: o piloto default não troca de endereço", async () => {
  const { req, sqlite } = setup();
  sqlite.prepare("INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES ('default', '', '')").run();
  sqlite.prepare("INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES ('default', '', 'segredo-default')").run();
  const { signOwnerToken } = await import("./core/cripto.ts");
  const token = await signOwnerToken("segredo-default", "default", 600);
  const r = await req("POST", "/api/auth/slug", { slug: "meu-novo-estudio" }, { authorization: `Bearer ${token}` });
  assert.equal(r.status, 403, JSON.stringify(r.body));
  const row = sqlite.prepare("SELECT slug_trocado_em FROM tenants WHERE tenant_id = 'default'").get() as { slug_trocado_em: string };
  assert.equal(row.slug_trocado_em, "");
});

test("r3 corrida: duas trocas de endereço ao mesmo tempo, só uma vale", async () => {
  // Como no D1: as duas passam pelas conferências antes de qualquer batch
  // gravar (o primeiro batch espera o segundo chegar).
  let soltar: () => void = () => undefined;
  const segundoChegou = new Promise<void>((r) => { soltar = r; });
  let batches = 0;
  const { req, sqlite } = setup({}, (db) => {
    const original = db.batch!.bind(db);
    db.batch = async (stmts) => {
      batches++;
      if (batches === 1) await Promise.race([segundoChegou, new Promise((r) => setTimeout(r, 500))]);
      else soltar();
      return original(stmts);
    };
  });
  const loja = await criarEstudio(req, "Estúdio Duplo");
  const [a, b] = await Promise.all([
    req("POST", "/api/auth/slug", { slug: "duplo-um" }, loja.auth),
    req("POST", "/api/auth/slug", { slug: "duplo-dois" }, loja.auth),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409], JSON.stringify([a.body, b.body]));
  const venceu = a.status === 200 ? "duplo-um" : "duplo-dois";
  const perdeu = venceu === "duplo-um" ? "duplo-dois" : "duplo-um";
  const reserva = sqlite.prepare("SELECT slug_trocado_em FROM tenants WHERE tenant_id = ?").get(loja.tenant) as { slug_trocado_em: string };
  assert.equal(reserva.slug_trocado_em, `movido:${venceu}`);
  assert.equal(sqlite.prepare("SELECT COUNT(*) as n FROM tenants WHERE tenant_id = ?").get(perdeu)?.n ?? 0, 0);
});

async function alunoComPacote(req: ReturnType<typeof setup>["req"], sqlite: ReturnType<typeof setup>["sqlite"], loja: Awaited<ReturnType<typeof criarEstudio>>, telefone: string) {
  const { aula, professor } = await primeiros(req, loja.tenant);
  const r = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Aluna Pacote", telefone, aula_id: aula, professor_id: professor, data: proximoDiaUtil(), hora: "08:00", termo_aceito: true,
  }, { "cf-connecting-ip": `203.0.113.${(contas % 200) + 1}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const aluno = sqlite.prepare("SELECT id FROM alunos WHERE tenant_id = ? AND phone = ?").get(loja.tenant, telefone.replace(/\D/g, "")) as { id: number };
  const pacote = sqlite.prepare("SELECT id FROM pacotes WHERE tenant_id = ? LIMIT 1").get(loja.tenant) as { id: number };
  const compra = await req("POST", `/api/owner/alunos/${aluno.id}/pacote`, { pacote_id: pacote.id, forma_pagamento: "pix" }, loja.auth);
  assert.equal(compra.status, 201, JSON.stringify(compra.body));
  return { aula, professor, aluno: aluno.id, booking: Number(r.body.booking.id), identifier: String(r.body.identifier) };
}

function creditos(sqlite: ReturnType<typeof setup>["sqlite"], tenant: string, aluno: number): number {
  return (sqlite.prepare("SELECT SUM(creditos_restantes) as n FROM pacotes_alunos WHERE tenant_id = ? AND aluno_id = ?").get(tenant, aluno) as { n: number }).n;
}

test("r3 corrida: usar crédito com cliques simultâneos gasta um crédito só", async () => {
  const { req, sqlite } = setup();
  const loja = await criarEstudio(req, "Estúdio Clique Duplo");
  const ctx = await alunoComPacote(req, sqlite, loja, "(81) 97444-0000");
  const antes = creditos(sqlite, loja.tenant, ctx.aluno);
  // Direto na função (o banco do teste já está ligado): sem o atraso do
  // token, os 5 cliques andam juntos, como dois pedidos simultâneos no D1.
  const r = await Promise.all(Array.from({ length: 5 }, () => usarCreditoNoAgendamento(loja.tenant, ctx.booking)));
  assert.equal(r.filter((x) => x.ok).length, 1, JSON.stringify(r));
  assert.equal(creditos(sqlite, loja.tenant, ctx.aluno), antes - 1);
});

test("r3 corrida: cancelar duas vezes ao mesmo tempo devolve o crédito uma vez só", async () => {
  const { req, sqlite } = setup();
  const loja = await criarEstudio(req, "Estúdio Estorno");
  const ctx = await alunoComPacote(req, sqlite, loja, "(81) 97555-0000");
  assert.equal((await req("POST", `/api/owner/agendamentos/${ctx.booking}/usar-credito`, {}, loja.auth)).status, 200);
  const antes = creditos(sqlite, loja.tenant, ctx.aluno);
  await Promise.all([
    ...Array.from({ length: 3 }, (_, i) => req("POST", `/api/public/agendamentos/${ctx.identifier}/cancelar?tenant=${loja.tenant}`, { telefone: "(81) 97555-0000" }, { "cf-connecting-ip": `203.0.113.${210 + i}` })),
    ...Array.from({ length: 3 }, () => req("PATCH", `/api/owner/agendamentos/${ctx.booking}/status`, { status: "cancelado" }, loja.auth)),
  ]);
  assert.equal(creditos(sqlite, loja.tenant, ctx.aluno), antes + 1);
});

test("r3 corrida: reservas simultâneas não passam da capacidade da turma", async () => {
  const { req, sqlite } = setup();
  const loja = await criarEstudio(req, "Estúdio Lotado");
  const { aula, professor } = await primeiros(req, loja.tenant);
  sqlite.prepare("UPDATE aulas SET capacidade = 2 WHERE id = ?").run(aula);
  const data = proximoDiaUtil();
  const r = await Promise.all(Array.from({ length: 8 }, (_, i) =>
    req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
      nome: `Aluna ${i}`, telefone: `(81) 97666-${String(1000 + i)}`, aula_id: aula, professor_id: professor, data, hora: "09:00", termo_aceito: true,
    }, { "cf-connecting-ip": `203.0.113.${150 + i}` })));
  assert.ok(r.every((x) => x.status === 201), JSON.stringify(r.map((x) => x.body)));
  const n = (sqlite.prepare("SELECT COUNT(*) as n FROM agendamentos WHERE tenant_id = ? AND aula_id = ? AND scheduled_date = ? AND start_time = '09:00' AND status = 'agendado'").get(loja.tenant, aula, data) as { n: number }).n;
  assert.equal(n, 2);
});

test("r3 corrida: dois agendamentos do painel com o último crédito não deixam saldo negativo", async () => {
  const { req, sqlite } = setup();
  const loja = await criarEstudio(req, "Estúdio Último Crédito");
  const ctx = await alunoComPacote(req, sqlite, loja, "(81) 97777-0000");
  sqlite.prepare("UPDATE pacotes_alunos SET creditos_restantes = 1 WHERE tenant_id = ? AND aluno_id = ?").run(loja.tenant, ctx.aluno);
  const r = await Promise.all(["10:00", "11:00", "12:00"].map((hora) => createBooking({
    tenant: loja.tenant, nome: "Aluna Pacote", telefone: "(81) 97777-0000", aulaId: ctx.aula, professorId: ctx.professor,
    data: proximoDiaUtil(), hora, termoAceito: true, origem: "painel",
  }, {})));
  assert.ok(r.every((x) => x.ok), JSON.stringify(r));
  assert.equal(creditos(sqlite, loja.tenant, ctx.aluno), 0);
  const pagos = (sqlite.prepare("SELECT COUNT(*) as n FROM agendamentos WHERE tenant_id = ? AND aluno_id = ? AND credito_origem = 'pacote'").get(loja.tenant, ctx.aluno) as { n: number }).n;
  assert.equal(pagos, 1);
});

test("r3 crédito: sinal já confirmado não some do caixa ao usar o pacote", async () => {
  const { req, sqlite } = setup();
  const loja = await criarEstudio(req, "Estúdio Sinal Pago");
  const ctx = await alunoComPacote(req, sqlite, loja, "(81) 97888-0000");
  sqlite.prepare("UPDATE agendamentos SET sinal_valor = 15, sinal_status = 'confirmado' WHERE id = ?").run(ctx.booking);
  assert.equal((await req("POST", `/api/owner/agendamentos/${ctx.booking}/usar-credito`, {}, loja.auth)).status, 200);
  const row = sqlite.prepare("SELECT sinal_valor, sinal_status FROM agendamentos WHERE id = ?").get(ctx.booking) as { sinal_valor: number; sinal_status: string };
  assert.deepEqual({ ...row }, { sinal_valor: 15, sinal_status: "confirmado" });
});

/* ---------- 8. Baixos da rodada 2 ---------- */

test("r3 suporte/plano: segredo errado tem limite", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "suporte-segredo-longo-e-aleatorio-123" });
  const r = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    req("POST", "/api/suporte/plano", { tenant: "default", plano: "pago" }, { "x-facin-suporte": `errado-${i}`, "cf-connecting-ip": "203.0.113.200" })));
  assert.ok(r.some((x) => x.status === 429), JSON.stringify(r.map((x) => x.status)));
});

test("r3 PIN: login num estúdio que não existe não cria linha de tentativa", async () => {
  const { req, sqlite } = setup();
  for (let i = 0; i < 5; i++) await req("POST", `/api/owner/login?tenant=inventado-${i}`, { pin: "123456" });
  const n = (sqlite.prepare("SELECT COUNT(*) as n FROM tentativas_login WHERE chave LIKE 'pin:inventado-%'").get() as { n: number }).n;
  assert.equal(n, 0);
});

test("r3 migração: estúdio antigo só com professores ou só com plano pago ganha a linha em tenants", () => {
  const migracao = readFileSync(new URL("./migrations/006-seguranca.sql", import.meta.url), "utf-8");
  const { sqlite } = makeTestDb();
  sqlite.prepare("INSERT INTO professores (tenant_id, name) VALUES ('so-professor', 'Prof')").run();
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id, plano) VALUES ('so-pago', 'pago')").run();
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id, plano) VALUES ('so-gratis', 'gratis')").run();
  const inserts = migracao.split(";").map((s) => s.replace(/^\s*--.*$/gm, "").trim()).filter((s) => s.startsWith("INSERT"));
  for (const s of inserts) sqlite.exec(s);
  const tem = (t: string) => Boolean(sqlite.prepare("SELECT 1 FROM tenants WHERE tenant_id = ?").get(t));
  assert.ok(tem("so-professor"));
  assert.ok(tem("so-pago"));
  assert.ok(!tem("so-gratis"), "a vitrine cria plano grátis para qualquer ?tenant=: não é estúdio");
});
