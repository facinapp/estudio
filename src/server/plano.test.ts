import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";
import { bindDatabase } from "./db.ts";
import {
  mesSaoPaulo, registrarReservaConfirmada, usoDoMes, podeCriarReserva, definirPlano,
} from "./lib/plano.ts";
import { PLANO_CONFIG } from "./lib/plano-config.ts";

const TETO = PLANO_CONFIG.gratis.tetoAlunosAtivos;
const SUPORTE = "segredo-do-suporte";

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function nextWorkday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0);
  return isoOf(d);
}

function setup(extraEnv: Record<string, unknown> = { FACIN_SUPORTE_TOKEN: SUPORTE }) {
  const { db, sqlite } = makeTestDb();
  bindDatabase(db);
  const app = createApp();
  const env = { DB: db as never, ...extraEnv };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req, sqlite };
}

type Req = ReturnType<typeof setup>["req"];

// Cada reserva vem de um IP diferente: o limite da agenda pública (10 por
// hora por IP) tem teste próprio em seguranca.test.ts.
let ipN = 0;
async function reservar(req: Req, telefone: string, hora = "08:00", tenantQS = "") {
  return req(`/api/public/agendamentos${tenantQS}`, {
    method: "POST",
    body: JSON.stringify({
      nome: `Aluno ${telefone.slice(-4)}`, telefone, aula_id: 1, professor_id: 1,
      data: nextWorkday(), hora, termo_aceito: true,
    }),
  }, { "cf-connecting-ip": `203.0.113.${(ipN++ % 250) + 1}` });
}

async function confirmar(req: Req, id: number) {
  return req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
}

async function plano(req: Req) {
  return (await req("/api/owner/plano")).body;
}

/** Enche o livro do mês com alunos ativos fictícios (ids altos). */
async function encherAte(tenant: string, n: number, now: Date) {
  for (let i = 0; i < n; i++) await registrarReservaConfirmada(tenant, 10_000 + i, 0, now);
}

test("plano: contador sobe só na confirmação e uma única vez por aluno no mês", async () => {
  const { req } = setup();
  const a = await reservar(req, "(81) 98888-0001");
  assert.equal(a.res.status, 201);
  assert.equal((await plano(req)).alunos_ativos, 0, "criar reserva não conta");

  assert.equal((await confirmar(req, a.body.booking.id)).res.status, 200);
  assert.equal((await plano(req)).alunos_ativos, 1, "confirmar conta");

  const concl = await req(`/api/owner/agendamentos/${a.body.booking.id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }),
  });
  assert.equal(concl.res.status, 200);
  assert.equal((await plano(req)).alunos_ativos, 1, "concluir a mesma reserva não conta de novo");

  const b = await reservar(req, "(81) 98888-0001", "09:00");
  await confirmar(req, b.body.booking.id);
  assert.equal((await plano(req)).alunos_ativos, 1, "segunda reserva do mesmo aluno não conta de novo");

  const c = await reservar(req, "(81) 98888-0002");
  await confirmar(req, c.body.booking.id);
  const uso = await plano(req);
  assert.equal(uso.alunos_ativos, 2);
  assert.equal(uso.alunos_ativos_lista.length, 2);
});

test("plano: lista de espera não conta; conta quando vira reserva confirmada", async () => {
  const { req, sqlite } = setup();
  await req("/api/public/loja");
  sqlite.prepare("UPDATE aulas SET capacidade = 1 WHERE id = 1").run();
  const cheia = await reservar(req, "(81) 98888-1001");
  const espera = await reservar(req, "(81) 98888-1002");
  assert.equal(espera.body.lista_espera, true);
  await confirmar(req, cheia.body.booking.id);
  assert.equal((await plano(req)).alunos_ativos, 1);
  await req(`/api/owner/agendamentos/${cheia.body.booking.id}/status`, { method: "PATCH", body: JSON.stringify({ status: "cancelado" }) });
  assert.equal((await plano(req)).alunos_ativos, 1, "promover da espera não conta sozinho");
  await confirmar(req, espera.body.booking.id);
  assert.equal((await plano(req)).alunos_ativos, 2);
});

test("plano: virada de mês em São Paulo zera a contagem", async () => {
  setup();
  // 31/01 às 23h em São Paulo ainda é janeiro, embora em UTC já seja fevereiro.
  const fimJaneiro = new Date("2026-02-01T02:00:00Z");
  assert.equal(mesSaoPaulo(fimJaneiro), "2026-01");
  await encherAte("default", 5, fimJaneiro);
  assert.equal((await usoDoMes("default", fimJaneiro)).alunos_ativos, 5);
  const fevereiro = new Date("2026-02-01T04:00:00Z");
  assert.equal(mesSaoPaulo(fevereiro), "2026-02");
  const uso = await usoDoMes("default", fevereiro);
  assert.equal(uso.alunos_ativos, 0);
  assert.equal(uso.estado, "livre");
  assert.equal(await registrarReservaConfirmada("default", 10_000, 0, fevereiro), true, "o mesmo aluno volta a contar no mês novo");
});

test("plano: teto atingido abre carência de 72h sem bloquear nada", async () => {
  const { req } = setup();
  const now = new Date();
  await encherAte("default", TETO - 1, now);
  assert.equal((await plano(req)).estado, "perto");
  await encherAte("default", TETO, now);
  const uso = await plano(req);
  assert.equal(uso.alunos_ativos, TETO);
  assert.equal(uso.estado, "carencia");
  assert.ok(uso.carencia_inicio && uso.carencia_fim);
  const horas = (new Date(uso.carencia_fim).getTime() - new Date(uso.carencia_inicio).getTime()) / 3_600_000;
  assert.equal(horas, 72);
  assert.equal(uso.novos_alunos_pausados, false);
  const novo = await reservar(req, "(81) 98888-2001");
  assert.equal(novo.res.status, 201, "durante a carência, aluno novo segue reservando");
  await confirmar(req, novo.body.booking.id);
  assert.equal((await plano(req)).alunos_ativos, TETO + 1);
});

test("plano: fim da carência pausa só reserva de aluno novo; o resto segue", async () => {
  const { req, sqlite } = setup();
  const ativo = await reservar(req, "(81) 98888-3001");
  await confirmar(req, ativo.body.booking.id);
  const marcadoAntes = await reservar(req, "(81) 98888-3002", "10:00");
  assert.equal(marcadoAntes.res.status, 201);
  await encherAte("default", TETO, new Date());
  const vencida = new Date(Date.now() - 73 * 3_600_000).toISOString();
  sqlite.prepare("UPDATE tenant_plano SET carencia_inicio = ? WHERE tenant_id = 'default'").run(vencida);
  assert.equal((await plano(req)).estado, "pausado");

  const novo = await reservar(req, "(81) 98888-3003");
  assert.equal(novo.res.status, 402);
  assert.equal(novo.body.code, "limite_plano");
  assert.match(novo.body.error, /Fale direto com o estúdio/);

  const painel = await req("/api/owner/agendamentos", {
    method: "POST",
    body: JSON.stringify({ nome: "Novo Painel", telefone: "(81) 98888-3004", aula_id: 1, professor_id: 1, data: nextWorkday(), hora: "11:00" }),
  });
  assert.equal(painel.res.status, 402);
  assert.match(painel.body.error, /carência/);

  const deNovo = await reservar(req, "(81) 98888-3001", "09:00");
  assert.equal(deNovo.res.status, 201, "aluno já ativo no mês segue reservando");

  assert.equal((await confirmar(req, marcadoAntes.body.booking.id)).res.status, 200, "agenda já marcada segue");
  const concl = await req(`/api/owner/agendamentos/${marcadoAntes.body.booking.id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "dinheiro" }),
  });
  assert.equal(concl.res.status, 200, "atendimento em andamento conclui");
  assert.equal((await req("/api/owner/caixa")).res.status, 200, "caixa nunca trava");
  assert.equal((await req("/api/owner/alunos")).res.status, 200, "leitura nunca trava");
  assert.equal((await req("/api/owner/agendamentos")).res.status, 200);
});

test("plano: plano pago não bloqueia nunca e não tem teto", async () => {
  const { req, sqlite } = setup();
  const ativ = await req("/api/suporte/plano", {
    method: "POST", body: JSON.stringify({ tenant: "default", plano: "pago", observacao: "ativado pelo suporte" }),
  }, { "x-facin-suporte": SUPORTE });
  assert.equal(ativ.res.status, 200);
  assert.equal(ativ.body.plano, "pago");
  assert.equal(ativ.body.origem, "manual");
  assert.ok(ativ.body.ativado_em);
  await encherAte("default", TETO * 4, new Date());
  sqlite.prepare("UPDATE tenant_plano SET carencia_mes = ?, carencia_inicio = ?").run(mesSaoPaulo(), new Date(Date.now() - 500 * 3_600_000).toISOString());
  const uso = await plano(req);
  assert.equal(uso.estado, "ilimitado");
  assert.equal(uso.teto, null);
  assert.equal(uso.novos_alunos_pausados, false);
  assert.equal(uso.recursos.portal_professor, true);
  assert.equal((await reservar(req, "(81) 98888-4001")).res.status, 201);
  const muitoDepois = new Date(Date.now() + 30 * 24 * 3_600_000);
  assert.equal(await podeCriarReserva("default", null, muitoDepois), true);
});

test("plano: tenant A não enxerga nem afeta o uso do tenant B", async () => {
  setup();
  const now = new Date();
  await encherAte("estudio-a", TETO + 3, now);
  await definirPlano("estudio-a", "gratis");
  const a = await usoDoMes("estudio-a", now);
  const b = await usoDoMes("estudio-b", now);
  assert.equal(a.alunos_ativos, TETO + 3);
  assert.equal(a.estado, "carencia");
  assert.equal(b.alunos_ativos, 0);
  assert.equal(b.estado, "livre");
  assert.equal(b.carencia_inicio, null);
  const depois = new Date(now.getTime() + 80 * 3_600_000);
  if (mesSaoPaulo(depois) === mesSaoPaulo(now)) {
    assert.equal(await podeCriarReserva("estudio-a", null, depois), false);
  }
  assert.equal(await podeCriarReserva("estudio-b", null, depois), true);
  await definirPlano("estudio-b", "pago");
  assert.equal((await usoDoMes("estudio-a", now)).plano, "gratis", "ativar B não muda A");
});

test("plano: o painel só mostra o uso do próprio estúdio", async () => {
  const { req } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST", body: JSON.stringify({ email: "dona@a.com", senha: "senha123", nome_estudio: "Estúdio A" }),
  });
  const token = cad.body.token as string;
  await encherAte("default", 7, new Date());
  const meu = await req("/api/owner/plano", undefined, { authorization: `Bearer ${token}`, "x-facin-tenant": "default" });
  assert.equal(meu.res.status, 401, "token de A não lê o plano do default");
  const proprio = await req("/api/owner/plano", undefined, { authorization: `Bearer ${token}`, "x-facin-tenant": cad.body.tenant });
  assert.equal(proprio.res.status, 200);
  assert.equal(proprio.body.alunos_ativos, 0);
});

test("plano: marca facin aparece no grátis e some no pago", async () => {
  const { req, sqlite } = setup();
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.marca_facin, true);
  const reserva = await reservar(req, "(81) 98888-5001");
  assert.equal(reserva.body.marca_facin, true);
  sqlite.prepare("UPDATE aulas SET capacidade = 1 WHERE id = 1").run();
  const espera = await reservar(req, "(81) 98888-5002");
  assert.equal(espera.body.lista_espera, true);
  assert.equal(espera.body.marca_facin, true, "tela de lista de espera também leva a marca");
  assert.equal((await plano(req)).linha_marca, "Aula reservada com o facin");

  await req("/api/suporte/plano", { method: "POST", body: JSON.stringify({ tenant: "default", plano: "pago" }) }, { "x-facin-suporte": SUPORTE });
  assert.equal((await req("/api/public/loja")).body.marca_facin, false);
  sqlite.prepare("UPDATE aulas SET capacidade = 12 WHERE id = 1").run();
  assert.equal((await reservar(req, "(81) 98888-5003", "09:00")).body.marca_facin, false);
});

test("plano: ativação manual exige o segredo do suporte", async () => {
  const semSegredo = setup({});
  const off = await semSegredo.req("/api/suporte/plano", { method: "POST", body: JSON.stringify({ tenant: "default", plano: "pago" }) }, { "x-facin-suporte": "qualquer" });
  assert.equal(off.res.status, 404);

  const { req } = setup();
  const errado = await req("/api/suporte/plano", { method: "POST", body: JSON.stringify({ tenant: "default", plano: "pago" }) }, { "x-facin-suporte": "errado" });
  assert.equal(errado.res.status, 403);
  const planoRuim = await req("/api/suporte/plano", { method: "POST", body: JSON.stringify({ tenant: "default", plano: "ouro" }) }, { "x-facin-suporte": SUPORTE });
  assert.equal(planoRuim.res.status, 400);
  assert.equal((await plano(req)).plano, "gratis");
});
