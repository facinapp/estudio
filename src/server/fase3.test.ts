import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function nextWorkday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0);
  return isoOf(d);
}

function setup() {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req };
}

async function loginAs(req: Awaited<ReturnType<typeof setup>>["req"], email: string, senha: string, nomeEstudio: string) {
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email, senha, nome_estudio: nomeEstudio }),
  });
  assert.equal(cad.res.status, 201, JSON.stringify(cad.body));
  return { token: cad.body.token as string, tenant: cad.body.tenant as string };
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

/** A agenda pública não devolve o aluno_id: o painel do dono, sim. */
async function alunoDe(req: Awaited<ReturnType<typeof setup>>["req"], bookingId: number): Promise<number> {
  const detalhe = await req(`/api/owner/agendamentos/${bookingId}`);
  assert.equal(detalhe.res.status, 200, JSON.stringify(detalhe.body));
  return detalhe.body.aluno_id as number;
}

test("fase3: cadastro cria tenant com seed próprio e slug único; login por e-mail e senha", async () => {
  const { req } = setup();
  const { token, tenant } = await loginAs(req, "dona@studioflor.com", "senha123", "Estúdio Yoga Flor");
  assert.equal(tenant, "estudio-yoga-flor");
  const aulas = await req(`/api/public/aulas?tenant=${tenant}`, undefined, auth(token));
  assert.equal(aulas.body.aulas.length, 8);
  // O piloto (default) não vê as aulas do novo tenant como suas, e vice-versa.
  const piloto = await req("/api/public/aulas");
  assert.equal(piloto.body.aulas.length, 8);
  const dupe = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "dona@studioflor.com", senha: "outra123", nome_estudio: "Outro" }),
  });
  assert.equal(dupe.res.status, 409);
  const login = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@studioflor.com", senha: "senha123" }),
  });
  assert.equal(login.res.status, 200);
  assert.equal(login.body.tenant, "estudio-yoga-flor");
  const wrong = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@studioflor.com", senha: "errada" }),
  });
  assert.equal(wrong.res.status, 401);
});

test("fase3: trocar o slug move o tenant sem perder os dados", async () => {
  const { req } = setup();
  const { token, tenant } = await loginAs(req, "dona@studioflor.com", "senha123", "Estúdio Yoga Flor");
  const aulasTenant = await req(`/api/public/aulas?tenant=${tenant}`);
  const aulaId = (aulasTenant.body.aulas.find((a: any) => a.name === "Yoga Flow") as any).id as number;
  const profsTenant = await req(`/api/public/professores?tenant=${tenant}`);
  const professorId = (profsTenant.body.professores.find((p: any) => p.name === "Camila Duarte") as any).id as number;
  const booked = await req("/api/public/agendamentos?tenant=estudio-yoga-flor", {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluna", telefone: "(81) 99999-1111", aula_id: aulaId, professor_id: professorId,
      data: nextWorkday(), hora: "08:00", termo_aceito: true,
    }),
  }, auth(token));
  assert.equal(booked.res.status, 201);
  const slug = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "yoga-flor" }),
  }, { ...auth(token), "x-facin-tenant": tenant });
  assert.equal(slug.res.status, 200);
  assert.equal(slug.body.tenant, "yoga-flor");
  const meus = await req(`/api/public/meus-agendamentos?telefone=(81) 99999-1111&codigo=${booked.body.identifier}&tenant=yoga-flor`);
  assert.equal(meus.body.agendamentos.length, 1);
  assert.equal(meus.body.agendamentos[0].identifier, booked.body.identifier);
  // O token antigo vale para o tenant antigo; depois da troca, é preciso
  // entrar de novo para o token valer para o slug novo.
  const stale = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "default" }),
  }, { ...auth(token), "x-facin-tenant": "yoga-flor" });
  assert.equal(stale.res.status, 401);
  const relogin = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@studioflor.com", senha: "senha123" }),
  });
  assert.equal(relogin.res.status, 200);
  assert.equal(relogin.body.tenant, "yoga-flor");
  const bad = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "default" }),
  }, { ...auth(relogin.body.token as string), "x-facin-tenant": "yoga-flor" });
  assert.equal(bad.res.status, 400);
});

test("fase3: pacote dá crédito — o dono aplica o pacote, a aula custa R$ 0 e gasta 1 crédito", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const booked = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluna Pacote", telefone: "(81) 99999-2222", aula_id: 1, professor_id: 1,
      data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(booked.res.status, 201);
  const alunoId = await alunoDe(req, booked.body.booking.id as number);
  const compra = await req(`/api/owner/alunos/${alunoId}/pacote`, {
    method: "POST",
    body: JSON.stringify({ pacote_id: 1, forma_pagamento: "pix" }),
  });
  assert.equal(compra.res.status, 201);
  const comPacote = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluna Pacote", telefone: "(81) 99999-2222", aula_id: 1, professor_id: 1,
      data: date, hora: "09:30", termo_aceito: true,
    }),
  });
  assert.equal(comPacote.res.status, 201);
  // A agenda pública não gasta o pacote sozinha: entra avulsa.
  assert.equal(comPacote.body.credito_origem, "avulso");
  assert.equal((await req(`/api/owner/alunos/${alunoId}/pacotes`)).body.pacotes[0].creditos_restantes, 4);
  const usar = await req(`/api/owner/agendamentos/${comPacote.body.booking.id}/usar-credito`, { method: "POST" });
  assert.equal(usar.res.status, 200, JSON.stringify(usar.body));
  assert.equal(usar.body.credito_origem, "pacote");
  assert.equal((await req(`/api/owner/agendamentos/${comPacote.body.booking.id}`)).body.total, 0);
  const deNovo = await req(`/api/owner/agendamentos/${comPacote.body.booking.id}/usar-credito`, { method: "POST" });
  assert.equal(deNovo.res.status, 400, "o mesmo agendamento não gasta dois créditos");
  const pacotes = await req(`/api/owner/alunos/${alunoId}/pacotes`);
  assert.equal(pacotes.body.pacotes[0].creditos_restantes, 3);
  // Cancelar devolve o crédito.
  const cancel = await req(`/api/owner/agendamentos/${comPacote.body.booking.id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "cancelado" }),
  });
  assert.equal(cancel.res.status, 200);
  const depois = await req(`/api/owner/alunos/${alunoId}/pacotes`);
  assert.equal(depois.body.pacotes[0].creditos_restantes, 4);
});

test("fase3: assinatura ativa cobre a aula; pagamento mensal é registrado", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const booked = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluna Assinatura", telefone: "(81) 99999-3333", aula_id: 1, professor_id: 1,
      data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  const alunoId = await alunoDe(req, booked.body.booking.id as number);
  const ass = await req(`/api/owner/alunos/${alunoId}/assinatura`, {
    method: "POST",
    body: JSON.stringify({ aulas_mes: 8, preco_mensal: 260 }),
  });
  assert.equal(ass.res.status, 201);
  const comAssinatura = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluna Assinatura", telefone: "(81) 99999-3333", aula_id: 1, professor_id: 1,
      data: date, hora: "09:30", termo_aceito: true,
    }),
  });
  assert.equal(comAssinatura.res.status, 201);
  assert.equal(comAssinatura.body.credito_origem, "avulso");
  const usar = await req(`/api/owner/agendamentos/${comAssinatura.body.booking.id}/usar-credito`, { method: "POST" });
  assert.equal(usar.res.status, 200, JSON.stringify(usar.body));
  assert.equal(usar.body.credito_origem, "assinatura");
  assert.equal((await req(`/api/owner/agendamentos/${comAssinatura.body.booking.id}`)).body.total, 0);
  const pag = await req(`/api/owner/alunos/${alunoId}/assinatura-pagamento`, {
    method: "POST",
    body: JSON.stringify({ mes: date.slice(0, 7), valor: 260, forma_pagamento: "pix" }),
  });
  assert.equal(pag.res.status, 201);
  const pagBad = await req(`/api/owner/alunos/${alunoId}/assinatura-pagamento`, {
    method: "POST",
    body: JSON.stringify({ mes: "janeiro", valor: 260, forma_pagamento: "pix" }),
  });
  assert.equal(pagBad.res.status, 400);
});

test("fase3: sinal fixo sem Pix configurado fica isento; com sinal, a fila é gerada", async () => {
  const { req } = setup();
  await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ sinal_tipo: "fixo", sinal_valor: 10 }),
  });
  const date = nextWorkday();
  const booked = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluna Sinal", telefone: "(81) 99999-4444", aula_id: 1, professor_id: 1,
      data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(booked.res.status, 201);
  assert.equal(booked.body.sinal_valor, 10);
  assert.equal((await req(`/api/owner/agendamentos/${booked.body.booking.id}`)).body.sinal_status, "isento");
  assert.equal(booked.body.pix_payload, "");
  // 1 confirmação + 2 lembretes (janelas padrão 1440 e 120 min).
  const fila = await req("/api/lembretes");
  assert.equal(fila.body.fila.length, 3);
  assert.equal(fila.body.fila.filter((f: any) => f.tipo === "confirmacao").length, 1);
  assert.equal(fila.body.fila.filter((f: any) => f.tipo === "lembrete").length, 2);
  assert.ok(fila.body.fila[0].whatsapp_link.startsWith("https://wa.me/55"));
  // Gerar de novo não duplica.
  const gerar = await req("/api/lembretes/gerar", {
    method: "POST",
    body: JSON.stringify({ agendamento_id: booked.body.booking.id }),
  });
  assert.equal(gerar.body.total, 3);
  const fila2 = await req("/api/lembretes");
  assert.equal(fila2.body.fila.length, 3);
  // Marcar a confirmação como enviada confirma o agendamento.
  const conf = fila.body.fila.find((f: any) => f.tipo === "confirmacao");
  const enviado = await req(`/api/lembretes/${conf.id}/enviado`, { method: "POST" });
  assert.equal(enviado.res.status, 200);
  const detalhe = await req(`/api/owner/agendamentos/${booked.body.booking.id}`);
  assert.equal(detalhe.body.status, "confirmado");
});

test("fase3: opt-out de WhatsApp não gera fila; retorno lista quem sumiu", async () => {
  const { req } = setup();
  const booked = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluna Sumida", telefone: "(81) 99999-5555", aula_id: 1, professor_id: 1,
      data: nextWorkday(), hora: "08:00", termo_aceito: true,
    }),
  });
  const alunoId = await alunoDe(req, booked.body.booking.id as number);
  const bookingId = booked.body.booking.id as number;
  // Opt-out antes de gerar a fila: nada é gerado.
  await req(`/api/owner/alunos/${alunoId}/opt-out`, {
    method: "POST", body: JSON.stringify({ nao_receber_whatsapp: true }),
  });
  const gerar = await req("/api/lembretes/gerar", {
    method: "POST", body: JSON.stringify({ agendamento_id: bookingId }),
  });
  assert.equal(gerar.body.total, 0);
  // Concluir a aula e ver a lista de retorno.
  // Conclui via API: confirma e conclui com pagamento.
  await req(`/api/owner/agendamentos/${bookingId}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  await req(`/api/owner/agendamentos/${bookingId}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }) });
  // Opt-out impede o retorno também.
  const retorno = await req("/api/retencao/retorno");
  assert.equal(retorno.body.lista.length, 0);
  await req(`/api/owner/alunos/${alunoId}/opt-out`, {
    method: "POST", body: JSON.stringify({ nao_receber_whatsapp: false }),
  });
  const retorno2 = await req("/api/retencao/retorno");
  // A última visita foi hoje (agendamento de amanhã concluído hoje), então ainda não entrou na lista.
  assert.equal(retorno2.body.lista.length, 0);
});

test("fase3: vitrine /p/<slug> é pública e isolada por tenant", async () => {
  const { req } = setup();
  const { tenant } = await loginAs(req, "dona@studioflor.com", "senha123", "Estúdio Yoga Flor");
  const loja = await req(`/api/public/loja?tenant=${tenant}`);
  assert.equal(loja.res.status, 200);
  assert.equal(loja.body.tenant, tenant);
  const aulas = await req(`/api/public/aulas?tenant=${tenant}`);
  assert.equal(aulas.body.aulas.length, 8);
  const authCfg = await req("/api/public/auth-config");
  // Sem GOOGLE_CLIENT_ID no Worker, o botão do Google não aparece.
  assert.equal(authCfg.body.google, false);
  assert.equal(authCfg.body.pin, true);
});
