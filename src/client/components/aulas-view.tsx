/** Tela Aulas — lista, criar, editar e desativar. */
import { useEffect, useState } from "preact/hooks";
import { api, type Aula } from "../api";
import { formatBRL } from "../lib/format";
import { Banner, Card, EmptyState, ErrorState, RowActions, ScreenHeader, SkeletonList, TouchButton } from "./ui";

const VAZIA = { name: "", description: "", duration: 60, price: 45, capacidade: 12 };

export function AulasView() {
  const [aulas, setAulas] = useState<Aula[]>([]);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [criando, setCriando] = useState(false);
  const [editando, setEditando] = useState<number | null>(null);
  const [form, setForm] = useState(VAZIA);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const a = await api<{ aulas: Aula[] }>("GET", "/api/owner/aulas");
      setAulas(a.aulas);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function salvarNovo() {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      await api("POST", "/api/owner/aulas", { ...form, color: "#12663D", category: "aula", ativo: 1 });
      setForm(VAZIA);
      setCriando(false);
      setOk("Aula criada.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message || "Não foi possível criar a aula.");
    } finally {
      setSalvando(false);
    }
  }

  async function salvarEdicao(id: number) {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      await api("PUT", `/api/owner/aulas/${id}`, form);
      setEditando(null);
      setOk("Aula atualizada.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  async function desativar(a: Aula) {
    setErro("");
    setOk("");
    try {
      await api("PUT", `/api/owner/aulas/${a.id}`, { ativo: a.ativo === 0 ? 1 : 0 });
      setOk(a.ativo === 0 ? "Aula reativada." : "Aula desativada.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && aulas.length === 0 && !erro) {
    return (
      <div>
        <ScreenHeader title="Aulas" subtitle="Tipos de aula do estúdio." />
        <SkeletonList />
      </div>
    );
  }

  if (erro && aulas.length === 0) {
    return (
      <div>
        <ScreenHeader title="Aulas" />
        <ErrorState message={erro} onRetry={carregar} />
      </div>
    );
  }

  return (
    <div>
      <ScreenHeader
        title="Aulas"
        subtitle="Crie, edite e desative as aulas do catálogo."
        action={
          !criando && (
            <TouchButton variant="primary" style={{ width: "auto", padding: "0 16px" }} onClick={() => { setCriando(true); setForm(VAZIA); }}>
              Nova
            </TouchButton>
          )
        }
      />
      {erro && <Banner kind="error">{erro}</Banner>}
      {ok && <Banner kind="ok">{ok}</Banner>}

      {criando && (
        <Card style={{ marginBottom: 16 }}>
          <p class="item-title" style={{ marginBottom: 12 }}>Nova aula</p>
          <FormAula form={form} setForm={setForm} />
          <RowActions>
            <TouchButton variant="primary" style={{ flex: 1 }} disabled={!form.name || salvando} onClick={salvarNovo}>
              {salvando ? "Salvando..." : "Criar aula"}
            </TouchButton>
            <TouchButton style={{ flex: 1 }} onClick={() => setCriando(false)}>Cancelar</TouchButton>
          </RowActions>
        </Card>
      )}

      {aulas.length === 0 && !criando && (
        <EmptyState
          title="Nenhuma aula cadastrada"
          body="Cadastre Yoga, Pilates ou Funcional para aparecerem no agendamento público."
          actionLabel="Criar primeira aula"
          onAction={() => { setCriando(true); setForm(VAZIA); }}
        />
      )}

      {aulas.map((a) => (
        <Card key={a.id} muted={a.ativo === 0} style={{ marginBottom: 12 }}>
          {editando === a.id ? (
            <div>
              <FormAula form={form} setForm={setForm} />
              <RowActions>
                <TouchButton variant="primary" style={{ flex: 1 }} disabled={salvando} onClick={() => salvarEdicao(a.id)}>Salvar</TouchButton>
                <TouchButton style={{ flex: 1 }} onClick={() => setEditando(null)}>Cancelar</TouchButton>
              </RowActions>
            </div>
          ) : (
            <>
              <div class="row-between">
                <p class="item-title">{a.name}{a.ativo === 0 ? " (inativa)" : ""}</p>
                <p class="font-mono item-price">{formatBRL(a.price)}</p>
              </div>
              {a.description && <p class="item-meta">{a.description}</p>}
              <p class="item-meta">{a.duration} min · {formatBRL(a.price)} · até {a.capacidade} alunos</p>
              <RowActions>
                <TouchButton
                  style={{ flex: 1 }}
                  onClick={() => {
                    setEditando(a.id);
                    setForm({ name: a.name, description: a.description, duration: a.duration, price: a.price, capacidade: a.capacidade });
                  }}
                >
                  Editar
                </TouchButton>
                <TouchButton style={{ flex: 1 }} onClick={() => desativar(a)}>
                  {a.ativo === 0 ? "Reativar" : "Desativar"}
                </TouchButton>
              </RowActions>
            </>
          )}
        </Card>
      ))}
    </div>
  );
}

function FormAula(props: {
  form: typeof VAZIA;
  setForm: (f: typeof VAZIA) => void;
}) {
  const { form, setForm } = props;
  return (
    <div>
      <label class="label">Nome</label>
      <input class="field" value={form.name} onInput={(e) => setForm({ ...form, name: (e.target as HTMLInputElement).value })} />
      <div style={{ marginTop: 12 }}>
        <label class="label">Descrição</label>
        <input class="field" value={form.description} onInput={(e) => setForm({ ...form, description: (e.target as HTMLInputElement).value })} />
      </div>
      <div class="field-row" style={{ marginTop: 12 }}>
        <div style={{ flex: 1 }}>
          <label class="label">Duração (min)</label>
          <input class="field" type="number" value={form.duration} onInput={(e) => setForm({ ...form, duration: Number((e.target as HTMLInputElement).value) })} />
        </div>
        <div style={{ flex: 1 }}>
          <label class="label">Preço (R$)</label>
          <input class="field" type="number" value={form.price} onInput={(e) => setForm({ ...form, price: Number((e.target as HTMLInputElement).value) })} />
        </div>
        <div style={{ flex: 1 }}>
          <label class="label">Vagas</label>
          <input class="field" type="number" value={form.capacidade} onInput={(e) => setForm({ ...form, capacidade: Number((e.target as HTMLInputElement).value) })} />
        </div>
      </div>
    </div>
  );
}
