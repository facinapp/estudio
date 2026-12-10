/** Tela Alunos — lista, criar, detalhe com pacotes e assinatura. */
import { useEffect, useState } from "preact/hooks";
import { api, type Aluno } from "../api";
import { formatBRL } from "../lib/format";
import { formatDateInput } from "./date-input";
import { Banner, Card, EmptyState, ErrorState, RowActions, ScreenHeader, SkeletonList, TouchButton } from "./ui";

const VAZIO = { name: "", phone: "", email: "" };

export function AlunosView() {
  const [lista, setLista] = useState<Aluno[]>([]);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [criando, setCriando] = useState(false);
  const [editando, setEditando] = useState<number | null>(null);
  const [form, setForm] = useState(VAZIO);
  const [busca, setBusca] = useState("");
  const [selecionado, setSelecionado] = useState<Aluno | null>(null);
  const [pacotesAluno, setPacotesAluno] = useState<Array<{ pacote_nome: string; creditos_restantes: number; valido_ate: string }>>([]);
  const [assinatura, setAssinatura] = useState<null | { aulas_mes: number; preco_mensal: number; inicio: string }>(null);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const d = await api<{ alunos: Aluno[] }>("GET", "/api/owner/alunos");
      setLista(d.alunos);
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
      await api("POST", "/api/owner/alunos", form);
      setForm(VAZIO);
      setCriando(false);
      setOk("Aluno cadastrado.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  async function salvar(id: number) {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      await api("PUT", `/api/owner/alunos/${id}`, form);
      setEditando(null);
      setOk("Aluno atualizado.");
      await carregar();
      if (selecionado?.id === id) {
        setSelecionado({ ...selecionado, ...form });
      }
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  async function abrirAluno(a: Aluno) {
    setSelecionado(a);
    setErro("");
    try {
      const p = await api<{ pacotes: typeof pacotesAluno }>("GET", `/api/owner/alunos/${a.id}/pacotes`);
      setPacotesAluno(p.pacotes);
      const s = await api<{ assinatura: typeof assinatura }>("GET", `/api/owner/alunos/${a.id}/assinatura`);
      setAssinatura(s.assinatura);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  const filtrados = busca.trim()
    ? lista.filter((a) => {
        const q = busca.toLowerCase();
        return a.name.toLowerCase().includes(q) || (a.phone || "").includes(q) || (a.email || "").toLowerCase().includes(q);
      })
    : lista;

  if (carregando && lista.length === 0 && !erro) {
    return <div><ScreenHeader title="Alunos" subtitle="Quem treina no estúdio." /><SkeletonList /></div>;
  }
  if (erro && lista.length === 0) {
    return <div><ScreenHeader title="Alunos" /><ErrorState message={erro} onRetry={carregar} /></div>;
  }

  if (selecionado && !criando && editando === null) {
    return (
      <div>
        <ScreenHeader
          title={selecionado.name}
          subtitle={selecionado.phone || "Sem telefone"}
          action={
            <TouchButton style={{ width: "auto", padding: "0 16px" }} onClick={() => setSelecionado(null)}>
              Voltar
            </TouchButton>
          }
        />
        {erro && <Banner kind="error">{erro}</Banner>}
        {ok && <Banner kind="ok">{ok}</Banner>}
        <Card style={{ marginBottom: 16 }}>
          <p class="item-meta">{selecionado.email || "Sem e-mail"}</p>
          {selecionado.assinante === 1 && (
            <span class="pill" style={{ background: "#E3F1EA", color: "#0D4F2F", marginTop: 8 }}>Assinante</span>
          )}
          <RowActions>
            <TouchButton
              style={{ flex: 1 }}
              onClick={() => {
                setEditando(selecionado.id);
                setForm({ name: selecionado.name, phone: selecionado.phone || "", email: selecionado.email || "" });
              }}
            >
              Editar cadastro
            </TouchButton>
          </RowActions>
        </Card>

        <h2 class="section-title">Pacotes</h2>
        {pacotesAluno.length === 0 && (
          <EmptyState title="Nenhum pacote comprado" body="Quando o aluno comprar créditos, eles aparecem aqui." />
        )}
        {pacotesAluno.map((p, i) => (
          <Card key={i} style={{ marginBottom: 8 }}>
            <p class="item-title">{p.pacote_nome}</p>
            <p class="item-meta">
              {p.creditos_restantes} créditos · válido até {formatDateInput(p.valido_ate)}
            </p>
          </Card>
        ))}

        <h2 class="section-title">Assinatura</h2>
        {assinatura ? (
          <Card>
            <p class="item-title">
              {assinatura.aulas_mes === 0 ? "Ilimitada" : `${assinatura.aulas_mes} aulas/mês`}
            </p>
            <p class="item-meta">
              {formatBRL(assinatura.preco_mensal)}/mês · desde {formatDateInput(assinatura.inicio)}
            </p>
          </Card>
        ) : (
          <EmptyState title="Sem assinatura ativa" body="Assinaturas mensais do estúdio aparecem neste bloco." />
        )}
      </div>
    );
  }

  return (
    <div>
      <ScreenHeader
        title="Alunos"
        subtitle="Cadastro, pacotes e assinatura."
        action={!criando && (
          <TouchButton variant="primary" style={{ width: "auto", padding: "0 16px" }} onClick={() => { setCriando(true); setForm(VAZIO); }}>
            Novo
          </TouchButton>
        )}
      />
      {erro && <Banner kind="error">{erro}</Banner>}
      {ok && <Banner kind="ok">{ok}</Banner>}

      {lista.length > 0 && !criando && (
        <div style={{ marginBottom: 16 }}>
          <input
            class="field"
            placeholder="Buscar por nome, telefone ou e-mail"
            value={busca}
            onInput={(e) => setBusca((e.target as HTMLInputElement).value)}
          />
        </div>
      )}

      {(criando || editando !== null) && (
        <Card style={{ marginBottom: 16 }}>
          <p class="item-title" style={{ marginBottom: 12 }}>{criando ? "Novo aluno" : "Editar aluno"}</p>
          <label class="label">Nome</label>
          <input class="field" value={form.name} onInput={(e) => setForm({ ...form, name: (e.target as HTMLInputElement).value })} />
          <div style={{ marginTop: 12 }}>
            <label class="label">Telefone</label>
            <input class="field" value={form.phone} onInput={(e) => setForm({ ...form, phone: (e.target as HTMLInputElement).value })} />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label">E-mail</label>
            <input class="field" type="email" value={form.email} onInput={(e) => setForm({ ...form, email: (e.target as HTMLInputElement).value })} />
          </div>
          <RowActions>
            <TouchButton
              variant="primary"
              style={{ flex: 1 }}
              disabled={!form.name || !form.phone || salvando}
              onClick={() => (criando ? criar() : salvar(editando!))}
            >
              {salvando ? "Salvando..." : criando ? "Cadastrar" : "Salvar"}
            </TouchButton>
            <TouchButton
              style={{ flex: 1 }}
              onClick={() => {
                setCriando(false);
                setEditando(null);
              }}
            >
              Cancelar
            </TouchButton>
          </RowActions>
        </Card>
      )}

      {lista.length === 0 && !criando && (
        <EmptyState
          title="Nenhum aluno cadastrado"
          body="Cadastre quem vem às aulas para marcar presença e cobrar."
          actionLabel="Cadastrar aluno"
          onAction={() => setCriando(true)}
        />
      )}

      {filtrados.map((a) => (
        <Card key={a.id} asButton onClick={() => abrirAluno(a)} style={{ marginBottom: 12 }}>
          <div class="row-between">
            <p class="item-title">{a.name}</p>
            {a.assinante === 1 && (
              <span class="pill" style={{ background: "#E3F1EA", color: "#0D4F2F" }}>Assinante</span>
            )}
          </div>
          <p class="item-meta">{a.phone || "Sem telefone"}</p>
        </Card>
      ))}

      {lista.length > 0 && filtrados.length === 0 && (
        <EmptyState title="Nenhum resultado" body="Tente outro nome, telefone ou e-mail." />
      )}
    </div>
  );
}
