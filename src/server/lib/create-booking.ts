/**
 * Criação de agendamento — a regra de negócio central do estúdio.
 *
 * Valida: nome, telefone com DDD, aula, professor, data e hora, termo de
 * responsabilidade aceito. Resolve o aluno pelo telefone (cria quando não
 * existe). Verifica capacidade da aula: turma cheia -> lista de espera.
 * Resolve o pagamento da aula (só no painel; a agenda pública entra
 * avulsa), nesta ordem: crédito de pacote válido -> assinatura ativa com
 * aulas no mês -> avulso (preço da aula). Sinal via
 * Pix na chave do próprio estúdio (Ajustes). Sem chave, o agendamento segue
 * com sinal_status=isento).
 */
import { get, query, run } from "../db.ts";
import { digitsOnly, isValidDateBR, isValidTimeBR, isValidPhoneBR, minutesToTime } from "../../shared/format.ts";
import { nextBookingIdentifier } from "./identifiers.ts";
import { getSettings, horarioDoDia, isFolga, nomeDaLoja, pixDaLoja, type Settings } from "./settings.ts";
import { vagasOcupadas } from "./bookings.ts";
import { calcularSinal, mesDe } from "./retencao.ts";
import { buildPixPayload } from "../core/pix.ts";
import { podeCriarReserva } from "./plano.ts";

export interface CreateBookingInput {
  tenant: string;
  nome: string;
  telefone: string;
  email?: string;
  aulaId: number;
  professorId: number;
  data: string;
  hora: string;
  observacoes?: string;
  termoAceito: boolean;
  origem?: string;
  /**
   * Pedido da agenda pública (sem login). Quem sabe o telefone de um aluno
   * não pode falar por ele: a reserva pública não muda o nome do aluno que
   * já existe e não gasta pacote nem assinatura sozinha (entra avulsa; o
   * dono aplica o crédito no painel, em "Usar pacote/assinatura").
   */
  publico?: boolean;
}

export interface CreateBookingResult {
  ok: boolean;
  error?: string;
  code?: "limite_plano";
  bookingId?: number;
  identifier?: string;
  alunoId?: number;
  listaEspera?: boolean;
  creditoOrigem?: string;
  total?: number;
  sinalValor?: number;
  sinalPix?: string;
  pixPayload?: string;
}

interface AulaRow {
  id: number;
  name: string;
  duration: number;
  price: number;
  capacidade: number;
}

interface ProfessorRow {
  id: number;
  name: string;
  comissao_percent: number;
}

export function isPastDateTime(dateISO: string, timeHHMM: string, now: Date): boolean {
  const [y, m, d] = dateISO.split("-").map(Number);
  const [hh, mm] = timeHHMM.split(":").map(Number);
  const slot = new Date(y, m - 1, d, hh, mm, 0, 0);
  return slot.getTime() < now.getTime();
}

/** Quantas aulas o aluno já usou da assinatura neste mês. */
async function assinaturaUsoNoMes(tenant: string, alunoId: number, mes: string): Promise<number> {
  const row = await get<{ count: number }>(
    `SELECT COUNT(*) as count FROM agendamentos
     WHERE tenant_id = ? AND aluno_id = ? AND credito_origem = 'assinatura'
       AND status IN ('agendado', 'confirmado', 'concluido') AND substr(scheduled_date, 1, 7) = ?`,
    [tenant, alunoId, mes],
  );
  return row?.count ?? 0;
}

/** Pacote válido do aluno com créditos (o mais antigo primeiro). */
async function pacoteComCredito(tenant: string, alunoId: number, hojeISO: string): Promise<{ id: number; creditos_restantes: number } | null> {
  const rows = await query<{ id: number; creditos_restantes: number }>(
    `SELECT id, creditos_restantes FROM pacotes_alunos
     WHERE tenant_id = ? AND aluno_id = ? AND creditos_restantes > 0 AND valido_ate >= ?
     ORDER BY comprado_em ASC, id ASC LIMIT 1`,
    [tenant, alunoId, hojeISO],
  );
  return rows[0] ?? null;
}

/** Assinatura ativa do aluno com aulas restantes no mês. */
async function assinaturaComAulas(tenant: string, alunoId: number, mes: string): Promise<{ id: number; aulas_mes: number } | null> {
  const rows = await query<{ id: number; aulas_mes: number }>(
    `SELECT id, aulas_mes FROM assinaturas
     WHERE tenant_id = ? AND aluno_id = ? AND ativa = 1 ORDER BY inicio DESC LIMIT 1`,
    [tenant, alunoId],
  );
  const assinatura = rows[0];
  if (!assinatura) return null;
  if (assinatura.aulas_mes === 0) return assinatura;
  const usados = await assinaturaUsoNoMes(tenant, alunoId, mes);
  return usados < assinatura.aulas_mes ? assinatura : null;
}

export async function createBooking(
  input: CreateBookingInput,
  env: Record<string, unknown>,
  now: Date = new Date(),
): Promise<CreateBookingResult> {
  const tenant = input.tenant;
  const nome = (input.nome ?? "").trim();
  const telefone = digitsOnly(input.telefone ?? "");
  if (nome.length < 2) return { ok: false, error: "Informe o nome completo." };
  if (!isValidPhoneBR(telefone)) return { ok: false, error: "Informe o telefone com DDD." };
  if (!input.termoAceito) return { ok: false, error: "É preciso aceitar o termo de responsabilidade." };
  if (!Number.isInteger(input.aulaId) || input.aulaId <= 0) return { ok: false, error: "Escolha a aula." };
  if (!Number.isInteger(input.professorId) || input.professorId <= 0) return { ok: false, error: "Escolha o professor." };
  if (!isValidDateBR(input.data)) return { ok: false, error: "Data inválida." };
  if (!isValidTimeBR(input.hora)) return { ok: false, error: "Hora inválida." };

  const aula = await get<AulaRow>(
    "SELECT id, name, duration, price, capacidade FROM aulas WHERE id = ? AND tenant_id = ?",
    [input.aulaId, tenant],
  );
  if (!aula) return { ok: false, error: "Aula não encontrada." };
  const professor = await get<ProfessorRow>(
    "SELECT id, name, comissao_percent FROM professores WHERE id = ? AND tenant_id = ?",
    [input.professorId, tenant],
  );
  if (!professor) return { ok: false, error: "Professor não encontrado." };

  const settings: Settings = await getSettings(tenant);
  const dia = horarioDoDia(settings, input.data);
  if (!dia) return { ok: false, error: "O estúdio não abre neste dia." };
  if (input.hora < dia.inicio || input.hora >= dia.fim) {
    return { ok: false, error: `Horário fora do funcionamento (${dia.inicio} às ${dia.fim}).` };
  }
  const fimHora = minutesToTime(
    Number(input.hora.slice(0, 2)) * 60 + Number(input.hora.slice(3, 5)) + aula.duration,
  );
  if (fimHora > dia.fim) return { ok: false, error: "A aula termina depois do fechamento." };
  if (await isFolga(tenant, professor.id, input.data)) {
    return { ok: false, error: "O professor não atende neste dia." };
  }
  if (isPastDateTime(input.data, input.hora, now)) {
    return { ok: false, error: "Escolha um horário no futuro." };
  }
  const antecedenciaMs = settings.antecedencia_minima_min * 60 * 1000;
  const [y, m, d] = input.data.split("-").map(Number);
  const [hh, mm] = input.hora.split(":").map(Number);
  const slot = new Date(y, m - 1, d, hh, mm, 0, 0);
  if (slot.getTime() - now.getTime() < antecedenciaMs) {
    return { ok: false, error: `Agende com pelo menos ${settings.antecedencia_minima_min} min de antecedência.` };
  }

  let aluno = await get<{ id: number; name: string; assinante: number }>(
    "SELECT id, name, assinante FROM alunos WHERE tenant_id = ? AND phone = ?",
    [tenant, telefone],
  );
  if (!(await podeCriarReserva(tenant, aluno?.id ?? null, now))) {
    return { ok: false, error: "limite_plano", code: "limite_plano" };
  }
  if (!aluno) {
    const res = await run(
      "INSERT INTO alunos (tenant_id, name, email, phone) VALUES (?, ?, ?, ?)",
      [tenant, nome, (input.email ?? "").trim(), telefone],
    );
    aluno = { id: Number(res.lastInsertRowid), name: nome, assinante: 0 };
  } else if (aluno.name !== nome && !input.publico) {
    await run("UPDATE alunos SET name = ? WHERE id = ? AND tenant_id = ?", [nome, aluno.id, tenant]);
  }

  const ocupadas = await vagasOcupadas(tenant, aula.id, professor.id, input.data, input.hora);
  const listaEspera = ocupadas >= aula.capacidade;

  const hojeISO = now.toISOString().slice(0, 10);
  const mes = mesDe(input.data);
  let creditoOrigem = "avulso";
  let total = aula.price;
  let pacoteUsado: { id: number; creditos_restantes: number } | null = null;
  if (!listaEspera && !input.publico) {
    pacoteUsado = await pacoteComCredito(tenant, aluno.id, hojeISO);
    if (pacoteUsado) {
      creditoOrigem = "pacote";
      total = 0;
    } else {
      const assinatura = await assinaturaComAulas(tenant, aluno.id, mes);
      if (assinatura) {
        creditoOrigem = "assinatura";
        total = 0;
      }
    }
  }

  const sinalValor = total > 0 ? calcularSinal(settings.sinal_tipo, settings.sinal_valor, total) : 0;
  // Pix do próprio estúdio; o FACIN_PIX_* do Worker só vale no piloto.
  const pix = pixDaLoja(settings, tenant, env, nomeDaLoja(tenant, settings, env));
  let sinalPix = "";
  let pixPayload = "";
  if (sinalValor > 0 && pix) {
    pixPayload = buildPixPayload({ chave: pix.chave, nome: pix.nome, cidade: pix.cidade, valor: sinalValor });
    sinalPix = pixPayload;
  }
  const sinalStatus = sinalValor <= 0 ? "isento" : pixPayload ? "pendente" : "isento";

  const identifier = await nextBookingIdentifier();
  const status = listaEspera ? "lista_espera" : "agendado";
  const res = await run(
    `INSERT INTO agendamentos (tenant_id, identifier, aluno_id, aula_id, professor_id, scheduled_date, start_time, end_time, status, origem, observacoes, termo_aceito, total, credito_origem, sinal_valor, sinal_status, sinal_pix)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
    [tenant, identifier, aluno.id, aula.id, professor.id, input.data, input.hora, fimHora, status,
     input.origem ?? "agendamento_publico", (input.observacoes ?? "").trim(), total, creditoOrigem,
     sinalValor, sinalStatus, sinalPix],
  );
  const bookingId = Number(res.lastInsertRowid);
  if (pacoteUsado) {
    await run(
      "UPDATE pacotes_alunos SET creditos_restantes = creditos_restantes - 1 WHERE id = ? AND tenant_id = ?",
      [pacoteUsado.id, tenant],
    );
  }
  return {
    ok: true,
    bookingId,
    identifier,
    alunoId: aluno.id,
    listaEspera,
    creditoOrigem,
    total,
    sinalValor,
    sinalPix,
    pixPayload,
  };
}

/**
 * Painel: paga um agendamento avulso com o pacote ou a assinatura do aluno
 * (as reservas da agenda pública entram avulsas). Some o sinal.
 */
export async function usarCreditoNoAgendamento(
  tenant: string, bookingId: number, now: Date = new Date(),
): Promise<{ ok: boolean; error?: string; creditoOrigem?: string }> {
  const booking = await get<{ id: number; aluno_id: number; status: string; credito_origem: string; scheduled_date: string }>(
    "SELECT id, aluno_id, status, credito_origem, scheduled_date FROM agendamentos WHERE id = ? AND tenant_id = ?",
    [bookingId, tenant],
  );
  if (!booking) return { ok: false, error: "Agendamento não encontrado." };
  if (booking.status !== "agendado" && booking.status !== "confirmado") {
    return { ok: false, error: "Só dá para usar crédito em aula agendada ou confirmada." };
  }
  if (booking.credito_origem !== "avulso") return { ok: false, error: "Esta aula já foi paga com crédito." };
  const hojeISO = now.toISOString().slice(0, 10);
  let origem = "";
  const pacote = await pacoteComCredito(tenant, booking.aluno_id, hojeISO);
  if (pacote) {
    const res = await run(
      "UPDATE pacotes_alunos SET creditos_restantes = creditos_restantes - 1 WHERE id = ? AND tenant_id = ? AND creditos_restantes > 0",
      [pacote.id, tenant],
    );
    if (res.changes) origem = "pacote";
  }
  if (!origem && (await assinaturaComAulas(tenant, booking.aluno_id, mesDe(booking.scheduled_date)))) origem = "assinatura";
  if (!origem) return { ok: false, error: "O aluno não tem pacote nem assinatura com aula disponível." };
  await run(
    `UPDATE agendamentos SET credito_origem = ?, total = 0, sinal_valor = 0, sinal_status = 'isento', sinal_pix = '',
       updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`,
    [origem, bookingId, tenant],
  );
  return { ok: true, creditoOrigem: origem };
}

/** Cancela um agendamento e devolve o crédito (pacote ou assinatura). */
export async function cancelBooking(tenant: string, bookingId: number): Promise<boolean> {
  const booking = await get<{ id: number; status: string; credito_origem: string; aluno_id: number; aula_id: number; professor_id: number; scheduled_date: string; start_time: string }>(
    "SELECT id, status, credito_origem, aluno_id, aula_id, professor_id, scheduled_date, start_time FROM agendamentos WHERE id = ? AND tenant_id = ?",
    [bookingId, tenant],
  );
  if (!booking || booking.status === "concluido" || booking.status === "cancelado") return false;
  await run(
    "UPDATE agendamentos SET status = 'cancelado', updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [bookingId, tenant],
  );
  if (booking.credito_origem === "pacote") {
    const pacote = await get<{ id: number }>(
      `SELECT id FROM pacotes_alunos WHERE tenant_id = ? AND aluno_id = ?
       ORDER BY comprado_em DESC, id DESC LIMIT 1`,
      [tenant, booking.aluno_id],
    );
    if (pacote) {
      await run(
        "UPDATE pacotes_alunos SET creditos_restantes = creditos_restantes + 1 WHERE id = ? AND tenant_id = ?",
        [pacote.id, tenant],
      );
    }
  }
  return true;
}
