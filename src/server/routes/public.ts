/**
 * Rotas públicas — agendamento de aulas, sem login.
 *
 * Tudo aqui é público por natureza: aulas, professores, horários, pacotes
 * e o agendamento em si. O tenant vem de `?tenant=` (vitrine) ou do host.
 * Nada aqui toca dado do dono.
 *
 * Regras (revisão de segurança):
 *  - Estúdio que não existe (sem linha em `tenants`, fora o `default`) dá
 *    404 antes de qualquer coisa: nada de plano, uso ou linha criada.
 *  - Reservar: no máximo 30 por hora por IP e estúdio (LIMITE_PUBLICO, sem
 *    dobrar), contadas só depois de o formulário estar certo.
 *  - Ver, cancelar e remarcar pedem o CÓDIGO (com o final aleatório,
 *    `AGD-N-XXXXXX`) e o telefone juntos, com no máximo 20 tentativas em
 *    15 min por IP e estúdio (LIMITE_CONSULTA, sem dobrar), e devolvem só
 *    data, hora, aula, professor e situação. Código antigo (`AGD-N`): a
 *    pessoa fala com o estúdio, que vê e mexe nele no painel.
 *  - A reserva não muda o nome de aluno que já existe nem gasta pacote ou
 *    assinatura dele (lib/create-booking.ts, `publico`).
 */
import { Hono, type Context } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { getSettings, horarioDoDia, isFolga, nomeDaLoja, pixDaLoja } from "../lib/settings.ts";
import { createBooking, cancelBooking, erroDoFormulario } from "../lib/create-booking.ts";
import { codigoPublicoValido } from "../lib/identifiers.ts";
import { getBookingByIdentifier, vagasOcupadas, promoverListaEspera } from "../lib/bookings.ts";
import { carregarAgendamentoFila, gerarFilaParaAgendamento, limparFilaPendente } from "../lib/lembretes.ts";
import { digitsOnly, isValidPhoneBR, isValidDateBR, isValidTimeBR, minutesToTime } from "../../shared/format.ts";
import { ensureSeeded } from "../seed.ts";
import { mostrarMarcaFacin, MSG_PAUSA_PUBLICA } from "../lib/plano.ts";
import { estudioPublico } from "../lib/endereco.ts";
import {
  LIMITE_PUBLICO, LIMITE_CONSULTA, ipDoPedido, tentar, devolverTentativa, mensagemBloqueio,
} from "../core/limite.ts";
import type { BookingRow } from "../lib/bookings.ts";

export const publicRoutes = new Hono();

// Estúdio inexistente: 404 antes de ler plano, criar linha ou chamar o
// thelinkpays. Endereço antigo de quem trocou avisa o novo.
publicRoutes.use("/api/public/*", async (c, next) => {
  const estudio = await estudioPublico(tenantId(c as never));
  if (!estudio.existe) {
    return c.json({
      error: "Estúdio não encontrado.",
      ...(estudio.movidoPara ? { movido_para: estudio.movidoPara } : {}),
    }, 404);
  }
  await next();
});

/** O que a rota pública mostra de um agendamento: nada de nome, telefone,
 * observações, valores ou Pix. */
function resumoPublico(b: BookingRow | null) {
  if (!b) return null;
  return {
    identifier: b.identifier,
    scheduled_date: b.scheduled_date,
    start_time: b.start_time,
    end_time: b.end_time,
    status: b.status,
    aula_name: b.aula_name ?? "",
    professor_name: b.professor_name ?? "",
  };
}

const MSG_CODIGO_ANTIGO = "Este código é do formato antigo. Para ver, cancelar ou remarcar esta aula, fale com o estúdio.";

/** Normaliza o código do pedido; "" se vazio. */
function codigoDoPedido(codigo: string): string {
  return String(codigo ?? "").trim().toUpperCase().slice(0, 40);
}

/**
 * Confere o pedido de consulta (formato do código) e conta no limite por IP
 * e estúdio. Devolve a resposta de erro, ou null para seguir.
 */
async function barrarConsulta(c: Context, tenant: string, codigo: string): Promise<Response | null> {
  if (!codigoPublicoValido(codigo)) return c.json({ error: MSG_CODIGO_ANTIGO }, 400);
  const espera = await tentar([[`consulta:${tenant}:${ipDoPedido(c)}`, LIMITE_CONSULTA]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  return null;
}

/** Código + telefone: o agendamento só aparece se os dois baterem. */
async function agendamentoDoCodigo(tenant: string, codigo: string, telefone: string): Promise<BookingRow | null> {
  const identifier = codigoDoPedido(codigo);
  if (!codigoPublicoValido(identifier)) return null;
  const booking = await getBookingByIdentifier(tenant, identifier);
  if (!booking || booking.aluno_phone !== telefone) return null;
  return booking;
}

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

publicRoutes.get("/api/public/loja", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  const tenantRow = await get<{ nome: string; whatsapp: string }>(
    "SELECT nome, whatsapp FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  const env = c.env as Record<string, unknown> | undefined;
  const nome =
    (settings.nome && settings.nome.trim()) ||
    (tenantRow?.nome && tenantRow.nome.trim()) ||
    (tenant === "default" ? nomeDaLoja(tenant, settings, env) : tenant);
  return c.json({
    tenant,
    nome,
    whatsapp: settings.whatsapp || tenantRow?.whatsapp || "",
    endereco: settings.endereco,
    horarios: settings.horarios,
    marca_facin: await mostrarMarcaFacin(tenant),
    pix: {
      configurado: pixDaLoja(settings, tenant, env, nome) !== null,
    },
  });
});

publicRoutes.get("/api/public/aulas", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const rows = await query(
    "SELECT id, name, description, duration, price, capacidade, color, category, ativo FROM aulas WHERE tenant_id = ? AND COALESCE(ativo, 1) = 1 ORDER BY name",
    [tenant],
  );
  return c.json({ aulas: rows });
});

publicRoutes.get("/api/public/professores", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const rows = await query(
    "SELECT id, name, title, color FROM professores WHERE tenant_id = ? ORDER BY name",
    [tenant],
  );
  return c.json({ professores: rows });
});

publicRoutes.get("/api/public/pacotes", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const rows = await query(
    "SELECT id, nome, aulas_inclusas, preco, validade_dias FROM pacotes WHERE tenant_id = ? AND ativo = 1 ORDER BY preco",
    [tenant],
  );
  return c.json({ pacotes: rows });
});

/**
 * Horários livres de um dia, para uma aula e um professor.
 * `professor_id=0` = qualquer professor: o slot vale quando algum
 * professor tem vaga. Cada slot traz vagas_restantes e professores livres.
 *
 * Performance: 1 query de folgas + 1 query de ocupação do dia (sem N+1).
 */
publicRoutes.get("/api/public/disponibilidade", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const aulaId = Number(c.req.query("aula_id") ?? 0);
  const professorId = Number(c.req.query("professor_id") ?? 0);
  const data = c.req.query("data") ?? "";
  if (!Number.isInteger(aulaId) || aulaId <= 0) return c.json({ error: "Escolha a aula." }, 400);
  if (!isValidDateBR(data)) return c.json({ error: "Data inválida." }, 400);
  const aula = await get<{ id: number; name: string; duration: number; price: number; capacidade: number }>(
    "SELECT id, name, duration, price, capacidade FROM aulas WHERE id = ? AND tenant_id = ? AND COALESCE(ativo, 1) = 1",
    [aulaId, tenant],
  );
  if (!aula) return c.json({ error: "Aula não encontrada." }, 404);
  const settings = await getSettings(tenant);
  const dia = horarioDoDia(settings, data);
  if (!dia) return c.json({ aula, data, horarios: [] });
  const professores = professorId > 0
    ? await query<{ id: number; name: string }>(
        "SELECT id, name FROM professores WHERE id = ? AND tenant_id = ?", [professorId, tenant],
      )
    : await query<{ id: number; name: string }>(
        "SELECT id, name FROM professores WHERE tenant_id = ? ORDER BY name", [tenant],
      );
  if (professores.length === 0) return c.json({ error: "Professor não encontrado." }, 404);

  const weekday = new Date(
    Number(data.slice(0, 4)), Number(data.slice(5, 7)) - 1, Number(data.slice(8, 10)), 12,
  ).getDay();
  const profIds = professores.map((p) => p.id);
  const folgaRows = await query<{ professor_id: number }>(
    `SELECT professor_id FROM folgas_professor
     WHERE tenant_id = ? AND dia_semana = ? AND professor_id IN (${profIds.map(() => "?").join(",")})`,
    [tenant, weekday, ...profIds],
  );
  const folgas = new Set(folgaRows.map((r) => r.professor_id));
  const ocupacaoRows = await query<{ professor_id: number; start_time: string; count: number }>(
    `SELECT professor_id, start_time, COUNT(*) as count FROM agendamentos
     WHERE tenant_id = ? AND aula_id = ? AND scheduled_date = ?
       AND professor_id IN (${profIds.map(() => "?").join(",")})
       AND status IN ('agendado', 'confirmado', 'concluido')
     GROUP BY professor_id, start_time`,
    [tenant, aula.id, data, ...profIds],
  );
  const ocupacao = new Map<string, number>();
  for (const row of ocupacaoRows) {
    ocupacao.set(`${row.professor_id}|${row.start_time}`, row.count);
  }

  const now = new Date();
  const antecedenciaMs = settings.antecedencia_minima_min * 60 * 1000;
  const inicioMin = Number(dia.inicio.slice(0, 2)) * 60 + Number(dia.inicio.slice(3, 5));
  const fimMin = Number(dia.fim.slice(0, 2)) * 60 + Number(dia.fim.slice(3, 5));
  const passo = Math.max(15, settings.intervalo_min);
  const [y, m, d] = data.split("-").map(Number);
  const horarios: Array<{ hora: string; vagas_restantes: number; professores: Array<{ id: number; name: string }> }> = [];
  for (let start = inicioMin; start + aula.duration <= fimMin; start += passo) {
    const hora = minutesToTime(start);
    const [hh, mm] = hora.split(":").map(Number);
    const slot = new Date(y, m - 1, d, hh, mm, 0, 0);
    if (slot.getTime() - now.getTime() < antecedenciaMs) continue;
    const livres: Array<{ id: number; name: string }> = [];
    let vagas = 0;
    for (const prof of professores) {
      if (folgas.has(prof.id)) continue;
      const ocupadas = ocupacao.get(`${prof.id}|${hora}`) ?? 0;
      if (ocupadas < aula.capacidade) {
        livres.push(prof);
        vagas = Math.max(vagas, aula.capacidade - ocupadas);
      }
    }
    if (livres.length > 0) horarios.push({ hora, vagas_restantes: vagas, professores: livres });
  }
  return c.json({ aula, data, horarios });
});

type CorpoReserva = {
  nome?: string; telefone?: string; email?: string; aula_id?: number;
  professor_id?: number; data?: string; hora?: string; observacoes?: string;
  termo_aceito?: boolean;
};

publicRoutes.post("/api/public/agendamentos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  // Erro de formulário responde antes de contar: quem digitou errado (ou
  // dez alunos no Wi-Fi do estúdio) não gasta o limite de ninguém.
  const body = await c.req.json().catch(() => null) as CorpoReserva | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const erro = erroDoFormulario({
    nome: body.nome, telefone: body.telefone, termoAceito: body.termo_aceito === true,
    aulaId: Number(body.aula_id ?? 0), professorId: Number(body.professor_id ?? 0),
    data: String(body.data ?? ""), hora: String(body.hora ?? ""),
  }, true);
  if (erro) return c.json({ error: erro }, 400);
  // Conta antes de criar (numa instrução só): um script não lota a agenda.
  // Sem teto por estúdio, para ninguém de fora conseguir travar a agenda.
  const chave = `pub:${tenant}:${ipDoPedido(c)}`;
  const espera = await tentar([[chave, LIMITE_PUBLICO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const resposta = await reservar(c, tenant, body);
  // Pedido recusado (horário cheio, fora do funcionamento) não criou nada:
  // não pesa no limite.
  if (resposta.status >= 400 && resposta.status !== 402) await devolverTentativa(chave);
  return resposta;
});

async function reservar(c: Context, tenant: string, body: CorpoReserva): Promise<Response> {
  let professorId = Number(body.professor_id ?? 0);
  if (professorId === 0) {
    const aula = await get<{ capacidade: number }>(
      "SELECT capacidade FROM aulas WHERE id = ? AND tenant_id = ?", [Number(body.aula_id ?? 0), tenant],
    );
    if (!aula) return c.json({ error: "Escolha a aula." }, 400);
    const professores = await query<{ id: number }>(
      "SELECT id FROM professores WHERE tenant_id = ? ORDER BY id", [tenant],
    );
    let escolhido = 0;
    for (const prof of professores) {
      if (await isFolga(tenant, prof.id, String(body.data ?? ""))) continue;
      const ocupadas = await vagasOcupadas(tenant, Number(body.aula_id), prof.id, String(body.data ?? ""), String(body.hora ?? ""));
      if (ocupadas < aula.capacidade) { escolhido = prof.id; break; }
    }
    if (!escolhido) return c.json({ error: "Sem vaga neste horário." }, 409);
    professorId = escolhido;
  }
  const result = await createBooking(
    {
      tenant,
      nome: body.nome ?? "",
      telefone: body.telefone ?? "",
      email: body.email ?? "",
      aulaId: Number(body.aula_id ?? 0),
      professorId,
      data: String(body.data ?? ""),
      hora: String(body.hora ?? ""),
      observacoes: body.observacoes ?? "",
      termoAceito: body.termo_aceito === true,
      origem: "agendamento_publico",
      publico: true,
    },
    (c.env ?? {}) as Record<string, unknown>,
  );
  if (result.code === "limite_plano") return c.json({ error: MSG_PAUSA_PUBLICA, code: result.code }, 402);
  if (!result.ok) return c.json({ error: result.error }, 400);
  const settings = await getSettings(tenant);
  const shopName = nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  const apt = await carregarAgendamentoFila(tenant, result.bookingId!);
  if (apt) await gerarFilaParaAgendamento(tenant, shopName, apt, settings.lembrete_janelas);
  const booking = await getBookingByIdentifier(tenant, result.identifier!);
  return c.json({
    ok: true,
    marca_facin: await mostrarMarcaFacin(tenant),
    identifier: result.identifier,
    lista_espera: result.listaEspera,
    credito_origem: result.creditoOrigem,
    total: result.total,
    sinal_valor: result.sinalValor,
    sinal_pix: result.sinalPix ?? "",
    pix_payload: result.pixPayload ?? "",
    // id interno (sem dado pessoal): o painel do próprio estúdio usa.
    booking: booking ? { id: booking.id, ...resumoPublico(booking) } : null,
  }, 201);
}

/**
 * Ver o próprio agendamento: código (AGD-N-XXXXXX, que a pessoa recebe ao marcar)
 * e telefone juntos. Só o telefone não lista nada: quem sabe o número de
 * alguém não descobre onde e quando a pessoa vai estar.
 */
publicRoutes.get("/api/public/meus-agendamentos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const telefone = digitsOnly(c.req.query("telefone") ?? "");
  const codigo = c.req.query("codigo") ?? "";
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Informe o telefone com DDD." }, 400);
  if (!codigo.trim()) return c.json({ error: "Informe o código do agendamento." }, 400);
  const barrado = await barrarConsulta(c, tenant, codigoDoPedido(codigo));
  if (barrado) return barrado;
  const booking = await agendamentoDoCodigo(tenant, codigo, telefone);
  return c.json({ agendamentos: booking ? [resumoPublico(booking)] : [] });
});

publicRoutes.post("/api/public/agendamentos/:id/cancelar", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const identifier = c.req.param("id");
  const body = await c.req.json().catch(() => null) as { telefone?: string } | null;
  const telefone = digitsOnly(body?.telefone ?? "");
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Informe o telefone com DDD." }, 400);
  const barrado = await barrarConsulta(c, tenant, codigoDoPedido(identifier));
  if (barrado) return barrado;
  const booking = await agendamentoDoCodigo(tenant, identifier, telefone);
  if (!booking) return c.json({ error: "Agendamento não encontrado." }, 404);
  if (booking.status === "concluido" || booking.status === "cancelado") {
    return c.json({ error: "Este agendamento não pode ser cancelado." }, 400);
  }
  await cancelBooking(tenant, booking.id);
  await promoverListaEspera(tenant, booking.aula_id, booking.professor_id, booking.scheduled_date, booking.start_time);
  return c.json({ ok: true });
});

publicRoutes.post("/api/public/agendamentos/:id/remarcar", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const identifier = c.req.param("id");
  const body = await c.req.json().catch(() => null) as {
    telefone?: string; data?: string; hora?: string; professor_id?: number;
  } | null;
  const telefone = digitsOnly(body?.telefone ?? "");
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Informe o telefone com DDD." }, 400);
  if (!isValidDateBR(String(body?.data ?? ""))) return c.json({ error: "Data inválida." }, 400);
  const barrado = await barrarConsulta(c, tenant, codigoDoPedido(identifier));
  if (barrado) return barrado;
  const booking = await agendamentoDoCodigo(tenant, identifier, telefone);
  if (!booking) return c.json({ error: "Agendamento não encontrado." }, 404);
  if (booking.status === "concluido" || booking.status === "cancelado") {
    return c.json({ error: "Este agendamento não pode ser remarcado." }, 400);
  }
  const professorId = Number(body?.professor_id ?? booking.professor_id);
  // O professor do corpo tem de ser deste estúdio.
  const professor = await get<{ id: number }>(
    "SELECT id FROM professores WHERE id = ? AND tenant_id = ?", [professorId, tenant],
  );
  if (!professor) return c.json({ error: "Professor não encontrado." }, 400);
  const aula = await get<{ duration: number; capacidade: number }>(
    "SELECT duration, capacidade FROM aulas WHERE id = ? AND tenant_id = ?", [booking.aula_id, tenant],
  );
  if (!aula) return c.json({ error: "Aula não encontrada." }, 404);
  const settings = await getSettings(tenant);
  const dia = horarioDoDia(settings, String(body!.data));
  if (!dia) return c.json({ error: "O estúdio não abre neste dia." }, 400);
  const hora = String(body!.hora ?? "");
  if (!isValidTimeBR(hora)) return c.json({ error: "Hora inválida." }, 400);
  if (hora < dia.inicio || hora >= dia.fim) return c.json({ error: "Horário fora do funcionamento." }, 400);
  const fimHora = minutesToTime(Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5)) + aula.duration);
  if (fimHora > dia.fim) return c.json({ error: "A aula termina depois do fechamento." }, 400);
  // Mesma regra da reserva: nada no passado nem em cima da hora.
  const [ry, rm, rd] = String(body!.data).split("-").map(Number);
  const slot = new Date(ry, rm - 1, rd, Number(hora.slice(0, 2)), Number(hora.slice(3, 5)), 0, 0);
  if (slot.getTime() - Date.now() < settings.antecedencia_minima_min * 60 * 1000) {
    return c.json({ error: `Remarque com pelo menos ${settings.antecedencia_minima_min} min de antecedência.` }, 400);
  }
  if (await isFolga(tenant, professorId, String(body!.data))) {
    return c.json({ error: "O professor não atende neste dia." }, 400);
  }
  const ocupadas = await vagasOcupadas(tenant, booking.aula_id, professorId, String(body!.data), hora);
  if (ocupadas >= aula.capacidade) return c.json({ error: "Sem vaga neste horário." }, 409);
  const old = { aula_id: booking.aula_id, professor_id: booking.professor_id, date: booking.scheduled_date, time: booking.start_time };
  await run(
    "UPDATE agendamentos SET scheduled_date = ?, start_time = ?, end_time = ?, professor_id = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [String(body!.data), hora, fimHora, professorId, booking.id, tenant],
  );
  await limparFilaPendente(tenant, booking.id);
  const apt = await carregarAgendamentoFila(tenant, booking.id);
  if (apt) await gerarFilaParaAgendamento(tenant, nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined), apt, settings.lembrete_janelas);
  await promoverListaEspera(tenant, old.aula_id, old.professor_id, old.date, old.time);
  const updated = await getBookingByIdentifier(tenant, booking.identifier);
  return c.json({ ok: true, booking: resumoPublico(updated) });
});

publicRoutes.get("/api/public/auth-config", async (c) => {
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json({
    tenant,
    google: Boolean((c.env as Record<string, unknown> | undefined)?.GOOGLE_CLIENT_ID),
    emailSenha: true,
    pin: true,
    shopName: nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined),
  });
});

publicRoutes.get("/api/public/tenant", async (c) => {
  const tenant = tenantId(c);
  const row = await get<{ nome: string; whatsapp: string }>(
    "SELECT nome, whatsapp FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  return c.json({ tenant, nome: row?.nome ?? "", whatsapp: row?.whatsapp ?? "" });
});
