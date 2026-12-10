/** Tela Pacotes — créditos de aulas, criar e ativar/desativar. */
import { useEffect, useState } from "preact/hooks";
import { api, type Pacote } from "../api";
import { formatBRL } from "../lib/format";
import { Banner, Card, EmptyState, ErrorState, RowActions, ScreenHeader, SkeletonList, TouchButton } from "./ui";

const VAZIO = { nome: "", aulas_inclusas: 4, preco: 140, validade_dias: 30 };

export function PacotesView() {
  const [lista, setLista] = useState<Pacote[]>([]);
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
      const d = await api<{ pacotes: Pacote[] }>("GET", "/api/owner/pacotes");
      setLista(d.pacotes);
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
      await api("POST", "/api/owner/pacotes", { ...form, ativo: 1 });
      setForm(VAZIO);
      setCriando(false);
      setOk("Pacote cadastrado.");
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
      await api("PUT", `/api/owner/pacotes/${id}`, form);
      setEditando(null);
      setOk("Pacote atualizado.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  async function alternar(p: Pacote) {
    try {
      await api("PUT", `/api/owner/pacotes/${p.id}`, { ativo: p.ativo ? 0 : 1 });
      setOk(p.ativo ? "Pacote desativado." : "Pacote reativado.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && lista.length === 0 && !erro) {
    return <div><ScreenHeader title="Pacotes" subtitle="Créditos de aulas para vender." /><SkeletonList /></div>;
  }
  if (erro && lista.length === 0) {
    return <div><ScreenHeader title="Pacotes" /><ErrorState message={erro} onRetry={carregar} /></div>;
  }

  return (
    <div>
      <ScreenHeader
        title="Pacotes"
        subtitle="Pacotes de aulas com validade."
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
          <p class="item-title" style={{ marginBottom: 12 }}>Novo pacote</p>
          <FormPacote form={form} setForm={setForm} />
          <RowActions>
            <TouchButton variant="primary" style={{ flex: 1 }} disabled={!form.nome || salvando} onClick={criar}>
              {salvando ? "Salvando..." : "Cadastrar"}
            </TouchButton>
            <TouchButton style={{ flex: 1 }} onClick={() => setCriando(false)}>Cancelar</TouchButton>
          </RowActions>
        </Card>
      )}

      {lista.length === 0 && !criando && (
        <EmptyState
          title="Nenhum pacote cadastrado"
          body="Ofereça pacotes de 4, 8 ou 12 aulas com validade."
          actionLabel="Cadastrar pacote"
          onAction={() => setCriando(true)}
        />
      )}

      {lista.map((p) => (
        <Card key={p.id} muted={!p.ativo} style={{ marginBottom: 12 }}>
          {editando === p.id ? (
            <div>
              <FormPacote form={form} setForm={setForm} />
              <RowActions>
                <TouchButton variant="primary" style={{ flex: 1 }} disabled={salvando} onClick={() => salvar(p.id)}>Salvar</TouchButton>
                <TouchButton style={{ flex: 1 }} onClick={() => setEditando(null)}>Cancelar</TouchButton>
              </RowActions>
            </div>
          ) : (
            <>
              <div class="row-between">
                <p class="item-title">{p.nome}{p.ativo ? "" : " (inativo)"}</p>
                <p class="font-mono item-price">{formatBRL(p.preco)}</p>
              </div>
              <p class="item-meta">{p.aulas_inclusas} aulas · válido por {p.validade_dias} dias</p>
              <RowActions>
                <TouchButton
                  style={{ flex: 1 }}
                  onClick={() => {
                    setEditando(p.id);
                    setForm({ nome: p.nome, aulas_inclusas: p.aulas_inclusas, preco: p.preco, validade_dias: p.validade_dias });
                  }}
                >
                  Editar
                </TouchButton>
                <TouchButton style={{ flex: 1 }} onClick={() => alternar(p)}>
                  {p.ativo ? "Desativar" : "Reativar"}
                </TouchButton>
              </RowActions>
            </>
          )}
        </Card>
      ))}
    </div>
  );
}

function FormPacote(props: { form: typeof VAZIO; setForm: (f: typeof VAZIO) => void }) {
  const { form, setForm } = props;
  return (
    <div>
      <label class="label">Nome</label>
      <input class="field" value={form.nome} onInput={(e) => setForm({ ...form, nome: (e.target as HTMLInputElement).value })} />
      <div class="field-row" style={{ marginTop: 12 }}>
        <div style={{ flex: 1 }}>
          <label class="label">Aulas</label>
          <input class="field" type="number" value={form.aulas_inclusas} onInput={(e) => setForm({ ...form, aulas_inclusas: Number((e.target as HTMLInputElement).value) })} />
        </div>
        <div style={{ flex: 1 }}>
          <label class="label">Preço (R$)</label>
          <input class="field" type="number" value={form.preco} onInput={(e) => setForm({ ...form, preco: Number((e.target as HTMLInputElement).value) })} />
        </div>
        <div style={{ flex: 1 }}>
          <label class="label">Validade (dias)</label>
          <input class="field" type="number" value={form.validade_dias} onInput={(e) => setForm({ ...form, validade_dias: Number((e.target as HTMLInputElement).value) })} />
        </div>
      </div>
    </div>
  );
}
