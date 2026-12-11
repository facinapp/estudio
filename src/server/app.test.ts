import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Próximo dia de semana (seg–sex) a partir de amanhã; sábado abre mais tarde. */
function nextWorkday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 || d.getDay() === 6);
  return isoOf(d);
}

/** Próximo domingo. */
function nextSunday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() !== 0);
  return isoOf(d);
}

function setup(envExtra: Record<string, unknown> = {}) {
  const { db } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(headers ?? {}) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { app, env, req };
}

const BOOKING = (over: Record<string, unknown> = {}) => JSON.stringify({
  nome: "Teste Aluna", telefone: "(81) 99999-8888",
  aula_id: 1, professor_id: 1, data: nextWorkday(), hora: "08:00",
  termo_aceito: true, ...over,
});

test("API: seed do piloto carrega aulas, professores, produtos e pacotes", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/public/aulas");
  assert.equal(res.status, 200);
  assert.equal(body.aulas.length, 8);
  const yoga = body.aulas.find((a: any) => a.name === "Yoga Flow");
  assert.equal(yoga.price, 45);
  assert.equal(yoga.capacidade, 15);
  const prof = await req("/api/public/professores");
  assert.equal(prof.body.professores.length, 4);
  assert.ok(prof.body.professores.some((p: any) => p.name === "Camila Duarte"));
  const pacotes = await req("/api/public/pacotes");
  assert.equal(pacotes.body.pacotes.length, 4);
  assert.equal(pacotes.body.pacotes[0].nome, "Pacote 4 aulas");
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.pix.configurado, false);
});

test("API: agendamento público cria AGD-N com termo e código", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/public/agendamentos", { method: "POST", body: BOOKING() });
  assert.equal(res.status, 201);
  assert.equal(body.identifier, "AGD-1");
  assert.equal(body.booking.status, "agendado");
  assert.equal(body.total, 45);
  assert.equal(body.booking.start_time, "08:00");
  assert.equal(body.booking.end_time, "09:00");
  assert.equal(body.sinal_valor, 0);
  assert.equal(body.pix_payload, "");
  assert.equal(body.credito_origem, "avulso");
  const meus = await req("/api/public/meus-agendamentos?telefone=(81) 99999-8888");
  assert.equal(meus.body.agendamentos.length, 1);
  assert.equal(meus.body.agendamentos[0].identifier, "AGD-1");
});

test("API: agendamento rejeita telefone sem DDD, termo não aceito e domingo fechado", async () => {
  const { req } = setup();
  const noDdd = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ telefone: "99999-8888" }) });
  assert.equal(noDdd.res.status, 400);
  const noTermo = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ termo_aceito: false }) });
  assert.equal(noTermo.res.status, 400);
  const domingo = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ data: nextSunday() }) });
  assert.equal(domingo.res.status, 400);
  assert.ok(String(domingo.body.error).includes("não abre"));
  const noAula = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ aula_id: 99 }) });
  assert.equal(noAula.res.status, 400);
});

test("API: disponibilidade lista horários com vagas; domingo vem vazio", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const t0 = Date.now();
  const { res, body } = await req(`/api/public/disponibilidade?aula_id=1&professor_id=1&data=${date}`);
  const elapsed = Date.now() - t0;
  assert.equal(res.status, 200);
  assert.ok(elapsed < 2000, `disponibilidade demorou ${elapsed}ms`);
  assert.ok(body.horarios.some((h: any) => h.hora === "08:00"));
  assert.ok(body.horarios.some((h: any) => h.hora === "07:00"));
  assert.equal(body.horarios.find((h: any) => h.hora === "08:00").vagas_restantes, 15);
  assert.ok(!body.horarios.some((h: any) => h.hora === "20:30")); // 60 min não cabe antes das 21:00
  const sunday = await req(`/api/public/disponibilidade?aula_id=1&professor_id=1&data=${nextSunday()}`);
  assert.deepEqual(sunday.body.horarios, []);
  // Qualquer professor (professor_id=0) também fica abaixo de 2s.
  const t1 = Date.now();
  const any = await req(`/api/public/disponibilidade?aula_id=1&professor_id=0&data=${date}`);
  assert.equal(any.res.status, 200);
  assert.ok(Date.now() - t1 < 2000);
  assert.ok(any.body.horarios.length > 0);
});

test("API: capacidade da turma — 9ª reserva cai na lista de espera; cancelar promove", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const payload = (i: number) => JSON.stringify({
    nome: `Aluna ${i}`, telefone: `(81) 99999-00${String(i).padStart(2, "0")}`,
    aula_id: 2, professor_id: 2, data: date, hora: "08:00", termo_aceito: true,
  });
  for (let i = 1; i <= 8; i++) {
    const r = await req("/api/public/agendamentos", { method: "POST", body: payload(i) });
    assert.equal(r.res.status, 201, `reserva ${i}`);
    assert.equal(r.body.lista_espera, false);
  }
  const nona = await req("/api/public/agendamentos", { method: "POST", body: payload(9) });
  assert.equal(nona.res.status, 201);
  assert.equal(nona.body.lista_espera, true);
  assert.equal(nona.body.identifier, "AGD-9");
  // Cancelar uma das 8 promove a 9ª.
  const cancel = await req("/api/public/agendamentos/AGD-1/cancelar", {
    method: "POST", body: JSON.stringify({ telefone: "(81) 99999-0001" }),
  });
  assert.equal(cancel.res.status, 200);
  const lista = await req(`/api/owner/agendamentos?data=${date}`);
  const promovida = lista.body.agendamentos.find((b: any) => b.identifier === "AGD-9");
  assert.equal(promovida.status, "agendado");
  const cancelada = lista.body.agendamentos.find((b: any) => b.identifier === "AGD-1");
  assert.equal(cancelada.status, "cancelado");
});

test("API: filtro por tenant_id isola os dados", async () => {
  const { req } = setup();
  const created = await req("/api/public/agendamentos", { method: "POST", body: BOOKING() });
  assert.equal(created.res.status, 201);
  const mine = await req("/api/owner/agendamentos");
  assert.equal(mine.body.agendamentos.length, 1);
  const other = await req("/api/owner/agendamentos", undefined, { "x-facin-tenant": "outro-estudio" });
  assert.equal(other.body.agendamentos.length, 0);
  const svc = await req("/api/owner/aulas", {
    method: "POST",
    body: JSON.stringify({ name: "Aula da outra", duration: 30, price: 10, capacidade: 5 }),
  }, { "x-facin-tenant": "outro-estudio" });
  assert.equal(svc.res.status, 201);
  const mineAulas = await req("/api/public/aulas");
  assert.ok(!mineAulas.body.aulas.some((a: any) => a.name === "Aula da outra"));
});

test("API: transições de status e conclusão com comissão travada", async () => {
  const { req } = setup();
  const created = await req("/api/public/agendamentos", { method: "POST", body: BOOKING() });
  const id = created.body.booking.id as number;
  // Pular direto para concluído é recusado.
  const skip = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }) });
  assert.equal(skip.res.status, 400);
  // Confirmar, depois concluir sem forma de pagamento é recusado.
  const confirm = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  assert.equal(confirm.res.status, 200);
  const noPay = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido" }) });
  assert.equal(noPay.res.status, 400);
  const done = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }) });
  assert.equal(done.res.status, 200);
  assert.equal(done.body.booking.status, "concluido");
  // Camila tem 30% de comissão sobre R$ 45 = R$ 13,50.
  assert.equal(done.body.booking.comissao_valor, 13.5);
  assert.equal(done.body.booking.forma_pagamento, "pix");
  // Terminal: não sai de concluído.
  const back = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  assert.equal(back.res.status, 400);
});

test("API: venda de produto baixa o estoque, nunca negativo", async () => {
  const { req } = setup();
  const created = await req("/api/public/agendamentos", { method: "POST", body: BOOKING() });
  const id = created.body.booking.id as number;
  const tooMuch = await req(`/api/owner/agendamentos/${id}/produtos`, { method: "POST", body: JSON.stringify({ produto_id: 1, quantidade: 13, forma_pagamento: "pix" }) });
  assert.equal(tooMuch.res.status, 409);
  const ok = await req(`/api/owner/agendamentos/${id}/produtos`, { method: "POST", body: JSON.stringify({ produto_id: 1, quantidade: 2, forma_pagamento: "pix" }) });
  assert.equal(ok.res.status, 201);
  const produtos = await req("/api/owner/produtos");
  assert.equal(produtos.body.produtos.find((p: any) => p.id === 1).stock, 10);
  const detalhe = await req(`/api/owner/agendamentos/${id}`);
  assert.equal(detalhe.body.produtos.length, 1);
  assert.equal(detalhe.body.produtos[0].quantidade, 2);
});

test("API: caixa do dia soma aulas concluídas por forma de pagamento", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const created = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ data: date }) });
  const id = created.body.booking.id as number;
  await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  const before = await req(`/api/owner/caixa?data=${date}`);
  assert.equal(before.body.total, 0);
  await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }) });
  const after = await req(`/api/owner/caixa?data=${date}`);
  assert.equal(after.body.total, 45);
  assert.equal(after.body.por_forma.pix, 45);
  assert.equal(after.body.comissao_por_professor[0].comissao, 13.5);
  assert.equal(after.body.comissao_por_professor[0].professor_name, "Camila Duarte");
  const resumo = await req(`/api/owner/resumo?data=${date}`);
  assert.equal(resumo.body.total, 1);
  assert.equal(resumo.body.receita, 45);
});

test("API: privacidade e health respondem", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/health");
  assert.equal(res.status, 200);
  assert.equal(body.app, "facin-estudio");
  const priv = await req("/privacidade");
  assert.equal(priv.res.status, 200);
});

// ── Guarda do dono (Cloudflare Access) ─────────────────────────────

test("guarda: com AUD placeholder, /api/owner/* segue em modo piloto aberto", async () => {
  const { req } = setup({
    CF_ACCESS_TEAM_DOMAIN: "facin.cloudflareaccess.com",
    CF_ACCESS_AUD: "PREENCHER_APOS_ACCESS",
  });
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.res.status, 200);
  const pub = await req("/api/public/aulas");
  assert.equal(pub.res.status, 200);
});

test("guarda: com Access configurado, /api/owner/* sem JWT é 401; rotas públicas seguem 200", async () => {
  const { req } = setup({
    CF_ACCESS_TEAM_DOMAIN: "facin.cloudflareaccess.com",
    CF_ACCESS_AUD: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2",
  });
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.res.status, 401);
  const caixa = await req("/api/owner/caixa");
  assert.equal(caixa.res.status, 401);
  const pub = await req("/api/public/aulas");
  assert.equal(pub.res.status, 200);
  assert.equal(pub.body.aulas.length, 8);
  const health = await req("/api/health");
  assert.equal(health.res.status, 200);
});

test("guarda: sem Access configurado, rotas do dono seguem em modo piloto aberto", async () => {
  const { req } = setup();
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.res.status, 200);
  const produtos = await req("/api/owner/produtos");
  assert.equal(produtos.res.status, 200);
});
