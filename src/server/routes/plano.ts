/**
 * Plano do estúdio.
 *
 * GET  /api/owner/plano : uso do mês, teto, estado e recursos (só o tenant logado).
 * POST /api/suporte/plano: ativação MANUAL pelo suporte facin. Exige o
 *   header x-facin-suporte igual a FACIN_SUPORTE_TOKEN; sem o segredo
 *   configurado a rota fica desligada. Nunca cobra nada.
 * POST /api/suporte/acesso: o suporte cria ou troca o PIN de um estúdio que
 *   existe (o piloto `default`, ou quem ficou sem entrar). Mesmo segredo.
 *   Troca o jwt_secret: todo token antigo do estúdio cai.
 *
 * As duas contam o pedido antes de conferir o segredo (`suporte:<ip>`, mesmo
 * limite do login): ninguém fica chutando o segredo.
 */
import { Hono } from "hono";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner, mesmoSegredo, definirAcessoPeloSuporte } from "../lib/auth.ts";
import { LIMITE_CONTA, ipDoPedido, tentar, limparTentativas, mensagemBloqueio } from "../core/limite.ts";
import type { Context } from "hono";
import { PLANOS, PLANO_CONFIG, ROTULOS_RECURSO, RECURSOS_PAGOS, type Plano } from "../lib/plano-config.ts";
import { definirPlano, listarAlunosAtivos, usoDoMes } from "../lib/plano.ts";

export const planoRoutes = new Hono();

/** Confere o segredo do suporte. Devolve a resposta de erro, ou null se passou. */
async function barrarSemSuporte(c: Context): Promise<Response | null> {
  const env = c.env as { FACIN_SUPORTE_TOKEN?: unknown } | undefined;
  const segredo = typeof env?.FACIN_SUPORTE_TOKEN === "string" ? env.FACIN_SUPORTE_TOKEN : "";
  if (!segredo) return c.json({ error: "Ativação manual desligada neste ambiente." }, 404);
  const chave = `suporte:${ipDoPedido(c)}`;
  const espera = await tentar([[chave, LIMITE_CONTA]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const enviado = c.req.header("x-facin-suporte") ?? "";
  if (!mesmoSegredo(enviado, segredo)) return c.json({ error: "Acesso negado." }, 403);
  await limparTentativas(chave);
  return null;
}

planoRoutes.get("/api/owner/plano", async (c) => {
  if (!(await requireOwner(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c as never);
  const uso = await usoDoMes(tenant);
  const alunos = await listarAlunosAtivos(tenant, uso.mes);
  return c.json({
    ...uso,
    carencia_horas: PLANO_CONFIG.carenciaHoras,
    usuarios_painel_gratis: PLANO_CONFIG.gratis.usuariosPainel,
    linha_marca: PLANO_CONFIG.linhaMarca,
    recursos_pagos: RECURSOS_PAGOS.map((id) => ({ id, rotulo: ROTULOS_RECURSO[id], liberado: uso.recursos[id] })),
    alunos_ativos_lista: alunos,
  });
});

planoRoutes.post("/api/suporte/plano", async (c) => {
  const barrado = await barrarSemSuporte(c);
  if (barrado) return barrado;
  const body = await c.req.json().catch(() => null) as { tenant?: string; plano?: string; observacao?: string } | null;
  const tenant = String(body?.tenant ?? "").trim();
  const plano = String(body?.plano ?? "");
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(tenant)) return c.json({ error: "Informe o estúdio (tenant)." }, 400);
  if (!(PLANOS as readonly string[]).includes(plano)) return c.json({ error: "Plano deve ser gratis ou pago." }, 400);
  const salvo = await definirPlano(tenant, plano as Plano, { observacao: body?.observacao });
  return c.json({ ok: true, tenant, ...salvo });
});

planoRoutes.post("/api/suporte/acesso", async (c) => {
  const barrado = await barrarSemSuporte(c);
  if (barrado) return barrado;
  const body = await c.req.json().catch(() => null) as { tenant?: string; pin?: string } | null;
  const tenant = String(body?.tenant ?? "").trim();
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(tenant)) return c.json({ error: "Informe o estúdio (tenant)." }, 400);
  const result = await definirAcessoPeloSuporte(tenant, String(body?.pin ?? ""));
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
  return c.json({ ok: true, tenant });
});
