/**
 * Rotas do dono — painel, PIN, agendamentos, cadastros, pacotes,
 * assinaturas, produtos e caixa.
 *
 * O PIN (setup/login/status) é público por necessidade; o resto passa
 * pela guarda do index.ts e exige o token do dono do próprio tenant.
 * O login por PIN tem limite de tentativas por tenant e por IP, contado
 * antes de conferir (core/limite.ts `tentar`).
 */
import { Hono } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import {
  requireOwner, requireOwnerStrict, setupOwnerPin, loginOwnerPin, ownerHasPin, pedidoDoSuporte,
  acessoDoEstudio, provaDoDono, gravarPinNovo, isValidPinNovo,
} from "../lib/auth.ts";
import {
  LIMITE_CONTA, LIMITE_IP, ipDoPedido, tentar, limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { getSettings, nomeDaLoja } from "../lib/settings.ts";
import { createBooking, cancelBooking, usarCreditoNoAgendamento } from "../lib/create-booking.ts";
import {
  getBooking, listBookingsForDate, caixaDoDia, resumoDoDia,
  canTransition, calcularComissao, promoverListaEspera,
} from "../lib/bookings.ts";
import { carregarAgendamentoFila, gerarFilaParaAgendamento, cancelarFilaPendente } from "../lib/lembretes.ts";
import { ensureSeeded } from "../seed.ts";
import { registrarReservaConfirmada, MSG_PAUSA_PAINEL } from "../lib/plano.ts";

export const ownerRoutes = new Hono();

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

async function guard(c: Parameters<typeof requireOwner>[0]) {
  const owner = await requireOwner(c);
  if (!owner) return null;
  return owner;
}

/* ---------- PIN do dono ---------- */

/**
 * Cria ou troca o PIN do próprio estúdio (com o token do dono). O PIN novo
 * tem 6 a 8 dígitos. Se já existe PIN, ou se a conta tem senha, o pedido
 * traz o PIN atual (`pin_atual`) ou a senha da conta (`senha`): o token
 * sozinho, se vazou, não põe um PIN do invasor. Errar conta no mesmo limite
 * do login por PIN. Deu certo: troca o `jwt_secret` (todo token antigo cai)
 * e devolve um token novo.
 */
async function trocarPin(
  c: Parameters<typeof ipDoPedido>[0],
  tenant: string,
  body: { pin_novo?: string; pin?: string; pin_atual?: string; senha?: string } | null,
  soCriar: boolean,
): Promise<{ status: 200 | 400 | 403 | 409 | 429; body: Record<string, unknown> }> {
  const pinNovo = String(body?.pin_novo ?? body?.pin ?? "");
  const acesso = await acessoDoEstudio(tenant);
  if (soCriar && acesso.pinHash) {
    return { status: 409, body: { error: "PIN já criado para este estúdio. Para trocar, use Ajustes › PIN do painel." } };
  }
  if (!isValidPinNovo(pinNovo)) return { status: 400, body: { error: "PIN inválido. Use de 6 a 8 dígitos." } };
  const prova = { pinAtual: body?.pin_atual, senha: body?.senha };
  const chaveConta = `pin:${tenant}`;
  if (prova.pinAtual || prova.senha) {
    const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
    if (espera > 0) return { status: 429, body: { error: mensagemBloqueio(espera) } };
  }
  const resultado = await provaDoDono(acesso, prova);
  if (resultado !== "ok") {
    return {
      status: 403,
      body: {
        error: resultado === "faltou"
          ? (acesso.pinHash ? "Informe o PIN atual ou a senha da conta." : "Informe a senha da conta para criar o PIN.")
          : "PIN atual ou senha incorretos.",
      },
    };
  }
  await limparTentativas(chaveConta);
  const token = await gravarPinNovo(tenant, acesso.pinHash, pinNovo);
  if (!token) return { status: 409, body: { error: "O PIN acabou de mudar. Entre de novo." } };
  return { status: 200, body: { ok: true, token, tenant } };
}

// Sem token, o setup só cria o primeiro PIN do piloto (`default`) numa
// instalação nova, e só com o segredo do suporte (x-facin-suporte igual a
// FACIN_SUPORTE_TOKEN); sem ele, 404. Com o token do dono, cria o PIN que
// ainda não existe (pedindo a senha da conta, como /api/owner/pin).
ownerRoutes.post("/api/owner/setup", async (c) => {
  const body = await c.req.json().catch(() => null) as { pin?: string; senha?: string } | null;
  const pin = String(body?.pin ?? "");
  const owner = await requireOwner(c as never);
  if (owner) {
    const r = await trocarPin(c, owner.tenant, body, true);
    return c.json(r.body, r.status);
  }
  const tenant = tenantId(c);
  const result = await setupOwnerPin(c, tenant, pin, pedidoDoSuporte(c as never));
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
  return c.json({ ok: true });
});

ownerRoutes.post("/api/owner/pin", async (c) => {
  const owner = await requireOwnerStrict(c as never);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const body = await c.req.json().catch(() => null) as { pin_novo?: string; pin_atual?: string; senha?: string } | null;
  const r = await trocarPin(c, owner.tenant, body, false);
  return c.json(r.body, r.status);
});

ownerRoutes.post("/api/owner/login", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin?: string } | null;
  // Estúdio sem linha de acesso: nada a conferir e nenhuma linha de
  // tentativa criada (senão a tabela cresce com cada endereço inventado).
  if (!(await acessoDoEstudio(tenant)).existe) {
    return c.json({ error: "Nenhum PIN criado para este estúdio." }, 401);
  }
  // Conta a tentativa ANTES de conferir o PIN, numa instrução só: uma rajada
  // de PINs em paralelo não passa do limite. Teto também por dia.
  const chaveConta = `pin:${tenant}`;
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const result = await loginOwnerPin(c, tenant, String(body?.pin ?? ""));
  if (!result.ok) return c.json({ error: result.error }, 401);
  await limparTentativas(chaveConta);
  return c.json({ ok: true, token: result.token, tenant });
});

ownerRoutes.get("/api/owner/status", async (c) => {
  const tenant = tenantId(c);
  const hasPin = await ownerHasPin(c, tenant);
  return c.json({ tenant, hasPin });
});

ownerRoutes.get("/api/owner/me", async (c) => {
  const owner = await requireOwnerStrict(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  return c.json({ tenant: owner.tenant, iss: owner.iss ?? null });
});

/* ---------- Resumo e caixa ---------- */

ownerRoutes.get("/api/owner/resumo", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const data = c.req.query("data") ?? todayISO();
  const resumo = await resumoDoDia(tenant, data);
  const settings = await getSettings(tenant);
  return c.json({ ...resumo, shopName: nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined) });
});

ownerRoutes.get("/api/owner/caixa", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const data = c.req.query("data") ?? todayISO();
  const caixa = await caixaDoDia(tenant, data);
  return c.json(caixa);
});

/* ---------- Agendamentos ---------- */

ownerRoutes.get("/api/owner/agendamentos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const data = c.req.query("data");
  const status = c.req.query("status");
  const alunoId = Number(c.req.query("aluno_id") ?? 0);
  let rows;
  if (data) {
    rows = await listBookingsForDate(tenant, data);
  } else if (alunoId > 0) {
    rows = await query(
      `SELECT b.*, c.name as aluno_name, c.phone as aluno_phone, s.name as aula_name, st.name as professor_name
       FROM agendamentos b LEFT JOIN alunos c ON c.id = b.aluno_id AND c.tenant_id = b.tenant_id
       LEFT JOIN aulas s ON s.id = b.aula_id AND s.tenant_id = b.tenant_id LEFT JOIN professores st ON st.id = b.professor_id AND st.tenant_id = b.tenant_id
       WHERE b.tenant_id = ? AND b.aluno_id = ? ORDER BY b.scheduled_date DESC, b.start_time DESC`,
      [tenant, alunoId],
    );
  } else {
    rows = await query(
      `SELECT b.*, c.name as aluno_name, c.phone as aluno_phone, s.name as aula_name, st.name as professor_name
       FROM agendamentos b LEFT JOIN alunos c ON c.id = b.aluno_id AND c.tenant_id = b.tenant_id
       LEFT JOIN aulas s ON s.id = b.aula_id AND s.tenant_id = b.tenant_id LEFT JOIN professores st ON st.id = b.professor_id AND st.tenant_id = b.tenant_id
       WHERE b.tenant_id = ? ORDER BY b.scheduled_date DESC, b.start_time DESC LIMIT 200`,
      [tenant],
    );
  }
  if (status) rows = rows.filter((r: { status: string }) => r.status === status);
  return c.json({ agendamentos: rows });
});

ownerRoutes.get("/api/owner/agendamentos/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const booking = await getBooking(tenant, Number(c.req.param("id")));
  if (!booking) return c.json({ error: "Agendamento não encontrado." }, 404);
  const produtos = await query(
    `SELECT ap.*, p.name as produto_name FROM agendamento_produtos ap
     LEFT JOIN produtos p ON p.id = ap.produto_id AND p.tenant_id = ap.tenant_id WHERE ap.tenant_id = ? AND ap.agendamento_id = ?`,
    [tenant, booking.id],
  );
  return c.json({ ...booking, produtos });
});

ownerRoutes.post("/api/owner/agendamentos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    nome?: string; telefone?: string; email?: string; aula_id?: number;
    professor_id?: number; data?: string; hora?: string; observacoes?: string;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const result = await createBooking(
    {
      tenant,
      nome: body.nome ?? "",
      telefone: body.telefone ?? "",
      email: body.email ?? "",
      aulaId: Number(body.aula_id ?? 0),
      professorId: Number(body.professor_id ?? 0),
      data: String(body.data ?? ""),
      hora: String(body.hora ?? ""),
      observacoes: body.observacoes ?? "",
      termoAceito: true,
      origem: "painel",
    },
    (c.env ?? {}) as Record<string, unknown>,
  );
  if (result.code === "limite_plano") return c.json({ error: MSG_PAUSA_PAINEL, code: result.code }, 402);
  if (!result.ok) return c.json({ error: result.error }, 400);
  const settings = await getSettings(tenant);
  const shopName = nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  const apt = await carregarAgendamentoFila(tenant, result.bookingId!);
  if (apt) await gerarFilaParaAgendamento(tenant, shopName, apt, settings.lembrete_janelas);
  return c.json({ ok: true, identifier: result.identifier, lista_espera: result.listaEspera }, 201);
});

ownerRoutes.patch("/api/owner/agendamentos/:id/status", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { status?: string; forma_pagamento?: string } | null;
  const to = String(body?.status ?? "");
  const booking = await getBooking(tenant, id);
  if (!booking) return c.json({ error: "Agendamento não encontrado." }, 404);
  if (!canTransition(booking.status, to)) {
    return c.json({ error: `Não dá para mudar de ${booking.status} para ${to}.` }, 400);
  }
  if (to === "concluido") {
    const forma = String(body?.forma_pagamento ?? "").trim();
    if (!forma) return c.json({ error: "Informe a forma de pagamento para concluir." }, 400);
    const professor = await get<{ comissao_percent: number }>(
      "SELECT comissao_percent FROM professores WHERE id = ? AND tenant_id = ?",
      [booking.professor_id, tenant],
    );
    const comissao = calcularComissao(booking.total, professor?.comissao_percent ?? 0);
    await run(
      "UPDATE agendamentos SET status = 'concluido', forma_pagamento = ?, comissao_valor = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
      [forma, comissao, id, tenant],
    );
    await cancelarFilaPendente(tenant, id);
  } else if (to === "cancelado") {
    await cancelBooking(tenant, id);
    await cancelarFilaPendente(tenant, id);
    await promoverListaEspera(tenant, booking.aula_id, booking.professor_id, booking.scheduled_date, booking.start_time);
  } else {
    await run(
      "UPDATE agendamentos SET status = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
      [to, id, tenant],
    );
  }
  if (to === "confirmado" || to === "concluido") {
    await registrarReservaConfirmada(tenant, booking.aluno_id, booking.id);
  }
  const updated = await getBooking(tenant, id);
  return c.json({ ok: true, booking: updated });
});

// A agenda pública não gasta crédito sozinha: o dono aplica aqui o pacote ou
// a assinatura do aluno, depois de conferir que a reserva é dele.
ownerRoutes.post("/api/owner/agendamentos/:id/usar-credito", async (c) => {
  if (!(await guard(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c as never);
  const result = await usarCreditoNoAgendamento(tenant, Number(c.req.param("id")));
  if (!result.ok) return c.json({ error: result.error }, 400);
  return c.json({ ok: true, credito_origem: result.creditoOrigem });
});

ownerRoutes.post("/api/owner/agendamentos/:id/sinal-confirmado", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const booking = await getBooking(tenant, id);
  if (!booking) return c.json({ error: "Agendamento não encontrado." }, 404);
  if (booking.sinal_status !== "pendente") {
    return c.json({ error: "Este agendamento não tem sinal pendente." }, 400);
  }
  await run(
    "UPDATE agendamentos SET sinal_status = 'confirmado', updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [id, tenant],
  );
  return c.json({ ok: true });
});

ownerRoutes.post("/api/owner/agendamentos/:id/produtos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as {
    produto_id?: number; quantidade?: number; forma_pagamento?: string;
  } | null;
  const produtoId = Number(body?.produto_id ?? 0);
  const quantidade = Number(body?.quantidade ?? 1);
  const forma = String(body?.forma_pagamento ?? "").trim();
  if (!Number.isInteger(produtoId) || produtoId <= 0) return c.json({ error: "Escolha o produto." }, 400);
  if (!Number.isInteger(quantidade) || quantidade <= 0) return c.json({ error: "Quantidade inválida." }, 400);
  if (!forma) return c.json({ error: "Informe a forma de pagamento." }, 400);
  const booking = await getBooking(tenant, id);
  if (!booking) return c.json({ error: "Agendamento não encontrado." }, 404);
  const produto = await get<{ id: number; price: number; stock: number }>(
    "SELECT id, price, stock FROM produtos WHERE id = ? AND tenant_id = ?", [produtoId, tenant],
  );
  if (!produto) return c.json({ error: "Produto não encontrado." }, 404);
  if (produto.stock < quantidade) return c.json({ error: "Estoque insuficiente." }, 409);
  await run(
    "UPDATE produtos SET stock = stock - ? WHERE id = ? AND tenant_id = ?",
    [quantidade, produtoId, tenant],
  );
  await run(
    "INSERT INTO agendamento_produtos (tenant_id, agendamento_id, produto_id, quantidade, preco_unitario, forma_pagamento) VALUES (?, ?, ?, ?, ?, ?)",
    [tenant, id, produtoId, quantidade, produto.price, forma],
  );
  return c.json({ ok: true }, 201);
});

/* ---------- Cadastros ---------- */

function crud(table: string, cols: string[], required: string[], defaults: Record<string, unknown> = {}) {
  const r = new Hono();
  r.get("/", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    await ensureSeeded();
    const tenant = tenantId(c);
    const rows = await query(`SELECT * FROM ${table} WHERE tenant_id = ? ORDER BY id`, [tenant]);
    return c.json({ [table]: rows });
  });
  r.post("/", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    const tenant = tenantId(c);
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "Dados inválidos." }, 400);
    for (const col of required) {
      if (body[col] === undefined || body[col] === null || String(body[col]).trim() === "") {
        return c.json({ error: `Informe ${col}.` }, 400);
      }
    }
    const values = cols.map((col) => body[col] ?? defaults[col] ?? null);
    const res = await run(
      `INSERT INTO ${table} (tenant_id, ${cols.join(", ")}) VALUES (?, ${cols.map(() => "?").join(", ")})`,
      [tenant, ...values],
    );
    return c.json({ ok: true, id: Number(res.lastInsertRowid) }, 201);
  });
  r.put("/:id", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    const tenant = tenantId(c);
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "Dados inválidos." }, 400);
    const sets = cols.filter((col) => body[col] !== undefined).map((col) => `${col} = ?`);
    if (sets.length === 0) return c.json({ error: "Nada para atualizar." }, 400);
    const values = cols.filter((col) => body[col] !== undefined).map((col) => body[col]);
    await run(
      `UPDATE ${table} SET ${sets.join(", ")}, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`,
      [...values, Number(c.req.param("id")), tenant],
    );
    return c.json({ ok: true });
  });
  r.delete("/:id", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    const tenant = tenantId(c);
    await run(`DELETE FROM ${table} WHERE id = ? AND tenant_id = ?`, [Number(c.req.param("id")), tenant]);
    return c.json({ ok: true });
  });
  return r;
}

ownerRoutes.route("/api/owner/alunos", crud("alunos", ["name", "email", "phone", "nao_receber_whatsapp", "assinante", "assinatura_desde"], ["name", "phone"], { email: "", nao_receber_whatsapp: 0, assinante: 0, assinatura_desde: "" }));
ownerRoutes.route("/api/owner/professores", crud("professores", ["name", "email", "title", "color", "comissao_percent"], ["name"], { email: "", title: "", color: "#12663D", comissao_percent: 0 }));
ownerRoutes.route("/api/owner/aulas", crud("aulas", ["name", "description", "duration", "price", "capacidade", "color", "category", "ativo"], ["name"], { description: "", color: "#12663D", category: "aula", ativo: 1 }));
ownerRoutes.route("/api/owner/produtos", crud("produtos", ["name", "brand", "category", "price", "cost", "stock"], ["name"], { brand: "", category: "", price: 0, cost: 0, stock: 0 }));
ownerRoutes.route("/api/owner/pacotes", crud("pacotes", ["nome", "aulas_inclusas", "preco", "validade_dias", "ativo"], ["nome"], { preco: 0, validade_dias: 30, ativo: 1 }));

/* ---------- Pacotes e assinaturas do aluno ---------- */

ownerRoutes.post("/api/owner/alunos/:id/pacote", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const alunoId = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { pacote_id?: number; forma_pagamento?: string } | null;
  const pacoteId = Number(body?.pacote_id ?? 0);
  const forma = String(body?.forma_pagamento ?? "").trim();
  if (!Number.isInteger(pacoteId) || pacoteId <= 0) return c.json({ error: "Escolha o pacote." }, 400);
  if (!forma) return c.json({ error: "Informe a forma de pagamento." }, 400);
  const aluno = await get<{ id: number }>("SELECT id FROM alunos WHERE id = ? AND tenant_id = ?", [alunoId, tenant]);
  if (!aluno) return c.json({ error: "Aluno não encontrado." }, 404);
  const pacote = await get<{ id: number; aulas_inclusas: number; validade_dias: number }>(
    "SELECT id, aulas_inclusas, validade_dias FROM pacotes WHERE id = ? AND tenant_id = ?", [pacoteId, tenant],
  );
  if (!pacote) return c.json({ error: "Pacote não encontrado." }, 404);
  const hoje = todayISO();
  const valido = new Date(Date.now() + pacote.validade_dias * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  await run(
    "INSERT INTO pacotes_alunos (tenant_id, aluno_id, pacote_id, creditos_restantes, comprado_em, valido_ate, forma_pagamento) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [tenant, alunoId, pacoteId, pacote.aulas_inclusas, hoje, valido, forma],
  );
  return c.json({ ok: true }, 201);
});

ownerRoutes.get("/api/owner/alunos/:id/pacotes", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const rows = await query(
    `SELECT pa.*, p.nome as pacote_nome FROM pacotes_alunos pa
     LEFT JOIN pacotes p ON p.id = pa.pacote_id AND p.tenant_id = pa.tenant_id
     WHERE pa.tenant_id = ? AND pa.aluno_id = ? ORDER BY pa.comprado_em DESC`,
    [tenant, Number(c.req.param("id"))],
  );
  return c.json({ pacotes: rows });
});

ownerRoutes.post("/api/owner/alunos/:id/assinatura", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const alunoId = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { aulas_mes?: number; preco_mensal?: number } | null;
  const aulasMes = Number(body?.aulas_mes ?? 0);
  const preco = Number(body?.preco_mensal ?? 0);
  if (!Number.isInteger(aulasMes) || aulasMes < 0) return c.json({ error: "Aulas por mês inválidas." }, 400);
  if (!(preco >= 0)) return c.json({ error: "Preço inválido." }, 400);
  const aluno = await get<{ id: number }>("SELECT id FROM alunos WHERE id = ? AND tenant_id = ?", [alunoId, tenant]);
  if (!aluno) return c.json({ error: "Aluno não encontrado." }, 404);
  await run(
    "UPDATE assinaturas SET ativa = 0 WHERE tenant_id = ? AND aluno_id = ?", [tenant, alunoId],
  );
  await run(
    "INSERT INTO assinaturas (tenant_id, aluno_id, aulas_mes, preco_mensal, inicio, ativa) VALUES (?, ?, ?, ?, ?, 1)",
    [tenant, alunoId, aulasMes, preco, todayISO()],
  );
  await run(
    "UPDATE alunos SET assinante = 1, assinatura_desde = ? WHERE id = ? AND tenant_id = ?",
    [todayISO(), alunoId, tenant],
  );
  return c.json({ ok: true }, 201);
});

ownerRoutes.get("/api/owner/alunos/:id/assinatura", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const row = await get(
    "SELECT * FROM assinaturas WHERE tenant_id = ? AND aluno_id = ? AND ativa = 1 ORDER BY inicio DESC LIMIT 1",
    [tenant, Number(c.req.param("id"))],
  );
  return c.json({ assinatura: row ?? null });
});

ownerRoutes.post("/api/owner/alunos/:id/assinatura-pagamento", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const alunoId = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { mes?: string; valor?: number; forma_pagamento?: string } | null;
  const mes = String(body?.mes ?? "");
  const valor = Number(body?.valor ?? 0);
  const forma = String(body?.forma_pagamento ?? "").trim();
  if (!/^\d{4}-\d{2}$/.test(mes)) return c.json({ error: "Mês inválido (AAAA-MM)." }, 400);
  if (!(valor > 0)) return c.json({ error: "Valor inválido." }, 400);
  if (!forma) return c.json({ error: "Informe a forma de pagamento." }, 400);
  const aluno = await get<{ id: number }>("SELECT id FROM alunos WHERE id = ? AND tenant_id = ?", [alunoId, tenant]);
  if (!aluno) return c.json({ error: "Aluno não encontrado." }, 404);
  await run(
    "INSERT INTO assinatura_pagamentos (tenant_id, aluno_id, mes, valor, forma_pagamento) VALUES (?, ?, ?, ?, ?)",
    [tenant, alunoId, mes, valor, forma],
  );
  return c.json({ ok: true }, 201);
});

ownerRoutes.post("/api/owner/alunos/:id/opt-out", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const alunoId = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { nao_receber_whatsapp?: boolean } | null;
  await run(
    "UPDATE alunos SET nao_receber_whatsapp = ? WHERE id = ? AND tenant_id = ?",
    [body?.nao_receber_whatsapp ? 1 : 0, alunoId, tenant],
  );
  return c.json({ ok: true });
});
