/** Tela Professores — lista, criar e editar. */
import { useEffect, useState } from "preact/hooks";
import { api, type Professor } from "../api";
import { Banner, Card, EmptyState, ErrorState, RowActions, ScreenHeader, SkeletonList, TouchButton } from "./ui";

const VAZIO = { name: "", title: "", comissao_percent: 0 };

export function ProfessoresView() {
  const [lista, setLista] = useState<Professor[]>([]);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [criando, setCriando] = useState(false);
  const [editando, setEditando] = useState<number | null>(null);
  const [form, setForm] = useState(VAZIO);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const d = await api<{ professores: Professor[] }>("GET", "/api/owner/professores");
      setLista(d.professores);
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
      await api("POST", "/api/owner/professores", form);
      setForm(VAZIO);
      setCriando(false);
      setOk("Professor cadastrado.");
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
      await api("PUT", `/api/owner/professores/${id}`, form);
      setEditando(null);
      setOk("Professor atualizado.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  if (carregando && lista.length === 0 && !erro) {
    return <div><ScreenHeader title="Professores" subtitle="Quem dá aula no estúdio." /><SkeletonList /></div>;
  }
  if (erro && lista.length === 0) {
    return <div><ScreenHeader title="Professores" /><ErrorState message={erro} onRetry={carregar} /></div>;
  }

  return (
    <div>
      <ScreenHeader
        title="Professores"
        subtitle="Equipe, especialidade e comissão."
        action={!criando && (
          <TouchButton variant="primary" style={{ width: "auto", padding: "0 16px" }} onClick={() => { setCriando(true); setForm(VAZIO); }}>
            Novo
          </TouchButton>
        )}
      />
      {erro && <Banner kind="error">{erro}</Banner>}
      {ok && <Banner kind="ok">{ok}</Banner>}

      {criando && (
        <Card style={{ marginBottom: 16 }}>
          <p class="item-title" style={{ marginBottom: 12 }}>Novo professor</p>
          <FormProf form={form} setForm={setForm} />
          <RowActions>
            <TouchButton variant="primary" style={{ flex: 1 }} disabled={!form.name || salvando} onClick={criar}>
              {salvando ? "Salvando..." : "Cadastrar"}
            </TouchButton>
            <TouchButton style={{ flex: 1 }} onClick={() => setCriando(false)}>Cancelar</TouchButton>
          </RowActions>
        </Card>
      )}

      {lista.length === 0 && !criando && (
        <EmptyState
          title="Nenhum professor cadastrado"
          body="Cadastre a equipe para liberar horários no agendamento."
          actionLabel="Cadastrar professor"
          onAction={() => setCriando(true)}
        />
      )}

      {lista.map((p) => (
        <Card key={p.id} style={{ marginBottom: 12 }}>
          {editando === p.id ? (
            <div>
              <FormProf form={form} setForm={setForm} />
              <RowActions>
                <TouchButton variant="primary" style={{ flex: 1 }} disabled={salvando} onClick={() => salvar(p.id)}>Salvar</TouchButton>
                <TouchButton style={{ flex: 1 }} onClick={() => setEditando(null)}>Cancelar</TouchButton>
              </RowActions>
            </div>
          ) : (
            <>
              <p class="item-title">{p.name}</p>
              <p class="item-meta">
                {p.title || "Sem especialidade"}
                {p.comissao_percent ? ` · comissão ${p.comissao_percent}%` : ""}
              </p>
              <RowActions>
                <TouchButton
                  style={{ flex: 1 }}
                  onClick={() => {
                    setEditando(p.id);
                    setForm({ name: p.name, title: p.title || "", comissao_percent: p.comissao_percent ?? 0 });
                  }}
                >
                  Editar
                </TouchButton>
              </RowActions>
            </>
          )}
        </Card>
      ))}
    </div>
  );
}

function FormProf(props: { form: typeof VAZIO; setForm: (f: typeof VAZIO) => void }) {
  const { form, setForm } = props;
  return (
    <div>
      <label class="label">Nome</label>
      <input class="field" value={form.name} onInput={(e) => setForm({ ...form, name: (e.target as HTMLInputElement).value })} />
      <div style={{ marginTop: 12 }}>
        <label class="label">Especialidade</label>
        <input class="field" placeholder="Yoga, Pilates, Funcional..." value={form.title} onInput={(e) => setForm({ ...form, title: (e.target as HTMLInputElement).value })} />
      </div>
      <div style={{ marginTop: 12 }}>
        <label class="label">Comissão (%)</label>
        <input class="field" type="number" value={form.comissao_percent} onInput={(e) => setForm({ ...form, comissao_percent: Number((e.target as HTMLInputElement).value) })} />
      </div>
    </div>
  );
}
