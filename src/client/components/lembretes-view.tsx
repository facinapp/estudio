/** Tela Lembretes — fila de confirmações e avisos WhatsApp. */
import { useEffect, useState } from "preact/hooks";
import { api, type FilaItem } from "../api";
import { Banner, Card, EmptyState, ErrorState, RowActions, ScreenHeader, SkeletonList, TouchButton } from "./ui";

export function LembretesView() {
  const [fila, setFila] = useState<FilaItem[]>([]);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [filtro, setFiltro] = useState<"pendente" | "todos">("pendente");

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const f = await api<{ fila: FilaItem[] }>("GET", "/api/lembretes");
      setFila(f.fila);
    } catch (e) {
      setErro((e as Error).message);
      setFila([]);
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function marcarEnviado(id: number) {
    setErro("");
    setOk("");
    try {
      await api("POST", `/api/lembretes/${id}/enviado`);
      setOk("Marcado como enviado.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  const confirmacoes = fila.filter((f) => f.tipo === "confirmacao" && (filtro === "todos" || f.status === "pendente"));
  const lembretes = fila.filter((f) => f.tipo === "lembrete" && (filtro === "todos" || f.status === "pendente"));
  const pendentes = fila.filter((f) => f.status === "pendente");

  if (carregando && fila.length === 0 && !erro) {
    return (
      <div>
        <ScreenHeader title="Lembretes" subtitle="Confirmações e avisos no WhatsApp." />
        <SkeletonList rows={3} />
      </div>
    );
  }

  if (erro && fila.length === 0) {
    return (
      <div>
        <ScreenHeader title="Lembretes" />
        <ErrorState message={erro} onRetry={carregar} />
      </div>
    );
  }

  return (
    <div>
      <ScreenHeader
        title="Lembretes"
        subtitle="Toque, abra o WhatsApp e marque como enviado."
        action={
          <TouchButton style={{ width: "auto", padding: "0 16px" }} onClick={carregar}>
            Atualizar
          </TouchButton>
        }
      />
      {erro && <Banner kind="error">{erro}</Banner>}
      {ok && <Banner kind="ok">{ok}</Banner>}

      <div class="chip-row" style={{ marginBottom: 16 }}>
        <button
          type="button"
          class={filtro === "pendente" ? "chip chip-active" : "chip"}
          onClick={() => setFiltro("pendente")}
        >
          Pendentes ({pendentes.length})
        </button>
        <button
          type="button"
          class={filtro === "todos" ? "chip chip-active" : "chip"}
          onClick={() => setFiltro("todos")}
        >
          Todos ({fila.length})
        </button>
      </div>

      {fila.length === 0 && (
        <EmptyState
          title="Fila vazia"
          body="Quando houver aulas agendadas, as confirmações e lembretes aparecem aqui com o link pronto."
          actionLabel="Atualizar fila"
          onAction={carregar}
        />
      )}

      {confirmacoes.length > 0 && <h2 class="section-title">Confirmações</h2>}
      {confirmacoes.map((f) => (
        <FilaCard key={f.id} item={f} onEnviado={() => marcarEnviado(f.id)} />
      ))}

      {lembretes.length > 0 && <h2 class="section-title">Lembretes de aula</h2>}
      {lembretes.map((f) => (
        <FilaCard key={f.id} item={f} onEnviado={() => marcarEnviado(f.id)} />
      ))}

      {fila.length > 0 && confirmacoes.length === 0 && lembretes.length === 0 && filtro === "pendente" && (
        <EmptyState
          title="Nada pendente"
          body="Tudo que estava na fila já foi marcado como enviado."
          actionLabel="Ver todos"
          onAction={() => setFiltro("todos")}
        />
      )}
    </div>
  );
}

function FilaCard(props: { item: FilaItem; onEnviado: () => void }) {
  const f = props.item;
  const pendente = f.status === "pendente";
  return (
    <Card muted={!pendente} style={{ marginBottom: 12 }}>
      <div class="row-between">
        <p class="item-title">{f.aluno_name}</p>
        <span class="pill" style={{ background: pendente ? "#FBF0D9" : "#E3F1EA", color: pendente ? "#78440A" : "#0D4F2F" }}>
          {pendente ? "Pendente" : "Enviado"}
        </span>
      </div>
      <p class="item-meta">
        {f.identifier}
        {f.scheduled_date ? ` · ${f.scheduled_date}` : ""}
        {f.start_time ? ` ${f.start_time}` : ""}
      </p>
      <p class="item-meta" style={{ marginTop: 8 }}>{f.mensagem}</p>
      {pendente && (
        <RowActions>
          <TouchButton variant="primary" href={f.whatsapp_link} style={{ flex: 1 }}>Enviar no WhatsApp</TouchButton>
          <TouchButton style={{ flex: 1 }} onClick={props.onEnviado}>Marcar enviado</TouchButton>
        </RowActions>
      )}
    </Card>
  );
}
