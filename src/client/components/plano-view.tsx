/** Tela Plano: uso do mês em alunos ativos, limite, carência e recursos. */
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { type PlanoInfo, faltaAte, nomeDoMes, quandoCurto, viradaDoMes } from "../lib/plano";
import { Card, EmptyState, ErrorState, ScreenHeader, SkeletonList } from "./ui";
import { AssinarThelinkpays, useThelinkpays } from "./assinar-thelinkpays";

function rotuloEstado(p: PlanoInfo): { texto: string; tom: "ok" | "atencao" | "alerta" | "pago" } {
  switch (p.estado) {
    case "ilimitado": return { texto: "Plano pago", tom: "pago" };
    case "perto": return { texto: "Perto do limite", tom: "atencao" };
    case "carencia": return { texto: "Em carência", tom: "atencao" };
    case "pausado": return { texto: "Alunos novos pausados", tom: "alerta" };
    default: return { texto: "Plano grátis", tom: "ok" };
  }
}

function MedidorDeUso(props: { p: PlanoInfo }) {
  const { p } = props;
  const mes = nomeDoMes(p.mes);
  if (p.teto === null) {
    return (
      <div class="uso-medidor">
        <p class="uso-numero">
          <span class="font-mono">{p.alunos_ativos}</span>
          <span class="uso-de"> {p.alunos_ativos === 1 ? "aluno ativo" : "alunos ativos"} em {mes}</span>
        </p>
        <p class="uso-legenda">Sem limite de alunos ativos no plano pago.</p>
      </div>
    );
  }
  const pct = Math.min(100, Math.round((p.alunos_ativos / p.teto) * 100));
  const tom = p.estado === "pausado" ? "alerta" : p.estado === "livre" ? "ok" : "atencao";
  return (
    <div class="uso-medidor">
      <p class="uso-numero">
        <span class="font-mono">{p.alunos_ativos}</span>
        <span class="uso-de"> de {p.teto} alunos ativos em {mes}</span>
      </p>
      <div
        class={`uso-barra uso-barra-${tom}`}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={p.teto}
        aria-valuenow={p.alunos_ativos}
        aria-label={`${p.alunos_ativos} de ${p.teto} alunos ativos`}
      >
        <span style={{ width: `${pct}%` }} />
      </div>
      <p class="uso-legenda">A contagem recomeça em {viradaDoMes(p.mes)}. Reservas seguem ilimitadas.</p>
    </div>
  );
}

function AvisoDeEstado(props: { p: PlanoInfo }) {
  const { p } = props;
  if (p.estado === "perto" && p.teto) {
    const faltam = Math.max(p.teto - p.alunos_ativos, 0);
    return (
      <div class="plano-aviso plano-aviso-atencao">
        <p class="plano-aviso-titulo">Quase no limite do mês</p>
        <p>
          Faltam {faltam} {faltam === 1 ? "aluno ativo" : "alunos ativos"}. Ao chegar em {p.teto}, o estúdio
          ganha {p.carencia_horas} horas de carência com tudo funcionando.
        </p>
      </div>
    );
  }
  if (p.estado === "carencia") {
    const falta = faltaAte(p.carencia_fim);
    return (
      <div class="plano-aviso plano-aviso-atencao" role="status">
        <p class="plano-aviso-titulo">Limite atingido, carência em andamento</p>
        <p>
          Tudo segue funcionando{falta ? ` por mais ${falta}` : ""}, até {quandoCurto(p.carencia_fim)}.
          Depois disso, só reservas de alunos novos ficam pausadas até {viradaDoMes(p.mes)}.
        </p>
      </div>
    );
  }
  if (p.estado === "pausado") {
    return (
      <div class="plano-aviso plano-aviso-alerta" role="status">
        <p class="plano-aviso-titulo">Reservas de alunos novos pausadas</p>
        <p>
          A carência terminou em {quandoCurto(p.carencia_fim)}. Alunos que ainda não reservaram em{" "}
          {nomeDoMes(p.mes)} não conseguem marcar aula online até {viradaDoMes(p.mes)} ou até o plano pago ser ativado.
        </p>
        <ul class="plano-segue">
          <li>Agenda já marcada e aulas em andamento</li>
          <li>Caixa, comissões e vendas</li>
          <li>Reservas de quem já é aluno ativo no mês</li>
          <li>Consulta de alunos, aulas e histórico</li>
        </ul>
      </div>
    );
  }
  return null;
}

export function PlanoView() {
  const tlp = useThelinkpays();
  const [p, setP] = useState<PlanoInfo | null>(null);
  const [erro, setErro] = useState("");

  async function carregar() {
    setErro("");
    try {
      setP(await api<PlanoInfo>("GET", "/api/owner/plano"));
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  useEffect(() => { carregar(); }, []);

  if (erro && !p) {
    return (
      <div>
        <ScreenHeader title="Plano" />
        <ErrorState message={erro} onRetry={carregar} />
      </div>
    );
  }
  if (!p) {
    return (
      <div>
        <ScreenHeader title="Plano" subtitle="Uso do mês e recursos do estúdio." />
        <SkeletonList rows={3} />
      </div>
    );
  }

  const estado = rotuloEstado(p);
  const pago = p.plano === "pago";

  return (
    <div>
      <ScreenHeader title="Plano" subtitle="Uso do mês e recursos do estúdio." />

      <Card className="plano-resumo">
        <div class="row-between" style={{ marginBottom: 16 }}>
          <p class="plano-nome">{pago ? "Plano pago" : "Plano grátis"}</p>
          <span class={`plano-selo plano-selo-${estado.tom}`}>{estado.texto}</span>
        </div>
        <MedidorDeUso p={p} />
        {pago && p.ativado_em && (
          <p class="uso-legenda" style={{ marginTop: 8 }}>Ativo desde {quandoCurto(p.ativado_em)}.</p>
        )}
      </Card>

      <AvisoDeEstado p={p} />

      <h2 class="section-title">O que conta como aluno ativo</h2>
      <Card muted>
        <p class="plano-explica">
          Cada aluno conta uma vez no mês, quando a primeira reserva dele é confirmada. Reservas novas do mesmo
          aluno não contam de novo, e reservas apenas criadas ou na lista de espera não contam.
        </p>
      </Card>

      <h2 class="section-title">Recursos</h2>
      <ul class="recursos-lista">
        <li class="recurso recurso-liberado">
          <span>Reservas ilimitadas, agenda, caixa do dia e lembretes por WhatsApp</span>
          <span class="recurso-selo">Incluído</span>
        </li>
        {p.recursos_pagos.map((r) => (
          <li key={r.id} class={r.liberado ? "recurso recurso-liberado" : "recurso recurso-bloqueado"}>
            <span>{r.rotulo}</span>
            <span class="recurso-selo">{r.liberado ? "Incluído" : "Plano pago"}</span>
          </li>
        ))}
      </ul>
      {!pago && (
        <p class="uso-legenda" style={{ marginTop: 8 }}>
          No plano grátis o painel tem {p.usuarios_painel_gratis} acesso e as páginas públicas mostram a linha
          "{p.linha_marca}".
        </p>
      )}

<AssinarThelinkpays estado={tlp} />
      {!tlp?.ligado && (<>
      {!pago && (
        <Card className="plano-ativar">
          <p class="plano-aviso-titulo">Como ativar o plano pago</p>
          <p class="plano-explica">
            A ativação é feita pelo suporte do facin, direto com você. Nada é cobrado automaticamente pelo painel
            e nenhum dado do estúdio muda de lugar.
          </p>
        </Card>
      )}
      </>)}
      <h2 class="section-title">Alunos ativos em {nomeDoMes(p.mes)}</h2>
      {p.alunos_ativos_lista.length === 0 ? (
        <EmptyState title="Nenhum aluno ativo ainda" body="Quando uma reserva for confirmada, o aluno aparece aqui." />
      ) : (
        <ul class="ativos-lista">
          {p.alunos_ativos_lista.map((a, i) => (
            <li key={a.aluno_id}>
              <span class="ativos-ordem font-mono">{i + 1}</span>
              <span class="ativos-nome">{a.aluno_name || "Aluno"}</span>
              <span class="ativos-quando">{quandoCurto(a.contado_em)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
