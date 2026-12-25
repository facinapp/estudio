/**
 * Retenção — sinal via Pix, assinatura e retorno.
 *
 * Tudo manual e sem cobrança automática: o sinal é confirmado à mão pelo
 * dono, a assinatura é paga à mão (registrada em assinatura_pagamentos) e
 * o lembrete de retorno é uma mensagem pronta via wa.me (ver
 * lib/lembretes.ts).
 */
import { get, query } from "../db.ts";
import type { Settings, SinalTipo } from "./settings.ts";

/** Arredonda reais para centavos, sem erro de ponto flutuante. */
export function arredondarCentavos(valor: number): number {
  return Math.round(valor * 100) / 100;
}

/**
 * Valor do sinal para um total: fixo (R$) ou percentual do total, limitado
 * ao total. Tipo "nenhum" ou total zerado (crédito de pacote/assinatura)
 * -> 0.
 */
export function calcularSinal(tipo: SinalTipo, valorConfig: number, total: number): number {
  if (total <= 0) return 0;
  if (tipo === "fixo") return Math.min(arredondarCentavos(valorConfig), total);
  if (tipo === "percentual") return Math.min(arredondarCentavos((total * valorConfig) / 100), total);
  return 0;
}

/** Mês AAAA-MM de uma data AAAA-MM-DD. */
export function mesDe(dataISO: string): string {
  return (dataISO ?? "").slice(0, 7);
}

/** Quantas aulas concluídas o aluno já usou no mês (cortesia da assinatura). */
export async function assinaturaUsoNoMes(tenant: string, alunoId: number, mes: string): Promise<number> {
  const row = await get<{ count: number }>(
    `SELECT COUNT(*) as count FROM agendamentos
     WHERE tenant_id = ? AND aluno_id = ? AND status = 'concluido'
       AND credito_origem = 'assinatura' AND substr(scheduled_date, 1, 7) = ?`,
    [tenant, alunoId, mes],
  );
  return row?.count ?? 0;
}

export interface AssinaturaStatus {
  assinante: boolean;
  ativo: boolean;
  inclusas: number;
  usadas: number;
  restantes: number;
  /** Este agendamento entra na assinatura (valor 0) ou cobra normal? */
  cortesiaDisponivel: boolean;
}

/** O aluno tem aula da assinatura disponível neste mês? */
export async function assinaturaStatus(
  tenant: string, settings: Settings,
  aluno: { id: number; assinante: number },
  mes: string,
): Promise<AssinaturaStatus> {
  const assinante = Number(aluno.assinante) === 1;
  const ativo = settings.assinatura_ativo && settings.assinatura_aulas_mes > 0;
  const usadas = assinante && ativo ? await assinaturaUsoNoMes(tenant, aluno.id, mes) : 0;
  const restantes = ativo ? Math.max(0, settings.assinatura_aulas_mes - usadas) : 0;
  return {
    assinante,
    ativo: !!ativo,
    inclusas: settings.assinatura_aulas_mes,
    usadas,
    restantes,
    cortesiaDisponivel: assinante && !!ativo && restantes > 0,
  };
}

/** Última visita concluída de cada aluno — base da lista "Hora de voltar". */
export interface RetornoRow {
  aluno_id: number;
  aluno_name: string;
  aluno_phone: string;
  ultima_visita: string;
  dias_sem_visita: number;
}

export async function listarRetorno(tenant: string, retornoDias: number, hojeISO: string): Promise<RetornoRow[]> {
  const rows = await query<{
    aluno_id: number; aluno_name: string; aluno_phone: string; ultima_visita: string;
  }>(
    `SELECT a.aluno_id, al.name as aluno_name, al.phone as aluno_phone,
            MAX(a.scheduled_date) as ultima_visita
     FROM agendamentos a
     JOIN alunos al ON al.id = a.aluno_id AND al.tenant_id = a.tenant_id
     WHERE a.tenant_id = ? AND a.status = 'concluido'
       AND COALESCE(al.nao_receber_whatsapp, 0) = 0
     GROUP BY a.aluno_id`,
    [tenant],
  );
  const hoje = new Date(`${hojeISO}T12:00:00`);
  const out: RetornoRow[] = [];
  for (const r of rows) {
    const ultima = new Date(`${r.ultima_visita}T12:00:00`);
    const dias = Math.floor((hoje.getTime() - ultima.getTime()) / (1000 * 60 * 60 * 24));
    if (dias < retornoDias) continue;
    const futuro = await get<{ count: number }>(
      `SELECT COUNT(*) as count FROM agendamentos
       WHERE tenant_id = ? AND aluno_id = ? AND status IN ('agendado', 'confirmado')
         AND scheduled_date >= ?`,
      [tenant, r.aluno_id, hojeISO],
    );
    if ((futuro?.count ?? 0) > 0) continue;
    out.push({
      aluno_id: r.aluno_id,
      aluno_name: r.aluno_name,
      aluno_phone: r.aluno_phone,
      ultima_visita: r.ultima_visita,
      dias_sem_visita: dias,
    });
  }
  return out.sort((a, b) => b.dias_sem_visita - a.dias_sem_visita);
}
