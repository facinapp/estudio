/** Painel do dono — hoje, aulas, alunos e caixa (navegação inferior, 4 abas). */
import { useEffect, useState } from "preact/hooks";
import { api, getToken, setToken, type Agendamento, type Aula, type Professor, type Aluno, type Produto, type Pacote, type FilaItem } from "./api";
import { LoginView } from "./components/login-view";
import { SettingsView } from "./components/settings-view";
import { MessagesView } from "./components/messages-view";
import { DateInput, parseDateInput, formatDateInput } from "./components/date-input";

function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function hojeISO(): string {
  return new Date().toISOString().slice(0, 10);
}

function statusPill(status: string): { bg: string; color: string; label: string } {
  switch (status) {
    case "agendado": return { bg: "#FBF0D9", color: "#78440A", label: "Agendado" };
    case "confirmado": return { bg: "#E3F1EA", color: "#0D4F2F", label: "Confirmado" };
    case "concluido": return { bg: "#E3F1EA", color: "#0D4F2F", label: "Concluído" };
    case "cancelado": return { bg: "#FBE6E4", color: "#8B1D1D", label: "Cancelado" };
    case "lista_espera": return { bg: "#E7E2D7", color: "#4A4640", label: "Lista de espera" };
    default: return { bg: "#E7E2D7", color: "#4A4640", label: status };
  }
}

type Aba = "hoje" | "aulas" | "alunos" | "caixa" | "mensagens" | "config";

export function App() {
  const [logado, setLogado] = useState(false);
  const [checando, setChecando] = useState(true);
  const [aba, setAba] = useState<Aba>("hoje");

  useEffect(() => {
    const token = getToken();
    if (!token) {
      api<{ hasPin: boolean }>("GET", "/api/owner/status")
        .then((s) => {
          if (!s.hasPin && !s.accessConfigured) setLogado(true);
          setChecando(false);
        })
        .catch(() => setChecando(false));
    } else {
      setLogado(true);
      setChecando(false);
    }
  }, []);

  if (checando) return <p style={{ padding: 20, color: "#57534C" }}>Carregando...</p>;
  if (!logado) return <LoginView onLogin={() => setLogado(true)} />;

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px 20px 96px" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 0" }}>
        <p style={{ margin: 0, fontWeight: 700, fontSize: 24, color: "#12663D" }}>facin</p>
        <div style={{ display: "flex", gap: 8 }}>
          <button class="btn-secondary" style={{ width: "auto", height: 40, padding: "0 12px" }} onClick={() => setAba("mensagens")}>
            Mensagens
          </button>
          <button class="btn-secondary" style={{ width: "auto", height: 40, padding: "0 12px" }} onClick={() => setAba("config")}>
            Ajustes
          </button>
          <button
            class="btn-secondary"
            style={{ width: "auto", height: 40, padding: "0 12px" }}
            onClick={() => { setToken(null); setLogado(false); }}
          >
            Sair
          </button>
        </div>
      </header>

      {aba === "hoje" && <Hoje />}
      {aba === "aulas" && <AulasTab />}
      {aba === "alunos" && <AlunosTab />}
      {aba === "caixa" && <CaixaTab />}
      {aba === "mensagens" && <MessagesView />}
      {aba === "config" && <SettingsView />}

      <nav
        style={{
          position: "fixed", left: 0, right: 0, bottom: 0, background: "#FAF8F4",
          borderTop: "1px solid #D4CEC2", display: "flex", zIndex: 10,
        }}
      >
        {(["hoje", "aulas", "alunos", "caixa"] as Aba[]).map((t) => (
          <button
            key={t}
            style={{
              flex: 1, height: 64, border: "none", cursor: "pointer",
              background: "none", color: aba === t ? "#12663D" : "#57534C",
              fontWeight: aba === t ? 700 : 500, fontSize: 14,
            }}
            onClick={() => setAba(t)}
          >
            {t === "hoje" && "Hoje"}
            {t === "aulas" && "Aulas"}
            {t === "alunos" && "Alunos"}
            {t === "caixa" && "Caixa"}
          </button>
        ))}
      </nav>
    </div>
  );
}

function Hoje() {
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
  const [forma, setForma] = useState<Record<number, string>>({});

  async function carregar(d: string) {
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

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Dia organizado</h1>
      <div style={{ marginBottom: 16 }}>
        <DateInput
          value={formatDateInput(data)}
          onChange={(v) => {
            const iso = parseDateInput(v);
            if (iso) { setData(iso); }
          }}
        />
      </div>
      {erro && <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>}
      {resumo && (
        <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          <div class="card" style={{ flex: 1, textAlign: "center" }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{resumo.total}</p>
            <p style={{ margin: 0, color: "#57534C", fontSize: 13 }}>aulas no dia</p>
          </div>
          <div class="card" style={{ flex: 1, textAlign: "center" }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{formatBRL(resumo.receita)}</p>
            <p style={{ margin: 0, color: "#57534C", fontSize: 13 }}>receita do dia</p>
          </div>
        </div>
      )}

      <h2 style={{ fontSize: 18, margin: "20px 0 12px" }}>Próximas aulas</h2>
      {resumo?.proximos.length === 0 && <p style={{ color: "#57534C" }}>Nada agendado neste dia.</p>}
      {resumo?.proximos.map((b) => {
        const pill = statusPill(b.status);
        return (
          <div key={b.id} class="card" style={{ marginBottom: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{b.aluno_name}</p>
              <span class="pill" style={{ background: pill.bg, color: pill.color }}>{pill.label}</span>
            </div>
            <p style={{ margin: "6px 0 0", color: "#4A4640", fontSize: 14 }}>
              {b.aula_name} com {b.professor_name}
            </p>
            <p class="font-mono" style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
              {b.start_time} às {b.end_time} · {formatBRL(b.total)}
              {b.credito_origem !== "avulso" ? ` · ${b.credito_origem}` : ""}
            </p>
            <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 13 }}>Código {b.identifier}</p>
            {b.sinal_status === "pendente" && (
              <p style={{ margin: "8px 0 0", color: "#78440A", background: "#FBF0D9", borderRadius: 8, padding: "8px 10px", fontSize: 14 }}>
                Sinal de {formatBRL(b.sinal_valor)} aguardando confirmação.
                <button
                  style={{ background: "none", border: "none", color: "#78440A", fontWeight: 700, marginLeft: 8, cursor: "pointer" }}
                  onClick={async () => {
                    await api("POST", `/api/owner/agendamentos/${b.id}/sinal-confirmado`);
                    await carregar(data);
                  }}
                >
                  Confirmar recebimento
                </button>
              </p>
            )}
            <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
              {b.status === "agendado" && (
                <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => mudarStatus(b.id, "confirmado")}>
                  Confirmar
                </button>
              )}
              {b.status === "confirmado" && (
                <>
                  <select
                    class="field"
                    style={{ height: 44, flex: 1 }}
                    value={forma[b.id] ?? ""}
                    onChange={(e) => setForma({ ...forma, [b.id]: (e.target as HTMLSelectElement).value })}
                  >
                    <option value="">Pagamento...</option>
                    <option value="pix">Pix</option>
                    <option value="dinheiro">Dinheiro</option>
                    <option value="cartao">Cartão</option>
                  </select>
                  <button class="btn-primary" style={{ height: 44, flex: 1 }} onClick={() => mudarStatus(b.id, "concluido")}>
                    Concluir
                  </button>
                </>
              )}
              {(b.status === "agendado" || b.status === "confirmado") && (
                <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => mudarStatus(b.id, "cancelado")}>
                  Cancelar
                </button>
              )}
            </div>
          </div>
        );
      })}

      <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Confirmar hoje</h2>
      {fila.filter((f) => f.tipo === "confirmacao" && f.status === "pendente").length === 0 && (
        <p style={{ color: "#57534C" }}>Nada para confirmar agora.</p>
      )}
      {fila.filter((f) => f.tipo === "confirmacao" && f.status === "pendente").map((f) => (
        <div key={f.id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{f.aluno_name} — {f.identifier}</p>
          <p style={{ margin: "6px 0", color: "#4A4640", fontSize: 14 }}>{f.mensagem}</p>
          <div style={{ display: "flex", gap: 8 }}>
            <a href={f.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", height: 44, flex: 1 }}>
              Enviar no WhatsApp
            </a>
            <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => marcarEnviado(f.id)}>
              Marcar enviado
            </button>
          </div>
        </div>
      ))}

      <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Lembretes para enviar</h2>
      {fila.filter((f) => f.tipo === "lembrete" && f.status === "pendente").length === 0 && (
        <p style={{ color: "#57534C" }}>Nenhum lembrete pendente.</p>
      )}
      {fila.filter((f) => f.tipo === "lembrete" && f.status === "pendente").map((f) => (
        <div key={f.id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{f.aluno_name} — {f.identifier}</p>
          <p style={{ margin: "6px 0", color: "#4A4640", fontSize: 14 }}>{f.mensagem}</p>
          <div style={{ display: "flex", gap: 8 }}>
            <a href={f.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", height: 44, flex: 1 }}>
              Enviar no WhatsApp
            </a>
            <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => marcarEnviado(f.id)}>
              Marcar enviado
            </button>
          </div>
        </div>
      ))}

      <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Hora de voltar</h2>
      {retorno.length === 0 && <p style={{ color: "#57534C" }}>Ninguém sumido por aqui.</p>}
      {retorno.map((r) => (
        <div key={r.aluno_id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{r.aluno_name}</p>
          <p style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>
            Última visita {formatDateInput(r.ultima_visita)} · {r.dias_sem_visita} dias sem aparecer
          </p>
          <p style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>{r.mensagem}</p>
          <a href={r.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", height: 44 }}>
            Chamar no WhatsApp
          </a>
        </div>
      ))}
    </div>
  );
}

function AulasTab() {
  const [aulas, setAulas] = useState<Aula[]>([]);
  const [professores, setProfessores] = useState<Professor[]>([]);
  const [produtos, setProdutos] = useState<Produto[]>([]);
  const [pacotes, setPacotes] = useState<Pacote[]>([]);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [editandoAula, setEditandoAula] = useState<number | null>(null);
  const [novaAula, setNovaAula] = useState({ name: "", description: "", duration: 60, price: 45, capacidade: 12 });
  const [formAula, setFormAula] = useState({ name: "", description: "", duration: 60, price: 45, capacidade: 12 });
  const [novoProf, setNovoProf] = useState({ name: "", title: "", comissao_percent: 0 });
  const [novoProduto, setNovoProduto] = useState({ name: "", brand: "", category: "", price: 0, cost: 0, stock: 0 });
  const [novoPacote, setNovoPacote] = useState({ nome: "", aulas_inclusas: 4, preco: 140, validade_dias: 30 });
  const [salvando, setSalvando] = useState(false);

  async function carregar() {
    try {
      const a = await api<{ aulas: Aula[] }>("GET", "/api/owner/aulas");
      setAulas(a.aulas);
      const p = await api<{ professores: Professor[] }>("GET", "/api/owner/professores");
      setProfessores(p.professores);
      const pr = await api<{ produtos: Produto[] }>("GET", "/api/owner/produtos");
      setProdutos(pr.produtos);
      const pc = await api<{ pacotes: Pacote[] }>("GET", "/api/owner/pacotes");
      setPacotes(pc.pacotes);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function criarAula() {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      await api("POST", "/api/owner/aulas", { ...novaAula, color: "#12663D", category: "aula", ativo: 1 });
      setNovaAula({ name: "", description: "", duration: 60, price: 45, capacidade: 12 });
      setOk("Aula criada.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message || "Não foi possível criar a aula.");
    } finally {
      setSalvando(false);
    }
  }

  async function salvarAula(id: number) {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      await api("PUT", `/api/owner/aulas/${id}`, formAula);
      setEditandoAula(null);
      setOk("Aula atualizada.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  async function desativarAula(a: Aula) {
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

  async function criarProfessor() {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      await api("POST", "/api/owner/professores", novoProf);
      setNovoProf({ name: "", title: "", comissao_percent: 0 });
      setOk("Professor cadastrado.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  async function criarProduto() {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      await api("POST", "/api/owner/produtos", novoProduto);
      setNovoProduto({ name: "", brand: "", category: "", price: 0, cost: 0, stock: 0 });
      setOk("Produto cadastrado.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  async function criarPacote() {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      await api("POST", "/api/owner/pacotes", { ...novoPacote, ativo: 1 });
      setNovoPacote({ nome: "", aulas_inclusas: 4, preco: 140, validade_dias: 30 });
      setOk("Pacote cadastrado.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  async function alternarPacote(p: Pacote) {
    try {
      await api("PUT", `/api/owner/pacotes/${p.id}`, { ativo: p.ativo ? 0 : 1 });
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Aulas e professores</h1>
      {erro && <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>}
      {ok && <p style={{ color: "#0D4F2F", background: "#E3F1EA", borderRadius: 12, padding: 12 }}>{ok}</p>}

      <h2 style={{ fontSize: 18, margin: "20px 0 12px" }}>Aulas</h2>
      {aulas.length === 0 && <p style={{ color: "#57534C" }}>Nenhuma aula cadastrada.</p>}
      {aulas.map((a) => (
        <div key={a.id} class="card" style={{ marginBottom: 12, opacity: a.ativo === 0 ? 0.65 : 1 }}>
          {editandoAula === a.id ? (
            <div>
              <label class="label">Nome</label>
              <input class="field" value={formAula.name} onInput={(e) => setFormAula({ ...formAula, name: (e.target as HTMLInputElement).value })} />
              <div style={{ marginTop: 12 }}>
                <label class="label">Descrição</label>
                <input class="field" value={formAula.description} onInput={(e) => setFormAula({ ...formAula, description: (e.target as HTMLInputElement).value })} />
              </div>
              <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
                <div style={{ flex: 1 }}>
                  <label class="label">Duração</label>
                  <input class="field" type="number" value={formAula.duration} onInput={(e) => setFormAula({ ...formAula, duration: Number((e.target as HTMLInputElement).value) })} />
                </div>
                <div style={{ flex: 1 }}>
                  <label class="label">Preço</label>
                  <input class="field" type="number" value={formAula.price} onInput={(e) => setFormAula({ ...formAula, price: Number((e.target as HTMLInputElement).value) })} />
                </div>
                <div style={{ flex: 1 }}>
                  <label class="label">Vagas</label>
                  <input class="field" type="number" value={formAula.capacidade} onInput={(e) => setFormAula({ ...formAula, capacidade: Number((e.target as HTMLInputElement).value) })} />
                </div>
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button class="btn-primary" style={{ height: 44 }} disabled={salvando} onClick={() => salvarAula(a.id)}>Salvar</button>
                <button class="btn-secondary" style={{ height: 44 }} onClick={() => setEditandoAula(null)}>Cancelar</button>
              </div>
            </div>
          ) : (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <p style={{ margin: 0, fontWeight: 600 }}>{a.name}{a.ativo === 0 ? " (inativa)" : ""}</p>
                <p class="font-mono" style={{ margin: 0, fontWeight: 700 }}>{formatBRL(a.price)}</p>
              </div>
              <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
                {a.duration} min · {formatBRL(a.price)} · até {a.capacidade} alunos
              </p>
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button
                  class="btn-secondary"
                  style={{ height: 44, flex: 1 }}
                  onClick={() => {
                    setEditandoAula(a.id);
                    setFormAula({ name: a.name, description: a.description, duration: a.duration, price: a.price, capacidade: a.capacidade });
                  }}
                >
                  Editar
                </button>
                <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => desativarAula(a)}>
                  {a.ativo === 0 ? "Reativar" : "Desativar"}
                </button>
              </div>
            </>
          )}
        </div>
      ))}
      <div class="card" style={{ marginTop: 8 }}>
        <p style={{ margin: "0 0 12px", fontWeight: 600 }}>Nova aula</p>
        <label class="label">Nome</label>
        <input class="field" value={novaAula.name} onInput={(e) => setNovaAula({ ...novaAula, name: (e.target as HTMLInputElement).value })} />
        <div style={{ marginTop: 12 }}>
          <label class="label">Descrição</label>
          <input class="field" value={novaAula.description} onInput={(e) => setNovaAula({ ...novaAula, description: (e.target as HTMLInputElement).value })} />
        </div>
        <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
          <div style={{ flex: 1 }}>
            <label class="label">Duração (min)</label>
            <input class="field" type="number" value={novaAula.duration} onInput={(e) => setNovaAula({ ...novaAula, duration: Number((e.target as HTMLInputElement).value) })} />
          </div>
          <div style={{ flex: 1 }}>
            <label class="label">Preço (R$)</label>
            <input class="field" type="number" value={novaAula.price} onInput={(e) => setNovaAula({ ...novaAula, price: Number((e.target as HTMLInputElement).value) })} />
          </div>
          <div style={{ flex: 1 }}>
            <label class="label">Vagas</label>
            <input class="field" type="number" value={novaAula.capacidade} onInput={(e) => setNovaAula({ ...novaAula, capacidade: Number((e.target as HTMLInputElement).value) })} />
          </div>
        </div>
        <button class="btn-primary" style={{ marginTop: 16 }} disabled={!novaAula.name || salvando} onClick={criarAula}>
          {salvando ? "Salvando..." : "Criar aula"}
        </button>
      </div>

      <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Professores</h2>
      {professores.length === 0 && <p style={{ color: "#57534C" }}>Nenhum professor cadastrado.</p>}
      {professores.map((p) => (
        <div key={p.id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{p.name}</p>
          <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
            {p.title}{p.comissao_percent ? ` · comissão ${p.comissao_percent}%` : ""}
          </p>
        </div>
      ))}
      <div class="card" style={{ marginTop: 8 }}>
        <p style={{ margin: "0 0 12px", fontWeight: 600 }}>Novo professor</p>
        <label class="label">Nome</label>
        <input class="field" value={novoProf.name} onInput={(e) => setNovoProf({ ...novoProf, name: (e.target as HTMLInputElement).value })} />
        <div style={{ marginTop: 12 }}>
          <label class="label">Especialidade</label>
          <input class="field" value={novoProf.title} onInput={(e) => setNovoProf({ ...novoProf, title: (e.target as HTMLInputElement).value })} />
        </div>
        <div style={{ marginTop: 12 }}>
          <label class="label">Comissão (%)</label>
          <input class="field" type="number" value={novoProf.comissao_percent} onInput={(e) => setNovoProf({ ...novoProf, comissao_percent: Number((e.target as HTMLInputElement).value) })} />
        </div>
        <button class="btn-primary" style={{ marginTop: 16 }} disabled={!novoProf.name || salvando} onClick={criarProfessor}>
          Cadastrar professor
        </button>
      </div>

      <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Produtos</h2>
      {produtos.length === 0 && <p style={{ color: "#57534C" }}>Nenhum produto cadastrado.</p>}
      {produtos.map((p) => (
        <div key={p.id} class="card" style={{ marginBottom: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
            <p style={{ margin: 0, fontWeight: 600 }}>{p.name}</p>
            <p class="font-mono" style={{ margin: 0, fontWeight: 700 }}>{formatBRL(p.price)}</p>
          </div>
          <p style={{ margin: "4px 0 0", color: p.stock <= 3 ? "#8B1D1D" : "#57534C", fontSize: 14 }}>
            Estoque: {p.stock}{p.stock <= 3 ? " · estoque baixo" : ""}
          </p>
        </div>
      ))}
      <div class="card" style={{ marginTop: 8 }}>
        <p style={{ margin: "0 0 12px", fontWeight: 600 }}>Novo produto</p>
        <label class="label">Nome</label>
        <input class="field" value={novoProduto.name} onInput={(e) => setNovoProduto({ ...novoProduto, name: (e.target as HTMLInputElement).value })} />
        <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
          <div style={{ flex: 1 }}>
            <label class="label">Preço (R$)</label>
            <input class="field" type="number" value={novoProduto.price} onInput={(e) => setNovoProduto({ ...novoProduto, price: Number((e.target as HTMLInputElement).value) })} />
          </div>
          <div style={{ flex: 1 }}>
            <label class="label">Estoque</label>
            <input class="field" type="number" value={novoProduto.stock} onInput={(e) => setNovoProduto({ ...novoProduto, stock: Number((e.target as HTMLInputElement).value) })} />
          </div>
        </div>
        <button class="btn-primary" style={{ marginTop: 16 }} disabled={!novoProduto.name || salvando} onClick={criarProduto}>
          Cadastrar produto
        </button>
      </div>

      <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Pacotes de aulas</h2>
      {pacotes.length === 0 && <p style={{ color: "#57534C" }}>Nenhum pacote cadastrado.</p>}
      {pacotes.map((p) => (
        <div key={p.id} class="card" style={{ marginBottom: 12, opacity: p.ativo ? 1 : 0.65 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
            <p style={{ margin: 0, fontWeight: 600 }}>{p.nome}{p.ativo ? "" : " (inativo)"}</p>
            <p class="font-mono" style={{ margin: 0, fontWeight: 700 }}>{formatBRL(p.preco)}</p>
          </div>
          <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
            {p.aulas_inclusas} aulas · válido por {p.validade_dias} dias
          </p>
          <button class="btn-secondary" style={{ height: 44, marginTop: 12 }} onClick={() => alternarPacote(p)}>
            {p.ativo ? "Desativar" : "Reativar"}
          </button>
        </div>
      ))}
      <div class="card" style={{ marginTop: 8 }}>
        <p style={{ margin: "0 0 12px", fontWeight: 600 }}>Novo pacote</p>
        <label class="label">Nome</label>
        <input class="field" value={novoPacote.nome} onInput={(e) => setNovoPacote({ ...novoPacote, nome: (e.target as HTMLInputElement).value })} />
        <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
          <div style={{ flex: 1 }}>
            <label class="label">Aulas</label>
            <input class="field" type="number" value={novoPacote.aulas_inclusas} onInput={(e) => setNovoPacote({ ...novoPacote, aulas_inclusas: Number((e.target as HTMLInputElement).value) })} />
          </div>
          <div style={{ flex: 1 }}>
            <label class="label">Preço (R$)</label>
            <input class="field" type="number" value={novoPacote.preco} onInput={(e) => setNovoPacote({ ...novoPacote, preco: Number((e.target as HTMLInputElement).value) })} />
          </div>
          <div style={{ flex: 1 }}>
            <label class="label">Validade (dias)</label>
            <input class="field" type="number" value={novoPacote.validade_dias} onInput={(e) => setNovoPacote({ ...novoPacote, validade_dias: Number((e.target as HTMLInputElement).value) })} />
          </div>
        </div>
        <button class="btn-primary" style={{ marginTop: 16 }} disabled={!novoPacote.nome || salvando} onClick={criarPacote}>
          Cadastrar pacote
        </button>
      </div>
    </div>
  );
}

function AlunosTab() {
  const [alunos, setAlunos] = useState<Aluno[]>([]);
  const [selecionado, setSelecionado] = useState<Aluno | null>(null);
  const [pacotesAluno, setPacotesAluno] = useState<Array<{ pacote_nome: string; creditos_restantes: number; valido_ate: string }>>([]);
  const [assinatura, setAssinatura] = useState<null | { aulas_mes: number; preco_mensal: number; inicio: string }>(null);
  const [erro, setErro] = useState("");

  async function carregar() {
    try {
      const d = await api<{ alunos: Aluno[] }>("GET", "/api/owner/alunos");
      setAlunos(d.alunos);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function abrirAluno(a: Aluno) {
    setSelecionado(a);
    try {
      const p = await api<{ pacotes: typeof pacotesAluno }>("GET", `/api/owner/alunos/${a.id}/pacotes`);
      setPacotesAluno(p.pacotes);
      const s = await api<{ assinatura: typeof assinatura }>("GET", `/api/owner/alunos/${a.id}/assinatura`);
      setAssinatura(s.assinatura);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Alunos</h1>
      <p style={{ color: "#57534C", margin: "0 0 16px" }}>Cliente voltando é o que mantém o estúdio cheio.</p>
      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}
      {alunos.map((a) => (
        <button
          key={a.id}
          class="card"
          style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer" }}
          onClick={() => abrirAluno(a)}
        >
          <p style={{ margin: 0, fontWeight: 600 }}>{a.name}</p>
          <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{a.phone}</p>
          {a.assinante === 1 && <span class="pill" style={{ background: "#E3F1EA", color: "#0D4F2F", marginTop: 8 }}>Assinante</span>}
        </button>
      ))}

      {selecionado && (
        <div class="card" style={{ marginTop: 16 }}>
          <p style={{ margin: 0, fontWeight: 700, fontSize: 18 }}>{selecionado.name}</p>
          <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{selecionado.phone}</p>
          <h3 style={{ fontSize: 16, margin: "16px 0 8px" }}>Pacotes</h3>
          {pacotesAluno.length === 0 && <p style={{ color: "#57534C", fontSize: 14 }}>Nenhum pacote comprado.</p>}
          {pacotesAluno.map((p, i) => (
            <p key={i} style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>
              {p.pacote_nome} · {p.creditos_restantes} créditos · válido até {formatDateInput(p.valido_ate)}
            </p>
          ))}
          <h3 style={{ fontSize: 16, margin: "16px 0 8px" }}>Assinatura</h3>
          {assinatura ? (
            <p style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>
              {assinatura.aulas_mes === 0 ? "Ilimitada" : `${assinatura.aulas_mes} aulas/mês`} · {formatBRL(assinatura.preco_mensal)}/mês · desde {formatDateInput(assinatura.inicio)}
            </p>
          ) : (
            <p style={{ color: "#57534C", fontSize: 14 }}>Sem assinatura ativa.</p>
          )}
          <button
            style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, padding: "12px 0 0", cursor: "pointer" }}
            onClick={() => setSelecionado(null)}
          >
            Fechar
          </button>
        </div>
      )}
    </div>
  );
}

function CaixaTab() {
  const [data, setData] = useState(hojeISO());
  const [caixa, setCaixa] = useState<null | {
    total: number; por_forma: Record<string, number>;
    comissao_por_professor: Array<{ professor_id: number; professor_name: string; comissao: number; atendimentos: number }>;
    aulas: number; produtos: number; sinais: number;
  }>(null);
  const [erro, setErro] = useState("");

  async function carregar(d: string) {
    try {
      const c = await api<typeof caixa>("GET", `/api/owner/caixa?data=${d}`);
      setCaixa(c);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  useEffect(() => { carregar(data); }, [data]);

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Caixa fechado</h1>
      <div style={{ marginBottom: 16 }}>
        <DateInput
          value={formatDateInput(data)}
          onChange={(v) => {
            const iso = parseDateInput(v);
            if (iso) setData(iso);
          }}
        />
      </div>
      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}
      {caixa && (
        <div>
          <div class="card" style={{ textAlign: "center", marginBottom: 12 }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 32, fontWeight: 700 }}>{formatBRL(caixa.total)}</p>
            <p style={{ margin: 0, color: "#57534C", fontSize: 14 }}>
              {caixa.aulas} aulas · {caixa.produtos} produtos vendidos
            </p>
          </div>
          <h2 style={{ fontSize: 18, margin: "20px 0 12px" }}>Por forma de pagamento</h2>
          {Object.entries(caixa.por_forma).map(([forma, valor]) => (
            <div key={forma} class="card" style={{ marginBottom: 8, display: "flex", justifyContent: "space-between" }}>
              <span style={{ textTransform: "capitalize" }}>{forma}</span>
              <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(valor)}</span>
            </div>
          ))}
          {caixa.sinais > 0 && (
            <div class="card" style={{ marginBottom: 8, display: "flex", justifyContent: "space-between" }}>
              <span>Sinais confirmados</span>
              <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(caixa.sinais)}</span>
            </div>
          )}
          <h2 style={{ fontSize: 18, margin: "20px 0 12px" }}>Comissão por professor</h2>
          {caixa.comissao_por_professor.length === 0 && <p style={{ color: "#57534C" }}>Nenhuma comissão neste dia.</p>}
          {caixa.comissao_por_professor.map((c) => (
            <div key={c.professor_id} class="card" style={{ marginBottom: 8, display: "flex", justifyContent: "space-between" }}>
              <span>{c.professor_name} · {c.atendimentos} {c.atendimentos === 1 ? "aula" : "aulas"}</span>
              <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(c.comissao)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
