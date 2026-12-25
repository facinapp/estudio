import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";

// Proteções antes da venda no thelinkpays: um estranho que se cadastra nunca
// alcança os dados de outro estúdio. Aqui o pedido vai SEM o token automático
// dos outros testes: cada chamada leva só o que o teste passa.

function proximoDiaUtil(dias = 1): string {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function setup(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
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
  const r = await req("POST", "/api/auth/cadastro", {
    email: `dona${n}@estudio.com`, senha: "senha123", nome_estudio: nome,
  }, { "cf-connecting-ip": `198.51.100.${n}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant = r.body.tenant as string;
  return { tenant, email: `dona${n}@estudio.com`, auth: { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

async function primeiros(req: ReturnType<typeof setup>["req"], tenant: string) {
  const a = await req("GET", `/api/public/aulas?tenant=${tenant}`);
  const p = await req("GET", `/api/public/professores?tenant=${tenant}`);
  return { aula: a.body.aulas[0].id as number, professor: p.body.professores[0].id as number };
}

function jwtSemAssinatura(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none", typ: "JWT" })}.${b64(payload)}.`;
}

test("google: token forjado com o e-mail da dona não entra; sem GOOGLE_CLIENT_ID, 503", async (t) => {
  const original = globalThis.fetch;
  // O Google recusa o token forjado (tokeninfo responde 400).
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: "invalid_token" }), { status: 400 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  const forjado = jwtSemAssinatura({ sub: "x", email: "dona1@estudio.com", email_verified: true });

  const desligado = setup();
  const semId = await desligado.req("POST", "/api/auth/google", { id_token: forjado });
  assert.equal(semId.status, 503);

  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const vitima = await criarEstudio(req, "Estúdio da Vítima");
  const r = await req("POST", "/api/auth/google", { id_token: jwtSemAssinatura({ sub: "x", email: vitima.email }) });
  assert.equal(r.status, 401);
  assert.equal(r.body.token, undefined);
  const conta = sqlite.prepare("SELECT google_sub FROM tenant_contas WHERE email = ?").get(vitima.email) as { google_sub: string };
  assert.equal(conta.google_sub, "", "o token forjado gravou google_sub na conta da vítima");
});

test("setup: PIN de outro estúdio dá 404; estúdio cadastrado sem token não ganha PIN", async () => {
  const { req, sqlite } = setup();
  const naoExiste = await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-tenant": "estudio-alheio" });
  assert.equal(naoExiste.status, 404);
  const vitima = await criarEstudio(req, "Estúdio Alvo");
  const ataque = await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(ataque.status, 404);
  const row = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?").get(vitima.tenant) as { pin_hash: string };
  assert.equal(row.pin_hash, "", "o PIN do estúdio foi sobrescrito sem login");
  const login = await req("POST", "/api/owner/login", { pin: "123456" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(login.status, 401);
  // Sem o segredo do suporte, o `default` também não cria PIN sem token.
  const piloto = await req("POST", "/api/owner/setup", { pin: "123456" });
  assert.equal(piloto.status, 404);
  // Logado na conta (e com a senha), o dono cria o PIN do próprio estúdio (uma vez só).
  const proprio = await req("POST", "/api/owner/setup", { pin: "432100", senha: "senha123" }, vitima.auth);
  assert.equal(proprio.status, 200, JSON.stringify(proprio.body));
  // Criar o PIN troca o segredo: o token antigo cai; com o novo, o 2º setup dá 409.
  assert.equal((await req("GET", "/api/owner/me", undefined, vitima.auth)).status, 401);
  const novo = { authorization: `Bearer ${proprio.body.token}`, "x-facin-tenant": vitima.tenant };
  const troca = await req("POST", "/api/owner/setup", { pin: "999999", senha: "senha123" }, novo);
  assert.equal(troca.status, 409);
  const entra = await req("POST", "/api/owner/login", { pin: "432100" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(entra.status, 200);
});

test("guarda: sem token é 401 mesmo sem PIN; token de outro estúdio também", async () => {
  const { req } = setup();
  const semNada = await req("GET", "/api/owner/resumo");
  assert.equal(semNada.status, 401);
  const a = await criarEstudio(req, "Estúdio A");
  const b = await criarEstudio(req, "Estúdio B");
  assert.equal((await req("GET", "/api/owner/alunos", undefined, { "x-facin-tenant": a.tenant })).status, 401);
  assert.equal((await req("GET", "/api/settings", undefined, { "x-facin-tenant": a.tenant })).status, 401);
  const cruzado = await req("GET", "/api/owner/alunos", undefined, { authorization: b.auth.authorization, "x-facin-tenant": a.tenant });
  assert.equal(cruzado.status, 401);
  assert.equal((await req("GET", "/api/owner/alunos", undefined, a.auth)).status, 200);
  // Rotas do Access e a criação de tenant por e-mail saíram.
  assert.equal((await req("POST", "/api/auth/access/token", {})).status, 401);
  const tenants = await req("POST", "/api/auth/tenants", { nome_estudio: "Invasor", email: a.email }, b.auth);
  assert.equal(tenants.status, 404);
  assert.equal(tenants.body.tenant, undefined);
});

test("limite: 5 PINs errados bloqueiam o 6º, até o certo; senha e cadastro também", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246810" }, { "x-facin-suporte": "segredo-do-suporte" })).status, 200);
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/owner/login", { pin: "1111" }, { "cf-connecting-ip": "203.0.113.9" });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/owner/login", { pin: "246810" }, { "cf-connecting-ip": "203.0.113.10" });
  assert.equal(bloqueado.status, 429);
  assert.match(String(bloqueado.body.error), /tentativas|minuto/i);

  const loja = await criarEstudio(req, "Estúdio Senha");
  for (let i = 0; i < 5; i++) {
    assert.equal((await req("POST", "/api/auth/login", { email: loja.email, senha: "errada99" })).status, 401);
  }
  assert.equal((await req("POST", "/api/auth/login", { email: loja.email, senha: "senha123" })).status, 429);

  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/auth/cadastro", { email: `spam${i}@x.com`, senha: "senha123", nome_estudio: `Spam ${i}` }, { "cf-connecting-ip": "203.0.113.50" });
    assert.equal(r.status, 201);
  }
  const sexto = await req("POST", "/api/auth/cadastro", { email: "spam9@x.com", senha: "senha123", nome_estudio: "Spam 9" }, { "cf-connecting-ip": "203.0.113.50" });
  assert.equal(sexto.status, 429);
});

test("limite: hash antigo (SHA-256) entra e vira PBKDF2 no login", async () => {
  const { req, sqlite } = setup();
  const loja = await criarEstudio(req, "Estúdio Legado");
  const sal = "00112233445566778899aabbccddeeff";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${sal}:senha123`));
  const legado = `${sal}$${Buffer.from(digest).toString("hex")}`;
  sqlite.prepare("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?").run(legado, loja.email);
  const ok = await req("POST", "/api/auth/login", { email: loja.email, senha: "senha123" });
  assert.equal(ok.status, 200);
  const row = sqlite.prepare("SELECT senha_hash FROM tenant_contas WHERE email = ?").get(loja.email) as { senha_hash: string };
  assert.ok(row.senha_hash.startsWith("pbkdf2$"), row.senha_hash);
});

test("isolamento: remarcar com professor de outro estúdio é recusado e nomes alheios não vazam", async () => {
  const { req, sqlite } = setup();
  const a = await criarEstudio(req, "Estúdio Isola A");
  const b = await criarEstudio(req, "Estúdio Isola B");
  const doA = await primeiros(req, a.tenant);
  const doB = await primeiros(req, b.tenant);
  sqlite.prepare("UPDATE professores SET name = 'Professora Secreta' WHERE id = ?").run(doB.professor);
  const data = proximoDiaUtil();
  const marcado = await req("POST", `/api/public/agendamentos?tenant=${a.tenant}`, {
    nome: "Aluna A", telefone: "(81) 99999-1000", aula_id: doA.aula, professor_id: doA.professor,
    data, hora: "08:00", termo_aceito: true,
  });
  assert.equal(marcado.status, 201, JSON.stringify(marcado.body));
  const remarcar = await req("POST", `/api/public/agendamentos/${marcado.body.identifier}/remarcar?tenant=${a.tenant}`, {
    telefone: "(81) 99999-1000", data, hora: "10:00", professor_id: doB.professor,
  });
  assert.equal(remarcar.status, 400);
  const salvo = sqlite.prepare("SELECT professor_id FROM agendamentos WHERE identifier = ? AND tenant_id = ?").get(marcado.body.identifier, a.tenant) as { professor_id: number };
  assert.equal(salvo.professor_id, doA.professor);

  // Uma linha antiga que aponte para o professor de B não mostra o nome dele no painel de A.
  sqlite.prepare("UPDATE agendamentos SET professor_id = ? WHERE identifier = ? AND tenant_id = ?").run(doB.professor, marcado.body.identifier, a.tenant);
  const lista = await req("GET", "/api/owner/agendamentos", undefined, a.auth);
  assert.equal(lista.status, 200);
  assert.ok(!JSON.stringify(lista.body).includes("Professora Secreta"), "nome do professor de outro estúdio vazou");
});

test("público: só o telefone não lista nada; código + telefone devolve só data, hora, aula e professor", async () => {
  const { req } = setup();
  const loja = await criarEstudio(req, "Estúdio Privado");
  const { aula, professor } = await primeiros(req, loja.tenant);
  const r = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Maria Sigilo", telefone: "(81) 98888-7777", aula_id: aula, professor_id: professor,
    data: proximoDiaUtil(), hora: "09:00", termo_aceito: true, observacoes: "hérnia de disco",
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  for (const proibido of ["hérnia", "Maria Sigilo", "81988887777", "observacoes", "aluno_id"]) {
    assert.ok(!JSON.stringify(r.body.booking).includes(proibido), `a reserva devolveu ${proibido}`);
  }
  const soTelefone = await req("GET", `/api/public/meus-agendamentos?telefone=81988887777&tenant=${loja.tenant}`);
  assert.equal(soTelefone.status, 400);
  assert.equal(soTelefone.body.agendamentos, undefined, "só o telefone listou os agendamentos");
  const outroTel = await req("GET", `/api/public/meus-agendamentos?telefone=81911112222&codigo=${r.body.identifier}&tenant=${loja.tenant}`);
  assert.deepEqual(outroTel.body.agendamentos, []);
  const meus = await req("GET", `/api/public/meus-agendamentos?telefone=81988887777&codigo=${r.body.identifier}&tenant=${loja.tenant}`);
  assert.equal(meus.status, 200);
  assert.equal(meus.body.agendamentos.length, 1);
  const texto = JSON.stringify(meus.body);
  for (const proibido of ["hérnia", "Maria Sigilo", "81988887777", "observacoes", "sinal_pix", "total"]) {
    assert.ok(!texto.includes(proibido), `vazou ${proibido}`);
  }
  // Remarcar (para o mesmo horário) devolvia a linha inteira, com observações.
  const remarcar = await req("POST", `/api/public/agendamentos/${r.body.identifier}/remarcar?tenant=${loja.tenant}`, {
    telefone: "81988887777", data: proximoDiaUtil(), hora: "09:00",
  });
  assert.equal(remarcar.status, 200, JSON.stringify(remarcar.body));
  const textoRemarcar = JSON.stringify(remarcar.body);
  for (const proibido of ["hérnia", "Maria Sigilo", "81988887777", "observacoes", "sinal_pix", "total"]) {
    assert.ok(!textoRemarcar.includes(proibido), `remarcar vazou ${proibido}`);
  }
  // Remarcar para o passado é recusado.
  const passado = await req("POST", `/api/public/agendamentos/${r.body.identifier}/remarcar?tenant=${loja.tenant}`, {
    telefone: "81988887777", data: "2020-01-06", hora: "09:00",
  });
  assert.equal(passado.status, 400);
});

test("pix: estúdio cadastrado nunca usa o Pix do Worker; usa o dele", async () => {
  const { req } = setup({ FACIN_PIX_CHAVE: "123e4567-e89b-12d3-a456-426614174000", FACIN_PIX_NOME: "FACIN", FACIN_PIX_CIDADE: "RECIFE" });
  const loja = await criarEstudio(req, "Estúdio Pix");
  assert.equal((await req("PUT", "/api/settings", { sinal_tipo: "fixo", sinal_valor: 10 }, loja.auth)).status, 200);
  const { aula, professor } = await primeiros(req, loja.tenant);
  const agendar = (hora: string, telefone: string) => req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Aluna Pix", telefone, aula_id: aula, professor_id: professor,
    data: proximoDiaUtil(), hora, termo_aceito: true,
  });
  const semPix = await agendar("08:00", "(81) 97777-0001");
  assert.equal(semPix.status, 201, JSON.stringify(semPix.body));
  assert.equal(semPix.body.pix_payload, "", "não pode cair no Pix do Worker");
  const vitrine = await req("GET", `/api/public/loja?tenant=${loja.tenant}`);
  assert.equal(vitrine.body.pix.configurado, false);

  assert.equal((await req("PUT", "/api/settings", { pix_chave: "chave errada" }, loja.auth)).status, 400);
  const salvo = await req("PUT", "/api/settings", { pix_chave: "dona@estudiopix.com", pix_nome: "Estudio Pix", pix_cidade: "RECIFE" }, loja.auth);
  assert.equal(salvo.status, 200, JSON.stringify(salvo.body));
  const comPix = await agendar("10:00", "(81) 97777-0002");
  assert.equal(comPix.status, 201);
  assert.ok(String(comPix.body.pix_payload).includes("dona@estudiopix.com"));
  assert.ok(!String(comPix.body.pix_payload).includes("123e4567"));
  assert.equal((await req("GET", `/api/public/loja?tenant=${loja.tenant}`)).body.pix.configurado, true);
});

test("nome: FACIN_SHOP_NAME do Worker não aparece no lugar do nome do estúdio", async () => {
  const { req } = setup({ FACIN_SHOP_NAME: "Estúdio do Worker" });
  const loja = await criarEstudio(req, "Estúdio Próprio");
  const resumo = await req("GET", "/api/owner/resumo", undefined, loja.auth);
  assert.equal(resumo.body.shopName, "Estúdio Próprio");
  const me = await req("GET", "/api/auth/me", undefined, loja.auth);
  assert.equal(me.body.shopName, "Estúdio Próprio");
  // O lembrete do WhatsApp leva o nome do estúdio, não o do Worker.
  const { aula, professor } = await primeiros(req, loja.tenant);
  const r = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Aluna Nome", telefone: "(81) 94444-0000", aula_id: aula, professor_id: professor,
    data: proximoDiaUtil(3), hora: "10:00", termo_aceito: true,
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const fila = await req("GET", "/api/lembretes", undefined, loja.auth);
  assert.equal(fila.status, 200);
  assert.ok(fila.body.fila.length > 0);
  const texto = JSON.stringify(fila.body);
  assert.ok(texto.includes("Estúdio Próprio"), texto);
  assert.ok(!texto.includes("Estúdio do Worker"), "o nome do Worker apareceu na mensagem do estúdio");
});

test("identificador: reservas ao mesmo tempo não repetem o AGD-N nem se perdem", async () => {
  const { req } = setup();
  const a = await criarEstudio(req, "Estúdio Um");
  const b = await criarEstudio(req, "Estúdio Dois");
  const doA = await primeiros(req, a.tenant);
  const doB = await primeiros(req, b.tenant);
  const data = proximoDiaUtil();
  const pedidos = [a, a, a, a, b, b, b, b].map((loja, i) => {
    const ids = loja === a ? doA : doB;
    return req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
      nome: `Aluna ${i}`, telefone: `(81) 96666-000${i}`, aula_id: ids.aula, professor_id: ids.professor,
      data, hora: `${String(8 + (i % 4) * 2).padStart(2, "0")}:00`, termo_aceito: true,
    });
  });
  const respostas = await Promise.all(pedidos);
  for (const r of respostas) assert.equal(r.status, 201, JSON.stringify(r.body));
  const ids = respostas.map((r) => r.body.identifier as string);
  assert.equal(new Set(ids).size, ids.length, `identificadores repetidos: ${ids.join(", ")}`);
});

test("plano: o dono não marca o pago; só o suporte com o segredo", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const loja = await criarEstudio(req, "Estúdio Plano");
  const dono = await req("POST", "/api/owner/plano", { plano: "pago" }, loja.auth);
  assert.equal(dono.status, 403);
  assert.equal((await req("GET", "/api/owner/plano", undefined, loja.auth)).body.plano, "gratis");
  const semSegredo = await req("POST", "/api/suporte/plano", { tenant: loja.tenant, plano: "pago" }, { "x-facin-suporte": "chute" });
  assert.equal(semSegredo.status, 403);
  const suporte = await req("POST", "/api/suporte/plano", { tenant: loja.tenant, plano: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  assert.equal(suporte.status, 200);
  assert.equal((await req("GET", "/api/owner/plano", undefined, loja.auth)).body.plano, "pago");
});

test("endereço: troca uma vez só, leva plano e uso junto, e não troca no plano pago", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const loja = await criarEstudio(req, "Estúdio Endereço");
  const { aula, professor } = await primeiros(req, loja.tenant);
  const r = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Aluna", telefone: "(81) 95555-0000", aula_id: aula, professor_id: professor,
    data: proximoDiaUtil(), hora: "08:00", termo_aceito: true,
  });
  assert.equal(r.status, 201);
  const conf = await req("PATCH", `/api/owner/agendamentos/${r.body.booking.id}/status`, { status: "confirmado" }, loja.auth);
  assert.equal(conf.status, 200, JSON.stringify(conf.body));
  sqlite.prepare("INSERT OR IGNORE INTO tenant_plano (tenant_id, plano) VALUES (?, 'gratis')").run(loja.tenant);
  // Linha solta do endereço novo (ex.: visita à vitrine): a troca não pode quebrar.
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id, plano) VALUES ('endereco-novo', 'gratis')").run();
  const troca = await req("POST", "/api/auth/slug", { slug: "endereco-novo" }, loja.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  for (const tabela of ["tenant_plano", "uso_mensal", "agendamentos", "owner_auth", "configuracoes", "alunos"]) {
    const velho = sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = ?`).get(loja.tenant) as { n: number };
    assert.equal(velho.n, 0, `${tabela} ficou no endereço antigo`);
  }
  const uso = sqlite.prepare("SELECT COUNT(*) as n FROM uso_mensal WHERE tenant_id = 'endereco-novo'").get() as { n: number };
  assert.equal(uso.n, 1);
  const novoAuth = { authorization: `Bearer ${troca.body.token}`, "x-facin-tenant": "endereco-novo" };
  const segunda = await req("POST", "/api/auth/slug", { slug: "outro-endereco" }, novoAuth);
  assert.equal(segunda.status, 403);

  const paga = await criarEstudio(req, "Estúdio Pago");
  await req("POST", "/api/suporte/plano", { tenant: paga.tenant, plano: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  const noPago = await req("POST", "/api/auth/slug", { slug: "pago-novo" }, paga.auth);
  assert.equal(noPago.status, 403);
});

// ---------- Rodada 2 (revisão independente) ----------

/** Estúdio antigo, de antes do /comecar: dono (owner_auth) e alunos, sem linha em tenants. */
function estudioOrfao(sqlite: ReturnType<typeof setup>["sqlite"], tenant: string) {
  sqlite.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, 'hash-do-pin', ?)").run(tenant, `segredo-${tenant}`);
  sqlite.prepare("INSERT INTO configuracoes (tenant_id, nome) VALUES (?, 'Pilates Zen')").run(tenant);
  sqlite.prepare("INSERT INTO alunos (tenant_id, name, phone) VALUES (?, 'Aluna Antiga', '81900001111')").run(tenant);
}

function contar(sqlite: ReturnType<typeof setup>["sqlite"], tabela: string, tenant: string): number {
  return (sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = ?`).get(tenant) as { n: number }).n;
}

test("B1: troca de endereço para o de um estúdio antigo sem linha em tenants dá 409 e não apaga nada", async () => {
  const { req, sqlite } = setup();
  estudioOrfao(sqlite, "pilates-zen");
  const atacante = await criarEstudio(req, "Estúdio Atacante");
  const troca = await req("POST", "/api/auth/slug", { slug: "pilates-zen" }, atacante.auth);
  assert.equal(troca.status, 409, JSON.stringify(troca.body));
  assert.equal(troca.body.token, undefined);
  const dono = sqlite.prepare("SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = 'pilates-zen'").get() as { pin_hash: string; jwt_secret: string };
  assert.deepEqual({ ...dono }, { pin_hash: "hash-do-pin", jwt_secret: "segredo-pilates-zen" }, "o acesso do dono antigo foi apagado ou trocado");
  assert.equal(contar(sqlite, "configuracoes", "pilates-zen"), 1);
  assert.equal(contar(sqlite, "alunos", "pilates-zen"), 1);
  // O atacante continua no endereço dele e ainda pode trocar uma vez.
  assert.equal(contar(sqlite, "tenants", atacante.tenant), 1);
  // Só a linha de plano grátis que a vitrine cria sozinha pode ser apagada.
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id, plano) VALUES ('so-plano', 'gratis')").run();
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id, plano) VALUES ('plano-pago', 'pago')").run();
  assert.equal((await req("POST", "/api/auth/slug", { slug: "plano-pago" }, atacante.auth)).status, 409);
  assert.equal((await req("POST", "/api/auth/slug", { slug: "so-plano" }, atacante.auth)).status, 200);
});

test("B1: cadastro com o nome de um estúdio antigo não recebe o endereço nem o segredo dele", async (t) => {
  const { req, sqlite } = setup();
  estudioOrfao(sqlite, "pilates-zen");
  const r = await req("POST", "/api/auth/cadastro", {
    email: "invasor@x.com", senha: "senha123", nome_estudio: "Pilates Zen",
  }, { "cf-connecting-ip": "198.51.100.200" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.notEqual(r.body.tenant, "pilates-zen");
  // O token novo não abre o estúdio antigo.
  const cruzado = await req("GET", "/api/owner/alunos", undefined, { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": "pilates-zen" });
  assert.equal(cruzado.status, 401);
  const dono = sqlite.prepare("SELECT jwt_secret FROM owner_auth WHERE tenant_id = 'pilates-zen'").get() as { jwt_secret: string };
  assert.equal(dono.jwt_secret, "segredo-pilates-zen");
  assert.equal(contar(sqlite, "tenant_contas", "pilates-zen"), 0);

  // Primeira entrada pelo Google também.
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente", iss: "accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email: "outro@gmail.com", sub: "sub-novo", name: "Pilates Zen",
  }), { status: 200 })) as typeof fetch;
  const g = setup({ GOOGLE_CLIENT_ID: "cliente" });
  estudioOrfao(g.sqlite, "pilates-zen");
  const google = await g.req("POST", "/api/auth/google", { id_token: "token-bom" });
  assert.equal(google.status, 201, JSON.stringify(google.body));
  assert.notEqual(google.body.tenant, "pilates-zen");
});

test("endereço: o endereço antigo fica reservado e avisa o novo; a troca é uma transação", async () => {
  const { req, sqlite } = setup();
  const loja = await criarEstudio(req, "Estúdio Antigo");
  const troca = await req("POST", "/api/auth/slug", { slug: "estudio-novo" }, loja.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  const velho = await req("GET", `/api/public/loja?tenant=${loja.tenant}`);
  assert.equal(velho.status, 404);
  assert.equal(velho.body.movido_para, "estudio-novo");
  const r = await req("POST", "/api/auth/cadastro", {
    email: "concorrente@x.com", senha: "senha123", nome_estudio: "Estúdio Antigo",
  }, { "cf-connecting-ip": "198.51.100.201" });
  assert.equal(r.status, 201);
  assert.notEqual(r.body.tenant, loja.tenant, "o concorrente pegou o endereço antigo");
  // Outro estúdio tentando o endereço reservado: 409.
  const outro = await criarEstudio(req, "Estúdio Outro");
  assert.equal((await req("POST", "/api/auth/slug", { slug: loja.tenant }, outro.auth)).status, 409);
  assert.ok(contar(sqlite, "aulas", "estudio-novo") > 0, "as aulas não foram junto");
  assert.equal(contar(sqlite, "aulas", loja.tenant), 0);
});

test("B1/M2: com o thelinkpays ligado e fora do ar, a troca de endereço espera (503)", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async () => new Response("fora do ar", { status: 500 })) as typeof fetch;
  const { req } = setup({ THELINKPAYS_SECRET: "tlp_sk_seguranca_1", THELINKPAYS_URL: "https://tlp.exemplo" });
  const loja = await criarEstudio(req, "Estúdio Pagante");
  const troca = await req("POST", "/api/auth/slug", { slug: "pagante-novo" }, loja.auth);
  assert.equal(troca.status, 503, JSON.stringify(troca.body));
});

test("limite: 30 PINs errados em paralelo, de IPs diferentes, passam no máximo 5", async () => {
  const { req } = setup();
  const loja = await criarEstudio(req, "Estúdio PIN");
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246810", senha: "senha123" }, loja.auth)).status, 200);
  const respostas = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    req("POST", `/api/owner/login?tenant=${loja.tenant}`, { pin: String(1000 + i) }, { "cf-connecting-ip": `192.0.2.${i + 1}` })));
  const passaram = respostas.filter((r) => r.status !== 429).length;
  assert.ok(passaram <= 5, `${passaram} PINs foram conferidos`);
  // Senha: 30 em paralelo do mesmo e-mail.
  const senhas = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    req("POST", "/api/auth/login", { email: loja.email, senha: `errada${i}` }, { "cf-connecting-ip": `192.0.2.${i + 100}` })));
  assert.ok(senhas.filter((r) => r.status !== 429).length <= 5);
});

test("B3: reserva pública tem limite por IP e estúdio, também em paralelo", async () => {
  const { req, sqlite } = setup();
  const loja = await criarEstudio(req, "Estúdio Cheio");
  const { aula, professor } = await primeiros(req, loja.tenant);
  // LIMITE_PUBLICO: 30 por hora por IP e estúdio.
  const respostas = await Promise.all(Array.from({ length: 45 }, (_, i) =>
    req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
      nome: `Falso ${i}`, telefone: `(81) 97000-${String(1000 + i)}`, aula_id: aula, professor_id: professor,
      data: proximoDiaUtil(), hora: "08:00", termo_aceito: true,
    }, { "cf-connecting-ip": "203.0.113.77" })));
  const criadas = respostas.filter((r) => r.status === 201).length;
  assert.ok(criadas <= 30, `${criadas} reservas do mesmo IP`);
  assert.ok(respostas.some((r) => r.status === 429));
  assert.ok(contar(sqlite, "agendamentos", loja.tenant) <= 30);
  // Outro IP segue reservando: ninguém de fora trava a agenda do estúdio.
  const outro = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Aluna Real", telefone: "(81) 97111-0000", aula_id: aula, professor_id: professor,
    data: proximoDiaUtil(), hora: "10:00", termo_aceito: true,
  }, { "cf-connecting-ip": "203.0.113.78" });
  assert.equal(outro.status, 201, JSON.stringify(outro.body));
});

test("B3: consultar, cancelar e remarcar por código têm limite por IP", async () => {
  const { req } = setup();
  const loja = await criarEstudio(req, "Estúdio Consulta");
  let bloqueou = false;
  // LIMITE_CONSULTA: 20 em 15 min por IP e estúdio.
  for (let i = 0; i < 22; i++) {
    const r = await req("POST", `/api/public/agendamentos/AGD-${i + 1}-ABCDEF/cancelar?tenant=${loja.tenant}`, { telefone: "81988880000" }, { "cf-connecting-ip": "203.0.113.90" });
    if (r.status === 429) { bloqueou = true; break; }
    assert.equal(r.status, 404);
  }
  assert.ok(bloqueou, "22 códigos chutados sem bloqueio");
  const consulta = await req("GET", `/api/public/meus-agendamentos?telefone=81988880000&codigo=AGD-99-ABCDEF&tenant=${loja.tenant}`, undefined, { "cf-connecting-ip": "203.0.113.90" });
  assert.equal(consulta.status, 429);
});

test("B3: estúdio que não existe dá 404 e nada é criado para ele", async () => {
  const { req, sqlite } = setup();
  for (const path of ["/api/public/loja", "/api/public/aulas", "/api/public/disponibilidade?aula_id=1&data=2030-01-07"]) {
    const sep = path.includes("?") ? "&" : "?";
    assert.equal((await req("GET", `${path}${sep}tenant=nao-existe`)).status, 404, path);
  }
  const r = await req("POST", "/api/public/agendamentos?tenant=nao-existe", {
    nome: "Fulano", telefone: "(81) 97000-0000", aula_id: 1, professor_id: 1,
    data: proximoDiaUtil(), hora: "08:00", termo_aceito: true,
  });
  assert.equal(r.status, 404);
  for (const tabela of ["tenant_plano", "uso_mensal", "alunos", "agendamentos", "configuracoes"]) {
    assert.equal(contar(sqlite, tabela, "nao-existe"), 0, `${tabela} ganhou linha`);
  }
  // O piloto segue aberto.
  assert.equal((await req("GET", "/api/public/aulas")).status, 200);
});

test("B4: reservar com o telefone de um aluno não troca o nome dele nem gasta o pacote", async () => {
  const { req, sqlite } = setup();
  const loja = await criarEstudio(req, "Estúdio Pacote");
  const { aula, professor } = await primeiros(req, loja.tenant);
  const primeira = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Ana Verdadeira", telefone: "(81) 96000-1234", aula_id: aula, professor_id: professor,
    data: proximoDiaUtil(), hora: "08:00", termo_aceito: true,
  });
  assert.equal(primeira.status, 201);
  const aluno = sqlite.prepare("SELECT id FROM alunos WHERE tenant_id = ? AND phone = '81960001234'").get(loja.tenant) as { id: number };
  const pacote = sqlite.prepare("SELECT id FROM pacotes WHERE tenant_id = ? LIMIT 1").get(loja.tenant) as { id: number };
  const compra = await req("POST", `/api/owner/alunos/${aluno.id}/pacote`, { pacote_id: pacote.id, forma_pagamento: "pix" }, loja.auth);
  assert.equal(compra.status, 201, JSON.stringify(compra.body));
  const antes = sqlite.prepare("SELECT creditos_restantes FROM pacotes_alunos WHERE tenant_id = ? AND aluno_id = ?").get(loja.tenant, aluno.id) as { creditos_restantes: number };

  const ataque = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Hacker", telefone: "(81) 96000-1234", aula_id: aula, professor_id: professor,
    data: proximoDiaUtil(), hora: "10:00", termo_aceito: true,
  }, { "cf-connecting-ip": "203.0.113.66" });
  assert.equal(ataque.status, 201, JSON.stringify(ataque.body));
  assert.equal(ataque.body.credito_origem, "avulso", "a resposta revelou o pacote da aluna");
  assert.ok(!JSON.stringify(ataque.body).includes("Ana Verdadeira"), "a resposta trouxe o nome da aluna");
  const nome = sqlite.prepare("SELECT name FROM alunos WHERE id = ?").get(aluno.id) as { name: string };
  assert.equal(nome.name, "Ana Verdadeira");
  const depois = sqlite.prepare("SELECT creditos_restantes FROM pacotes_alunos WHERE tenant_id = ? AND aluno_id = ?").get(loja.tenant, aluno.id) as { creditos_restantes: number };
  assert.equal(depois.creditos_restantes, antes.creditos_restantes, "a reserva pública gastou o pacote");
});

test("google: e-mail com conta de senha e sem esse Google não entra nem liga (409)", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente" });
  // O atacante cadastrou antes, com senha, o e-mail da vítima.
  const preCadastro = await criarEstudio(req, "Estúdio Armadilha");
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente", iss: "accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email: preCadastro.email, sub: "sub-da-vitima",
  }), { status: 200 })) as typeof fetch;
  const r = await req("POST", "/api/auth/google", { id_token: "token-da-vitima" });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.token, undefined);
  const conta = sqlite.prepare("SELECT google_sub FROM tenant_contas WHERE email = ?").get(preCadastro.email) as { google_sub: string };
  assert.equal(conta.google_sub, "", "ligou o Google da vítima à conta do atacante");
});
