/** Formatação e helpers de UI compartilhados no painel. */

export function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function hojeISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function statusPill(status: string): { bg: string; color: string; label: string } {
  switch (status) {
    case "agendado": return { bg: "#FBF0D9", color: "#78440A", label: "Agendado" };
    case "confirmado": return { bg: "#E3F1EA", color: "#0D4F2F", label: "Confirmado" };
    case "concluido": return { bg: "#E3F1EA", color: "#0D4F2F", label: "Concluído" };
    case "cancelado": return { bg: "#FBE6E4", color: "#8B1D1D", label: "Cancelado" };
    case "lista_espera": return { bg: "#E7E2D7", color: "#4A4640", label: "Lista de espera" };
    default: return { bg: "#E7E2D7", color: "#4A4640", label: status };
  }
}

export type ScreenId =
  | "hoje"
  | "aulas"
  | "professores"
  | "alunos"
  | "pacotes"
  | "produtos"
  | "caixa"
  | "lembretes"
  | "mensagens"
  | "ajustes"
  | "plano";

export const MAIN_NAV: Array<{ id: ScreenId; label: string }> = [
  { id: "hoje", label: "Hoje" },
  { id: "aulas", label: "Aulas" },
  { id: "alunos", label: "Alunos" },
  { id: "caixa", label: "Caixa" },
];

export const MAIS_NAV: Array<{ id: ScreenId; label: string; hint: string }> = [
  { id: "professores", label: "Professores", hint: "Equipe e comissões" },
  { id: "produtos", label: "Produtos", hint: "Estoque da loja" },
  { id: "pacotes", label: "Pacotes", hint: "Créditos de aulas" },
  { id: "lembretes", label: "Lembretes", hint: "Confirmações e WhatsApp" },
  { id: "mensagens", label: "Mensagens", hint: "Avisos para alunos" },
  { id: "ajustes", label: "Ajustes", hint: "Nome, horários e slug" },
  { id: "plano", label: "Plano", hint: "Alunos ativos no mês e recursos" },
];
