/**
 * Plano do estúdio: ÚNICO ponto de configuração de teto, carência e preço.
 *
 * Métrica do segmento: alunos ativos no mês. Um aluno vira ativo quando
 * uma reserva dele é confirmada pela primeira vez no mês (fuso de São
 * Paulo). Reserva em lista de espera não conta; reservas são ilimitadas
 * em qualquer plano.
 *
 * Preços são PROPOSTA aguardando decisão do dono do facin. Nada aqui é
 * cobrado: a ativação do plano pago é manual (suporte), registrada no D1.
 */

export const PLANOS = ["gratis", "pago"] as const;
export type Plano = (typeof PLANOS)[number];

export const RECURSOS_PAGOS = [
  "relatorios_periodo",
  "exportar_csv",
  "caixa_periodo",
  "portal_professor",
  "usuarios_extras",
  "sem_marca_facin",
] as const;
export type RecursoPago = (typeof RECURSOS_PAGOS)[number];

export const PLANO_CONFIG = {
  fuso: "America/Sao_Paulo",
  metrica: "alunos_ativos",
  gratis: {
    tetoAlunosAtivos: 15,
    usuariosPainel: 1,
  },
  pago: {
    tetoAlunosAtivos: null,
  },
  carenciaHoras: 72,
  /** Fração do teto a partir da qual o painel avisa que está perto. */
  avisoPerto: 0.8,
  linhaMarca: "Aula reservada com o facin",
  proposta: {
    status: "proposta_aguardando_decisao",
    planoPagoMensal: 49.9,
    planoPagoAnualMensal: 39.9,
    addons: {
      usuario_extra_mensal: 9.9,
      unidade_extra_mensal: 24.9,
    },
  },
} as const;

export const ROTULOS_RECURSO: Record<RecursoPago, string> = {
  relatorios_periodo: "Relatórios de receita e frequência por período, por aula e por professor",
  exportar_csv: "Exportação dos relatórios em CSV",
  caixa_periodo: "Fechamento de caixa por período e comissão detalhada por professor",
  portal_professor: "Portal do professor, com login próprio para acompanhar as turmas",
  usuarios_extras: "Mais pessoas da equipe no painel",
  sem_marca_facin: "Página do estúdio e agendamento sem a marca facin",
};

export function recursosDoPlano(plano: Plano): Record<RecursoPago, boolean> {
  const liberado = plano === "pago";
  return Object.fromEntries(RECURSOS_PAGOS.map((r) => [r, liberado])) as Record<RecursoPago, boolean>;
}

export function tetoDoPlano(plano: Plano): number | null {
  return plano === "pago" ? PLANO_CONFIG.pago.tetoAlunosAtivos : PLANO_CONFIG.gratis.tetoAlunosAtivos;
}
