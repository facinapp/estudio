/** Tela Hoje — agenda do dia, confirmações e retorno. */
import { useEffect, useState } from "preact/hooks";
import { api, type Agendamento, type FilaItem } from "../api";
import { formatBRL, hojeISO, statusPill } from "../lib/format";
import { DateInput, parseDateInput, formatDateInput } from "./date-input";
import { Banner, Card, EmptyState, ErrorState, RowActions, ScreenHeader, SkeletonList, TouchButton } from "./ui";

export function HojeView() {
  const [data, setData] = useState(hojeISO());
  const [resumo, setResumo] = useState<null | {
    total: number; por_status: Record<string, number>; receita: number; proximos: Agendamento[];
  }>(null);
  const [fila, setFila] = useState<FilaItem[]>([]);
  const [retorno, setRetorno] = useState<Array<{
    aluno_id: number; aluno_name: string; aluno_phone: string;
    ultima_visita: string; dias_sem_visita: number; mensagem: string; whatsapp_link: string;
  }>>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [forma, setForma] = useState<Record<number, string>>({});

  async function carregar(d: string) {
    setErro("");
    setCarregando(true);
    try {
      const r = await api<{ total: number; por_status: Record<string, number>; receita: number; proximos: Agendamento[] }>(
        "GET", `/api/owner/resumo?data=${d}`,
      );
      setResumo(r);
      const f = await api<{ fila: FilaItem[] }>("GET", "/api/lembretes");
      setFila(f.fila);
      const ret = await api<{ lista: typeof retorno }>("GET", "/api/retencao/retorno");
      setRetorno(ret.lista);
    } catch (e) {
      setErro((e as Error).message);
      setResumo(null);
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(data); }, [data]);

  async function mudarStatus(id: number, status: string) {
    try {
      const body: Record<string, unknown> = { status };
      if (status === "concluido") {
        const f = forma[id];
        if (!f) { setErro("Escolha a forma de pagamento para concluir."); return; }
        body.forma_pagamento = f;
      }
      await api("PATCH", `/api/owner/agendamentos/${id}/status`, body);
      await carregar(data);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function marcarEnviado(id: number) {
    try {
      await api("POST", `/api/lembretes/${id}/enviado`);
      await carregar(data);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && !resumo) {
    return (
      <div>
        <ScreenHeader title="Dia organizado" subtitle="Agenda, confirmações e quem sumiu." />
        <SkeletonList rows={4} />
      </div>
    );
  }

  if (erro && !resumo) {
    return (
      <div>
        <ScreenHeader title="Dia organizado" />
        <ErrorState message={erro} onRetry={() => carregar(data)} />
      </div>
    );
  }

  const confirmacoes = fila.filter((f) => f.tipo === "confirmacao" && f.status === "pendente");
  const lembretes = fila.filter((f) => f.tipo === "lembrete" && f.status === "pendente");

  return (
    <div>
      <ScreenHeader title="Dia organizado" subtitle="O que acontece hoje no estúdio." />
      <div style={{ marginBottom: 16 }}>
        <DateInput
          value={formatDateInput(data)}
          onChange={(v) => {
            const iso = parseDateInput(v);
            if (iso) setData(iso);
          }}
        />
      </div>
      {erro && <Banner kind="error">{erro}</Banner>}
      {resumo && (
        <div class="stat-row">
          <Card style={{ flex: 1, textAlign: "center" }}>
            <p class="font-mono stat-number">{resumo.total}</p>
            <p class="stat-label">aulas no dia</p>
          </Card>
          <Card style={{ flex: 1, textAlign: "center" }}>
            <p class="font-mono stat-number">{formatBRL(resumo.receita)}</p>
            <p class="stat-label">receita do dia</p>
          </Card>
        </div>
      )}

      <h2 class="section-title">Próximas aulas</h2>
      {resumo?.proximos.length === 0 && (
        <EmptyState
          title="Nada agendado neste dia"
          body="Quando um aluno marcar aula, ela aparece aqui com confirmar e cancelar."
        />
      )}
      {resumo?.proximos.map((b) => {
        const pill = statusPill(b.status);
        return (
          <Card key={b.id} style={{ marginBottom: 12 }}>
            <div class="row-between">
              <p class="item-title">{b.aluno_name}</p>
              <span class="pill" style={{ background: pill.bg, color: pill.color }}>{pill.label}</span>
            </div>
            <p class="item-meta">{b.aula_name} com {b.professor_name}</p>
            <p class="font-mono item-meta">
              {b.start_time} às {b.end_time} · {formatBRL(b.total)}
              {b.credito_origem !== "avulso" ? ` · ${b.credito_origem}` : ""}
            </p>
            <p class="item-meta">Código {b.identifier}</p>
            {b.sinal_status === "pendente" && (
              <p class="banner-warn">
                Sinal de {formatBRL(b.sinal_valor)} aguardando confirmação.
                <button
                  type="button"
                  class="link-btn"
                  onClick={async () => {
                    await api("POST", `/api/owner/agendamentos/${b.id}/sinal-confirmado`);
                    await carregar(data);
                  }}
                >
                  Confirmar recebimento
                </button>
              </p>
            )}
            {b.credito_origem === "avulso" && b.total > 0 && (b.status === "agendado" || b.status === "confirmado") && (
              <p class="item-meta">
                <button
                  type="button"
                  class="link-btn"
                  onClick={async () => {
                    setErro("");
                    try {
                      await api("POST", `/api/owner/agendamentos/${b.id}/usar-credito`);
                    } catch (e) {
                      setErro((e as Error).message);
                    }
                    await carregar(data);
                  }}
                >
                  Usar pacote ou assinatura do aluno
                </button>
              </p>
            )}
            <RowActions>
              {b.status === "agendado" && (
                <TouchButton style={{ flex: 1 }} onClick={() => mudarStatus(b.id, "confirmado")}>Confirmar</TouchButton>
              )}
              {b.status === "confirmado" && (
                <>
                  <select
                    class="field"
                    style={{ height: 48, flex: 1 }}
                    value={forma[b.id] ?? ""}
                    onChange={(e) => setForma({ ...forma, [b.id]: (e.target as HTMLSelectElement).value })}
                  >
                    <option value="">Pagamento...</option>
                    <option value="pix">Pix</option>
                    <option value="dinheiro">Dinheiro</option>
                    <option value="cartao">Cartão</option>
                  </select>
                  <TouchButton variant="primary" style={{ flex: 1 }} onClick={() => mudarStatus(b.id, "concluido")}>Concluir</TouchButton>
                </>
              )}
              {(b.status === "agendado" || b.status === "confirmado") && (
                <TouchButton style={{ flex: 1 }} onClick={() => mudarStatus(b.id, "cancelado")}>Cancelar</TouchButton>
              )}
            </RowActions>
          </Card>
        );
      })}

      <h2 class="section-title">Confirmar hoje</h2>
      {confirmacoes.length === 0 && <p class="muted">Nada para confirmar agora.</p>}
      {confirmacoes.map((f) => (
        <Card key={f.id} style={{ marginBottom: 12 }}>
          <p class="item-title">{f.aluno_name} · {f.identifier}</p>
          <p class="item-meta">{f.mensagem}</p>
          <RowActions>
            <TouchButton variant="primary" href={f.whatsapp_link} style={{ flex: 1 }}>Enviar no WhatsApp</TouchButton>
            <TouchButton style={{ flex: 1 }} onClick={() => marcarEnviado(f.id)}>Marcar enviado</TouchButton>
          </RowActions>
        </Card>
      ))}

      <h2 class="section-title">Lembretes para enviar</h2>
      {lembretes.length === 0 && <p class="muted">Nenhum lembrete pendente.</p>}
      {lembretes.map((f) => (
        <Card key={f.id} style={{ marginBottom: 12 }}>
          <p class="item-title">{f.aluno_name} · {f.identifier}</p>
          <p class="item-meta">{f.mensagem}</p>
          <RowActions>
            <TouchButton variant="primary" href={f.whatsapp_link} style={{ flex: 1 }}>Enviar no WhatsApp</TouchButton>
            <TouchButton style={{ flex: 1 }} onClick={() => marcarEnviado(f.id)}>Marcar enviado</TouchButton>
          </RowActions>
        </Card>
      ))}

      <h2 class="section-title">Hora de voltar</h2>
      {retorno.length === 0 && <p class="muted">Ninguém sumido por aqui.</p>}
      {retorno.map((r) => (
        <Card key={r.aluno_id} style={{ marginBottom: 12 }}>
          <p class="item-title">{r.aluno_name}</p>
          <p class="item-meta">
            Última visita {formatDateInput(r.ultima_visita)} · {r.dias_sem_visita} dias sem aparecer
          </p>
          <p class="item-meta">{r.mensagem}</p>
          <TouchButton variant="primary" href={r.whatsapp_link} style={{ marginTop: 12 }}>Chamar no WhatsApp</TouchButton>
        </Card>
      ))}
    </div>
  );
}
