/** Mensagens do dono — avisos manuais para os alunos, com link wa.me. */
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { Banner, Card, EmptyState, ErrorState, RowActions, ScreenHeader, SkeletonList, TouchButton } from "./ui";

interface Mensagem {
  id: number;
  titulo: string;
  mensagem: string;
  enviar_apos: string;
  status: string;
  envios: number;
  enviados: number;
}

interface Envio {
  id: number;
  aluno_id: number;
  aluno_name: string;
  aluno_phone: string;
  status: string;
  mensagem: string;
  whatsapp_link: string;
}

export function MessagesView() {
  const [mensagens, setMensagens] = useState<Mensagem[]>([]);
  const [titulo, setTitulo] = useState("");
  const [texto, setTexto] = useState("");
  const [aberta, setAberta] = useState<null | { id: number; titulo: string; envios: Envio[] }>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [criando, setCriando] = useState(false);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const d = await api<{ mensagens: Mensagem[] }>("GET", "/api/mensagens");
      setMensagens(d.mensagens);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function criar() {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      await api("POST", "/api/mensagens", { titulo, mensagem: texto });
      setTitulo("");
      setTexto("");
      setCriando(false);
      setOk("Mensagem criada.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  async function abrir(id: number, tituloMsg: string) {
    setErro("");
    try {
      const d = await api<{ envios: Envio[] }>("GET", `/api/mensagens/${id}`);
      setAberta({ id, titulo: tituloMsg, envios: d.envios });
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function marcarEnviado(mensagemId: number, envioId: number) {
    try {
      await api("POST", `/api/mensagens/${mensagemId}/envios/${envioId}/enviado`);
      if (aberta) await abrir(mensagemId, aberta.titulo);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && mensagens.length === 0 && !erro) {
    return <div><ScreenHeader title="Mensagens" subtitle="Avisos manuais para a turma." /><SkeletonList /></div>;
  }
  if (erro && mensagens.length === 0) {
    return <div><ScreenHeader title="Mensagens" /><ErrorState message={erro} onRetry={carregar} /></div>;
  }

  if (aberta) {
    return (
      <div>
        <ScreenHeader
          title={aberta.titulo}
          subtitle="Envios um a um no WhatsApp."
          action={
            <TouchButton style={{ width: "auto", padding: "0 16px" }} onClick={() => setAberta(null)}>
              Voltar
            </TouchButton>
          }
        />
        {erro && <Banner kind="error">{erro}</Banner>}
        {aberta.envios.length === 0 && (
          <EmptyState title="Nenhum envio nesta mensagem" body="Quando houver alunos na lista, os links aparecem aqui." />
        )}
        {aberta.envios.map((env) => (
          <Card key={env.id} style={{ marginBottom: 12 }}>
            <p class="item-title">{env.aluno_name}</p>
            <p class="item-meta">{env.mensagem}</p>
            {env.status === "enviado" ? (
              <span class="pill" style={{ background: "#E3F1EA", color: "#0D4F2F", marginTop: 8 }}>Enviado</span>
            ) : (
              <RowActions>
                <TouchButton variant="primary" href={env.whatsapp_link} style={{ flex: 1 }}>Enviar no WhatsApp</TouchButton>
                <TouchButton style={{ flex: 1 }} onClick={() => marcarEnviado(aberta.id, env.id)}>Marcar enviado</TouchButton>
              </RowActions>
            )}
          </Card>
        ))}
      </div>
    );
  }

  return (
    <div>
      <ScreenHeader
        title="Mensagens"
        subtitle="Avisos manuais. Nada é enviado sozinho."
        action={!criando && (
          <TouchButton variant="primary" style={{ width: "auto", padding: "0 16px" }} onClick={() => setCriando(true)}>
            Nova
          </TouchButton>
        )}
      />
      {erro && <Banner kind="error">{erro}</Banner>}
      {ok && <Banner kind="ok">{ok}</Banner>}

      {criando && (
        <Card style={{ marginBottom: 16 }}>
          <p class="item-title" style={{ marginBottom: 8 }}>Nova mensagem</p>
          <p class="item-meta" style={{ marginBottom: 12 }}>
            Use {"{nome}"} para o primeiro nome do aluno. Você toca em Enviar no WhatsApp e o app abre com o texto pronto.
          </p>
          <label class="label" htmlFor="msg-titulo">Título</label>
          <input id="msg-titulo" class="field" placeholder="Ex.: Aula extra de sábado" value={titulo} onInput={(e) => setTitulo((e.target as HTMLInputElement).value)} />
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="msg-texto">Mensagem</label>
            <textarea
              id="msg-texto"
              class="field field-textarea"
              placeholder="Oi, {nome}! ..."
              value={texto}
              onInput={(e) => setTexto((e.target as HTMLTextAreaElement).value)}
            />
          </div>
          <RowActions>
            <TouchButton variant="primary" style={{ flex: 1 }} disabled={salvando || !titulo || !texto} onClick={criar}>
              {salvando ? "Criando..." : "Criar"}
            </TouchButton>
            <TouchButton style={{ flex: 1 }} onClick={() => setCriando(false)}>Cancelar</TouchButton>
          </RowActions>
        </Card>
      )}

      {mensagens.length === 0 && !criando && (
        <EmptyState
          title="Nenhuma mensagem ainda"
          body="Crie um aviso para a turma e envie aluno a aluno no WhatsApp."
          actionLabel="Criar mensagem"
          onAction={() => setCriando(true)}
        />
      )}

      {mensagens.map((m) => (
        <Card key={m.id} style={{ marginBottom: 12 }}>
          <p class="item-title">{m.titulo}</p>
          <p class="item-meta">{m.enviados ?? 0} de {m.envios ?? 0} enviados</p>
          <RowActions>
            <TouchButton style={{ flex: 1 }} onClick={() => abrir(m.id, m.titulo)}>Ver envios</TouchButton>
          </RowActions>
        </Card>
      ))}
    </div>
  );
}
