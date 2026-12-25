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

/**
 * Erros de formulário (sem ler o banco). A agenda pública confere isto ANTES
 * de contar o pedido no limite: erro de digitação não pesa para ninguém.
 * `professorId` 0 vale quando a rota escolhe o professor livre.
 */
export function erroDoFormulario(input: {
  nome?: string; telefone?: string; termoAceito?: boolean; aulaId: number; professorId: number;
  data: string; hora: string;
}, professorOpcional = false): string | null {
  const nome = (input.nome ?? "").trim();
  const telefone = digitsOnly(input.telefone ?? "");
  if (nome.length < 2) return "Informe o nome completo.";
  if (!isValidPhoneBR(telefone)) return "Informe o telefone com DDD.";
  if (!input.termoAceito) return "É preciso aceitar o termo de responsabilidade.";
  if (!Number.isInteger(input.aulaId) || input.aulaId <= 0) return "Escolha a aula.";
  if (!Number.isInteger(input.professorId) || input.professorId < 0 || (input.professorId === 0 && !professorOpcional)) {
    return "Escolha o professor.";
  }
  if (!isValidDateBR(input.data)) return "Data inválida.";
  if (!isValidTimeBR(input.hora)) return "Hora inválida.";
  return null;
}

export async function createBooking(
  input: CreateBookingInput,
  env: Record<string, unknown>,
  now: Date = new Date(),
): Promise<CreateBookingResult> {
  const tenant = input.tenant;
  const nome = (input.nome ?? "").trim();
  const telefone = digitsOnly(input.telefone ?? "");
  const erro = erroDoFormulario(input);
  if (erro) return { ok: false, error: erro };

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
  let listaEspera = ocupadas >= aula.capacidade;

  const hojeISO = now.toISOString().slice(0, 10);
  const mes = mesDe(input.data);
  // Pix do próprio estúdio; o FACIN_PIX_* do Worker só vale no piloto.
  const pix = pixDaLoja(settings, tenant, env, nomeDaLoja(tenant, settings, env));

  /** Pagamento da aula. Crédito de pacote: descontado JÁ, numa instrução com
   * `creditos_restantes > 0`; dois agendamentos com o último crédito não
   * deixam o saldo negativo (o segundo cai na assinatura ou no avulso). */
  async function pagamento(espera: boolean) {
    let creditoOrigem = "avulso";
    let total = aula!.price;
    let pacoteUsado: number | null = null;
    if (!espera && !input.publico) {
      const pacote = await pacoteComCredito(tenant, aluno!.id, hojeISO);
      if (pacote) {
        const res = await run(
          "UPDATE pacotes_alunos SET creditos_restantes = creditos_restantes - 1 WHERE id = ? AND tenant_id = ? AND creditos_restantes > 0",
          [pacote.id, tenant],
        );
        if (res.changes) pacoteUsado = pacote.id;
      }
      if (pacoteUsado) {
        creditoOrigem = "pacote";
        total = 0;
      } else if (await assinaturaComAulas(tenant, aluno!.id, mes)) {
        creditoOrigem = "assinatura";
        total = 0;
      }
    }
    const sinalValor = total > 0 ? calcularSinal(settings.sinal_tipo, settings.sinal_valor, total) : 0;
    let pixPayload = "";
    if (sinalValor > 0 && pix) {
      pixPayload = buildPixPayload({ chave: pix.chave, nome: pix.nome, cidade: pix.cidade, valor: sinalValor });
    }
    const sinalStatus = sinalValor <= 0 ? "isento" : pixPayload ? "pendente" : "isento";
    return { creditoOrigem, total, pacoteUsado, sinalValor, sinalPix: pixPayload, pixPayload, sinalStatus };
  }

  const identifier = await nextBookingIdentifier();
  let pg = await pagamento(listaEspera);
  const colunas = `(tenant_id, identifier, aluno_id, aula_id, professor_id, scheduled_date, start_time, end_time, status, origem, observacoes, termo_aceito, total, credito_origem, sinal_valor, sinal_status, sinal_pix)`;
  const valores = (status: string, p: typeof pg) => [
    tenant, identifier, aluno!.id, aula.id, professor.id, input.data, input.hora, fimHora, status,
    input.origem ?? "agendamento_publico", (input.observacoes ?? "").trim(), p.total, p.creditoOrigem,
    p.sinalValor, p.sinalStatus, p.sinalPix,
  ];
  let bookingId = 0;
  if (!listaEspera) {
    // A vaga é conferida na própria instrução: duas reservas ao mesmo tempo
    // na última vaga não lotam a turma acima da capacidade.
    const res = await run(
      `INSERT INTO agendamentos ${colunas}
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?
       WHERE (SELECT COUNT(*) FROM agendamentos
              WHERE tenant_id = ? AND aula_id = ? AND professor_id = ? AND scheduled_date = ? AND start_time = ?
                AND status IN ('agendado', 'confirmado', 'concluido')) < ?`,
      [...valores("agendado", pg), tenant, aula.id, professor.id, input.data, input.hora, aula.capacidade],
    );
    if (res.changes) {
      bookingId = Number(res.lastInsertRowid);
    } else {
      // Outra reserva pegou a última vaga: vai para a lista de espera e
      // devolve o crédito de pacote que já tinha descontado.
      listaEspera = true;
      if (pg.pacoteUsado) {
        await run(
          "UPDATE pacotes_alunos SET creditos_restantes = creditos_restantes + 1 WHERE id = ? AND tenant_id = ?",
          [pg.pacoteUsado, tenant],
        );
      }
      pg = await pagamento(true);
    }
  }
  if (listaEspera) {
    const res = await run(
      `INSERT INTO agendamentos ${colunas} VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
      valores("lista_espera", pg),
    );
    bookingId = Number(res.lastInsertRowid);
  }
  const { creditoOrigem, total, sinalValor, sinalPix, pixPayload } = pg;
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
  const booking = await get<{
    id: number; aluno_id: number; status: string; credito_origem: string; scheduled_date: string;
    total: number; sinal_valor: number; sinal_status: string; sinal_pix: string;
  }>(
    "SELECT id, aluno_id, status, credito_origem, scheduled_date, total, sinal_valor, sinal_status, sinal_pix FROM agendamentos WHERE id = ? AND tenant_id = ?",
    [bookingId, tenant],
  );
  if (!booking) return { ok: false, error: "Agendamento não encontrado." };
  if (booking.status !== "agendado" && booking.status !== "confirmado") {
    return { ok: false, error: "Só dá para usar crédito em aula agendada ou confirmada." };
  }
  if (booking.credito_origem !== "avulso") return { ok: false, error: "Esta aula já foi paga com crédito." };
  const hojeISO = now.toISOString().slice(0, 10);
  // Primeiro "pega" o agendamento (só se ainda está avulso, numa instrução):
  // dois cliques ao mesmo tempo não gastam dois créditos na mesma aula. Sinal
  // já confirmado (pago) fica como está, para o caixa do dia não perder o valor.
  const pegar = (origem: string) => run(
    `UPDATE agendamentos SET credito_origem = ?, total = 0,
       sinal_valor = CASE WHEN sinal_status = 'confirmado' THEN sinal_valor ELSE 0 END,
       sinal_pix = CASE WHEN sinal_status = 'confirmado' THEN sinal_pix ELSE '' END,
       sinal_status = CASE WHEN sinal_status = 'confirmado' THEN sinal_status ELSE 'isento' END,
       updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ? AND credito_origem = 'avulso' AND status IN ('agendado', 'confirmado')`,
    [origem, bookingId, tenant],
  );
  const pacote = await pacoteComCredito(tenant, booking.aluno_id, hojeISO);
  if (pacote) {
    if (!(await pegar("pacote")).changes) return { ok: false, error: "Esta aula já foi paga com crédito." };
    const res = await run(
      "UPDATE pacotes_alunos SET creditos_restantes = creditos_restantes - 1 WHERE id = ? AND tenant_id = ? AND creditos_restantes > 0",
      [pacote.id, tenant],
    );
    if (res.changes) return { ok: true, creditoOrigem: "pacote" };
    // O crédito acabou no meio: tenta a assinatura, senão volta a avulso.
    if (await assinaturaComAulas(tenant, booking.aluno_id, mesDe(booking.scheduled_date))) {
      await run("UPDATE agendamentos SET credito_origem = 'assinatura' WHERE id = ? AND tenant_id = ?", [bookingId, tenant]);
      return { ok: true, creditoOrigem: "assinatura" };
    }
    await run(
      `UPDATE agendamentos SET credito_origem = 'avulso', total = ?, sinal_valor = ?, sinal_status = ?, sinal_pix = ?
       WHERE id = ? AND tenant_id = ?`,
      [booking.total, booking.sinal_valor, booking.sinal_status, booking.sinal_pix, bookingId, tenant],
    );
    return { ok: false, error: "O aluno não tem pacote nem assinatura com aula disponível." };
  }
  if (await assinaturaComAulas(tenant, booking.aluno_id, mesDe(booking.scheduled_date))) {
    if (!(await pegar("assinatura")).changes) return { ok: false, error: "Esta aula já foi paga com crédito." };
    return { ok: true, creditoOrigem: "assinatura" };
  }
  return { ok: false, error: "O aluno não tem pacote nem assinatura com aula disponível." };
}

/** Cancela um agendamento e devolve o crédito (pacote ou assinatura). */
export async function cancelBooking(tenant: string, bookingId: number): Promise<boolean> {
  const booking = await get<{ id: number; status: string; credito_origem: string; aluno_id: number; aula_id: number; professor_id: number; scheduled_date: string; start_time: string }>(
    "SELECT id, status, credito_origem, aluno_id, aula_id, professor_id, scheduled_date, start_time FROM agendamentos WHERE id = ? AND tenant_id = ?",
    [bookingId, tenant],
  );
  if (!booking || booking.status === "concluido" || booking.status === "cancelado") return false;
  // Só cancela (e devolve o crédito) quem mudou a situação de fato: dois
  // cancelamentos ao mesmo tempo devolvem um crédito só.
  const res = await run(
    "UPDATE agendamentos SET status = 'cancelado', updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND status NOT IN ('concluido', 'cancelado')",
    [bookingId, tenant],
  );
  if (!res.changes) return false;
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
