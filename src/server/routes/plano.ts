/**
 * Plano do estúdio.
 *
 * GET  /api/owner/plano : uso do mês, teto, estado e recursos (só o tenant logado).
 * POST /api/suporte/plano: ativação MANUAL pelo suporte facin. Exige o
 *   header x-facin-suporte igual a FACIN_SUPORTE_TOKEN; sem o segredo
 *   configurado a rota fica desligada. Nunca cobra nada.
 */
import { Hono } from "hono";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import { PLANOS, PLANO_CONFIG, ROTULOS_RECURSO, RECURSOS_PAGOS, type Plano } from "../lib/plano-config.ts";
import { definirPlano, listarAlunosAtivos, usoDoMes } from "../lib/plano.ts";

export const planoRoutes = new Hono();

function mesmoSegredo(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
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
  const env = c.env as { FACIN_SUPORTE_TOKEN?: unknown } | undefined;
  const segredo = typeof env?.FACIN_SUPORTE_TOKEN === "string" ? env.FACIN_SUPORTE_TOKEN : "";
  if (!segredo) return c.json({ error: "Ativação manual desligada neste ambiente." }, 404);
  const enviado = c.req.header("x-facin-suporte") ?? "";
  if (!mesmoSegredo(enviado, segredo)) return c.json({ error: "Acesso negado." }, 403);
  const body = await c.req.json().catch(() => null) as { tenant?: string; plano?: string; observacao?: string } | null;
  const tenant = String(body?.tenant ?? "").trim();
  const plano = String(body?.plano ?? "");
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(tenant)) return c.json({ error: "Informe o estúdio (tenant)." }, 400);
  if (!(PLANOS as readonly string[]).includes(plano)) return c.json({ error: "Plano deve ser gratis ou pago." }, 400);
  const salvo = await definirPlano(tenant, plano as Plano, { observacao: body?.observacao });
  return c.json({ ok: true, tenant, ...salvo });
});
