/** Tela Produtos — estoque, criar e editar. */
import { useEffect, useState } from "preact/hooks";
import { api, type Produto } from "../api";
import { formatBRL } from "../lib/format";
import { Banner, Card, EmptyState, ErrorState, RowActions, ScreenHeader, SkeletonList, TouchButton } from "./ui";

const VAZIO = { name: "", brand: "", category: "", price: 0, cost: 0, stock: 0 };

export function ProdutosView() {
  const [lista, setLista] = useState<Produto[]>([]);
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
      const d = await api<{ produtos: Produto[] }>("GET", "/api/owner/produtos");
      setLista(d.produtos);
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
      await api("POST", "/api/owner/produtos", form);
      setForm(VAZIO);
      setCriando(false);
      setOk("Produto cadastrado.");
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
      await api("PUT", `/api/owner/produtos/${id}`, form);
      setEditando(null);
      setOk("Produto atualizado.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  if (carregando && lista.length === 0 && !erro) {
    return <div><ScreenHeader title="Produtos" subtitle="O que a loja do estúdio vende." /><SkeletonList /></div>;
  }
  if (erro && lista.length === 0) {
    return <div><ScreenHeader title="Produtos" /><ErrorState message={erro} onRetry={carregar} /></div>;
  }

  return (
    <div>
      <ScreenHeader
        title="Produtos"
        subtitle="Estoque e preços da loja."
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
          <p class="item-title" style={{ marginBottom: 12 }}>Novo produto</p>
          <FormProduto form={form} setForm={setForm} />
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
          title="Nenhum produto cadastrado"
          body="Tapetes, garrafas e acessórios ficam aqui com estoque."
          actionLabel="Cadastrar produto"
          onAction={() => setCriando(true)}
        />
      )}

      {lista.map((p) => (
        <Card key={p.id} style={{ marginBottom: 12 }}>
          {editando === p.id ? (
            <div>
              <FormProduto form={form} setForm={setForm} />
              <RowActions>
                <TouchButton variant="primary" style={{ flex: 1 }} disabled={salvando} onClick={() => salvar(p.id)}>Salvar</TouchButton>
                <TouchButton style={{ flex: 1 }} onClick={() => setEditando(null)}>Cancelar</TouchButton>
              </RowActions>
            </div>
          ) : (
            <>
              <div class="row-between">
                <p class="item-title">{p.name}</p>
                <p class="font-mono item-price">{formatBRL(p.price)}</p>
              </div>
              <p class="item-meta" style={{ color: p.stock <= 3 ? "#8B1D1D" : undefined }}>
                Estoque: {p.stock}{p.stock <= 3 ? " · estoque baixo" : ""}
                {p.brand ? ` · ${p.brand}` : ""}
              </p>
              <RowActions>
                <TouchButton
                  style={{ flex: 1 }}
                  onClick={() => {
                    setEditando(p.id);
                    setForm({ name: p.name, brand: p.brand, category: p.category, price: p.price, cost: p.cost, stock: p.stock });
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

function FormProduto(props: { form: typeof VAZIO; setForm: (f: typeof VAZIO) => void }) {
  const { form, setForm } = props;
  return (
    <div>
      <label class="label">Nome</label>
      <input class="field" value={form.name} onInput={(e) => setForm({ ...form, name: (e.target as HTMLInputElement).value })} />
      <div class="field-row" style={{ marginTop: 12 }}>
        <div style={{ flex: 1 }}>
          <label class="label">Preço (R$)</label>
          <input class="field" type="number" value={form.price} onInput={(e) => setForm({ ...form, price: Number((e.target as HTMLInputElement).value) })} />
        </div>
        <div style={{ flex: 1 }}>
          <label class="label">Estoque</label>
          <input class="field" type="number" value={form.stock} onInput={(e) => setForm({ ...form, stock: Number((e.target as HTMLInputElement).value) })} />
        </div>
      </div>
    </div>
  );
}
