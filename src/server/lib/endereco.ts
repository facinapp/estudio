/**
 * Endereço (slug) do estúdio: quando ele está em uso e quando o estúdio
 * existe para as rotas públicas.
 *
 * Um estúdio antigo pode ter dono e dados sem linha em `tenants` (criado
 * pelo setup de PIN aberto ou pelo modo piloto, antes do cadastro). Por isso
 * "em uso" olha TODAS as tabelas com `tenant_id`, não só `tenants`: um
 * cadastro ou uma troca de endereço nunca pode pegar, apagar ou fundir os
 * dados de outro estúdio.
 *
 * A troca de endereço deixa uma linha de reserva em `tenants` para o
 * endereço antigo (`slug_trocado_em = 'movido:<novo>'`), sem dono: ninguém
 * se cadastra com ele e quem tem o link antigo é avisado do novo.
 */
import { get } from "../db.ts";
import { DEFAULT_TENANT } from "./tenancy.ts";

/** Todas as tabelas com `tenant_id`, menos `tenants` (que muda à parte). */
export const TABELAS_DO_TENANT = [
  "tenant_contas", "owner_auth", "configuracoes", "professores", "folgas_professor",
  "aulas", "alunos", "produtos", "pacotes", "pacotes_alunos", "assinaturas",
  "assinatura_pagamentos", "agendamentos", "agendamento_produtos", "lembretes_fila",
  "mensagens_agendadas", "mensagem_envios", "tenant_plano", "uso_mensal",
] as const;

export const PREFIXO_MOVIDO = "movido:";

/**
 * Situação de um endereço:
 *  - "livre": nenhuma tabela tem linha para ele;
 *  - "solto": só uma linha de `tenant_plano` grátis, criada sozinha quando
 *    alguém abriu a vitrine com esse `?tenant=` (pode ser apagada);
 *  - "ocupado": qualquer outra linha (estúdio, dono, conta, dados, plano
 *    pago, reserva de endereço antigo). Nunca apagar: responder 409.
 */
export async function situacaoDoEndereco(slug: string): Promise<"livre" | "solto" | "ocupado"> {
  if (slug === DEFAULT_TENANT) return "ocupado";
  const tenant = await get<{ n: number }>("SELECT COUNT(*) as n FROM tenants WHERE tenant_id = ?", [slug]);
  if ((tenant?.n ?? 0) > 0) return "ocupado";
  let solto = false;
  for (const tabela of TABELAS_DO_TENANT) {
    if (tabela === "tenant_plano") {
      const plano = await get<{ plano: string }>("SELECT plano FROM tenant_plano WHERE tenant_id = ?", [slug]);
      if (!plano) continue;
      if (plano.plano === "pago") return "ocupado";
      solto = true;
      continue;
    }
    const row = await get<{ n: number }>(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = ?`, [slug]);
    if ((row?.n ?? 0) > 0) return "ocupado";
  }
  return solto ? "solto" : "livre";
}

/**
 * O estúdio existe para as rotas públicas? `default` sempre; os outros só
 * com linha em `tenants`. Endereço antigo de um estúdio que mudou devolve
 * o endereço novo em `movidoPara`.
 */
export async function estudioPublico(tenant: string): Promise<{ existe: boolean; movidoPara?: string }> {
  if (tenant === DEFAULT_TENANT) return { existe: true };
  const row = await get<{ slug_trocado_em: string }>(
    "SELECT slug_trocado_em FROM tenants WHERE tenant_id = ?", [tenant],
  );
  if (!row) return { existe: false };
  if (String(row.slug_trocado_em ?? "").startsWith(PREFIXO_MOVIDO)) {
    return { existe: false, movidoPara: row.slug_trocado_em.slice(PREFIXO_MOVIDO.length) };
  }
  return { existe: true };
}
