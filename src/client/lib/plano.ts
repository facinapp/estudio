/** Tipos e textos do plano do estúdio (espelha GET /api/owner/plano). */

export type EstadoUso = "livre" | "perto" | "carencia" | "pausado" | "ilimitado";

export type PlanoInfo = {
  mes: string;
  plano: "gratis" | "pago";
  ativado_em: string;
  origem: string;
  alunos_ativos: number;
  teto: number | null;
  estado: EstadoUso;
  carencia_inicio: string | null;
  carencia_fim: string | null;
  carencia_horas: number;
  novos_alunos_pausados: boolean;
  marca_facin: boolean;
  linha_marca: string;
  usuarios_painel_gratis: number;
  recursos_pagos: Array<{ id: string; rotulo: string; liberado: boolean }>;
  alunos_ativos_lista: Array<{ aluno_id: number; aluno_name: string; contado_em: string }>;
};

const FUSO = "America/Sao_Paulo";

/** "2026-12" -> "dezembro". */
export function nomeDoMes(mes: string): string {
  const [ano, m] = mes.split("-").map(Number);
  if (!ano || !m) return mes;
  return new Date(Date.UTC(ano, m - 1, 15)).toLocaleDateString("pt-BR", { month: "long", timeZone: FUSO });
}

/** Primeiro dia do mês seguinte, por extenso curto: "1º de janeiro". */
export function viradaDoMes(mes: string): string {
  const [ano, m] = mes.split("-").map(Number);
  if (!ano || !m) return "";
  const prox = new Date(Date.UTC(ano, m, 15));
  return `1º de ${prox.toLocaleDateString("pt-BR", { month: "long", timeZone: FUSO })}`;
}

/** ISO -> "sex, 11/12 às 14:30" no fuso do estúdio. */
export function quandoCurto(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const dia = d.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: FUSO }).replace(".", "");
  const hora = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: FUSO });
  return `${dia} às ${hora}`;
}

/** Tempo restante até um ISO: "2 dias e 5 horas", "3 horas", "menos de 1 hora". */
export function faltaAte(iso: string | null, agora = new Date()): string {
  if (!iso) return "";
  const ms = new Date(iso).getTime() - agora.getTime();
  if (ms <= 0) return "";
  const horas = Math.floor(ms / 3_600_000);
  if (horas < 1) return "menos de 1 hora";
  const dias = Math.floor(horas / 24);
  const resto = horas % 24;
  const h = (n: number) => `${n} ${n === 1 ? "hora" : "horas"}`;
  if (dias === 0) return h(horas);
  const d = `${dias} ${dias === 1 ? "dia" : "dias"}`;
  return resto ? `${d} e ${h(resto)}` : d;
}

/** Frase curta do aviso do topo do painel; "" quando não há o que avisar. */
export function avisoDoPlano(p: PlanoInfo): string {
  if (p.estado === "perto" && p.teto) {
    const faltam = Math.max(p.teto - p.alunos_ativos, 0);
    return `Faltam ${faltam} ${faltam === 1 ? "aluno ativo" : "alunos ativos"} para o limite do plano grátis em ${nomeDoMes(p.mes)}.`;
  }
  if (p.estado === "carencia") {
    return `Limite do plano grátis atingido. Tudo segue funcionando por mais ${faltaAte(p.carencia_fim) || "algumas horas"}.`;
  }
  if (p.estado === "pausado") {
    return "Reservas de alunos novos pausadas neste mês. Agenda, caixa e alunos ativos seguem normais.";
  }
  return "";
}
