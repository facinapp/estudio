/**
 * Camada de plano: plano por tenant, contador mensal de alunos ativos e
 * soft-paywall com carência.
 *
 * Contador: `uso_mensal` é um livro com uma linha por (tenant, mês, aluno).
 * A linha nasce SÓ quando uma reserva do aluno é confirmada (nunca na
 * criação, nunca em lista de espera) e INSERT OR IGNORE garante que cada
 * aluno conta uma vez por mês. O mês é calculado no fuso de São Paulo.
 *
 * Soft-paywall (plano grátis): ao atingir o teto, abre carência de 72h e
 * tudo segue funcionando. Depois dela, só fica pausada a criação de reserva
 * para aluno que ainda NÃO está ativo no mês. Agenda marcada, confirmação,
 * check-in, caixa, cadastros e leitura nunca travam.
 */
import { get, query, run } from "../db.ts";
import { PLANOS, PLANO_CONFIG, recursosDoPlano, tetoDoPlano, type Plano, type RecursoPago } from "./plano-config.ts";

export type EstadoUso = "livre" | "perto" | "carencia" | "pausado" | "ilimitado";

export interface PlanoTenant {
  plano: Plano;
  ativado_em: string;
  origem: string;
  observacao: string;
}

export interface UsoDoMes {
  mes: string;
  plano: Plano;
  ativado_em: string;
  origem: string;
  alunos_ativos: number;
  teto: number | null;
  estado: EstadoUso;
  carencia_inicio: string | null;
  carencia_fim: string | null;
  novos_alunos_pausados: boolean;
  marca_facin: boolean;
  recursos: Record<RecursoPago, boolean>;
}

const HORA_MS = 60 * 60 * 1000;

/** Mês AAAA-MM de um instante, no fuso do estúdio (America/Sao_Paulo). */
export function mesSaoPaulo(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: PLANO_CONFIG.fuso,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  const y = parts.find((p) => p.type === "year")?.value ?? "0000";
  const m = parts.find((p) => p.type === "month")?.value ?? "00";
  return `${y}-${m}`;
}

function normalizarPlano(value: unknown): Plano {
  return (PLANOS as readonly string[]).includes(String(value)) ? (value as Plano) : "gratis";
}

interface PlanoRow {
  plano: string;
  ativado_em: string;
  origem: string;
  observacao: string;
  carencia_mes: string;
  carencia_inicio: string;
}

async function lerPlanoRow(tenant: string): Promise<PlanoRow | null> {
  return get<PlanoRow>(
    "SELECT plano, ativado_em, origem, observacao, carencia_mes, carencia_inicio FROM tenant_plano WHERE tenant_id = ?",
    [tenant],
  );
}

export async function getPlano(tenant: string): Promise<PlanoTenant> {
  const row = await lerPlanoRow(tenant);
  return {
    plano: normalizarPlano(row?.plano),
    ativado_em: row?.ativado_em ?? "",
    origem: row?.origem ?? "",
    observacao: row?.observacao ?? "",
  };
}

/** Ativação manual (suporte). Registra data e origem; nunca cobra nada. */
export async function definirPlano(
  tenant: string,
  plano: Plano,
  opts: { observacao?: string; now?: Date } = {},
): Promise<PlanoTenant> {
  const now = (opts.now ?? new Date()).toISOString();
  await run(
    `INSERT INTO tenant_plano (tenant_id, plano, ativado_em, origem, observacao, updated_at)
     VALUES (?, ?, ?, 'manual', ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET
       plano = excluded.plano, ativado_em = excluded.ativado_em,
       origem = 'manual', observacao = excluded.observacao, updated_at = excluded.updated_at`,
    [tenant, plano, now, (opts.observacao ?? "").slice(0, 200), now],
  );
  return getPlano(tenant);
}

export async function contarAlunosAtivos(tenant: string, mes: string): Promise<number> {
  const row = await get<{ n: number }>(
    "SELECT COUNT(*) as n FROM uso_mensal WHERE tenant_id = ? AND mes = ?",
    [tenant, mes],
  );
  return row?.n ?? 0;
}

export async function alunoAtivoNoMes(tenant: string, alunoId: number, mes: string): Promise<boolean> {
  const row = await get<{ aluno_id: number }>(
    "SELECT aluno_id FROM uso_mensal WHERE tenant_id = ? AND mes = ? AND aluno_id = ?",
    [tenant, mes, alunoId],
  );
  return row !== null;
}

/** Abre a carência do mês uma única vez, quando o grátis chega ao teto. */
async function abrirCarenciaSeTeto(tenant: string, mes: string, now: Date): Promise<void> {
  const row = await lerPlanoRow(tenant);
  const plano = normalizarPlano(row?.plano);
  const teto = tetoDoPlano(plano);
  if (teto === null) return;
  if (row?.carencia_mes === mes && row.carencia_inicio) return;
  const ativos = await contarAlunosAtivos(tenant, mes);
  if (ativos < teto) return;
  const inicio = now.toISOString();
  await run(
    `INSERT INTO tenant_plano (tenant_id, plano, carencia_mes, carencia_inicio, updated_at)
     VALUES (?, 'gratis', ?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET
       carencia_mes = excluded.carencia_mes, carencia_inicio = excluded.carencia_inicio,
       updated_at = excluded.updated_at`,
    [tenant, mes, inicio, inicio],
  );
}

/**
 * Evento que conclui a métrica: reserva confirmada. Idempotente: o mesmo
 * aluno no mesmo mês não conta de novo. Devolve true se contou agora.
 */
export async function registrarReservaConfirmada(
  tenant: string,
  alunoId: number,
  agendamentoId: number,
  now: Date = new Date(),
): Promise<boolean> {
  if (!alunoId) return false;
  const mes = mesSaoPaulo(now);
  const res = await run(
    `INSERT OR IGNORE INTO uso_mensal (tenant_id, mes, aluno_id, agendamento_id, contado_em)
     VALUES (?, ?, ?, ?, ?)`,
    [tenant, mes, alunoId, agendamentoId, now.toISOString()],
  );
  const contou = (res.changes ?? 0) > 0;
  if (contou) await abrirCarenciaSeTeto(tenant, mes, now);
  return contou;
}

export async function usoDoMes(tenant: string, now: Date = new Date()): Promise<UsoDoMes> {
  const mes = mesSaoPaulo(now);
  const row = await lerPlanoRow(tenant);
  const plano = normalizarPlano(row?.plano);
  const teto = tetoDoPlano(plano);
  const ativos = await contarAlunosAtivos(tenant, mes);
  const carenciaInicio = row?.carencia_mes === mes && row.carencia_inicio ? row.carencia_inicio : null;
  const carenciaFim = carenciaInicio
    ? new Date(new Date(carenciaInicio).getTime() + PLANO_CONFIG.carenciaHoras * HORA_MS).toISOString()
    : null;

  let estado: EstadoUso;
  if (teto === null) estado = "ilimitado";
  else if (ativos >= teto) {
    estado = carenciaFim && now.getTime() >= new Date(carenciaFim).getTime() ? "pausado" : "carencia";
  } else if (ativos >= Math.ceil(teto * PLANO_CONFIG.avisoPerto)) estado = "perto";
  else estado = "livre";

  return {
    mes,
    plano,
    ativado_em: row?.ativado_em ?? "",
    origem: row?.origem ?? "",
    alunos_ativos: ativos,
    teto,
    estado,
    carencia_inicio: teto === null ? null : carenciaInicio,
    carencia_fim: teto === null ? null : carenciaFim,
    novos_alunos_pausados: estado === "pausado",
    marca_facin: plano === "gratis",
    recursos: recursosDoPlano(plano),
  };
}

export async function temRecurso(tenant: string, recurso: RecursoPago): Promise<boolean> {
  const { plano } = await getPlano(tenant);
  return recursosDoPlano(plano)[recurso];
}

/** Marca "Aula reservada com o facin": aparece no grátis, some no pago. */
export async function mostrarMarcaFacin(tenant: string): Promise<boolean> {
  return !(await temRecurso(tenant, "sem_marca_facin"));
}

/**
 * Pode criar reserva nova? Só nega depois da carência, no grátis, e só
 * para aluno que ainda não está ativo no mês (aluno já ativo segue
 * reservando à vontade). `alunoId` null = aluno novo no estúdio.
 */
export async function podeCriarReserva(
  tenant: string,
  alunoId: number | null,
  now: Date = new Date(),
): Promise<boolean> {
  const mes = mesSaoPaulo(now);
  await abrirCarenciaSeTeto(tenant, mes, now);
  const uso = await usoDoMes(tenant, now);
  if (!uso.novos_alunos_pausados) return true;
  if (alunoId && (await alunoAtivoNoMes(tenant, alunoId, mes))) return true;
  return false;
}

export async function listarAlunosAtivos(tenant: string, mes: string): Promise<Array<{ aluno_id: number; aluno_name: string; contado_em: string }>> {
  return query(
    `SELECT u.aluno_id, COALESCE(a.name, '') as aluno_name, u.contado_em
     FROM uso_mensal u LEFT JOIN alunos a ON a.id = u.aluno_id AND a.tenant_id = u.tenant_id
     WHERE u.tenant_id = ? AND u.mes = ? ORDER BY u.contado_em ASC`,
    [tenant, mes],
  );
}

export const MSG_PAUSA_PAINEL =
  `O estúdio passou de ${PLANO_CONFIG.gratis.tetoAlunosAtivos} alunos ativos no mês no plano grátis e a carência de ${PLANO_CONFIG.carenciaHoras} horas acabou. Reservas de alunos novos ficam pausadas até o mês virar ou o plano pago ser ativado. Quem já é aluno ativo no mês segue reservando normalmente.`;

export const MSG_PAUSA_PUBLICA =
  "As reservas online para novos alunos deste estúdio estão pausadas neste mês. Fale direto com o estúdio para marcar a sua aula.";
