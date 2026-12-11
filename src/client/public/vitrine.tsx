/** Página pública de um estúdio: /p/<slug>. Um link por empresa. */
import { useEffect, useState } from "preact/hooks";
import { api, type Aula, type Professor } from "../api";
import { LinhaMarca } from "./marca";

function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function Vitrine() {
  const slug = window.location.pathname.split("/p/")[1]?.split("/")[0] ?? "";
  const qs = `?tenant=${encodeURIComponent(slug)}`;
  const [nome, setNome] = useState("");
  const [marca, setMarca] = useState<boolean | null>(null);
  const [aulas, setAulas] = useState<Aula[]>([]);
  const [professores, setProfessores] = useState<Professor[]>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const loja = await api<{ nome: string; marca_facin?: boolean }>("GET", `/api/public/loja${qs}`, undefined, { timeoutMs: 8_000 });
      setNome(loja.nome || slug);
      setMarca(loja.marca_facin !== false);
      const a = await api<{ aulas: Aula[] }>("GET", `/api/public/aulas${qs}`, undefined, { timeoutMs: 8_000 });
      setAulas(a.aulas);
      const p = await api<{ professores: Professor[] }>("GET", `/api/public/professores${qs}`, undefined, { timeoutMs: 8_000 });
      setProfessores(p.professores);
    } catch (e) {
      setErro((e as Error).message);
      setNome(slug);
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, [slug]);

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px" }}>
      <header style={{ padding: "24px 0 8px" }}>
        {marca === true && (
          <p style={{ margin: "0 0 12px", fontWeight: 700, fontSize: 28, color: "#12663D", letterSpacing: "-0.02em" }}>facin</p>
        )}
        <h1 style={{ margin: "0 0 8px", fontSize: 32, lineHeight: 1.15, letterSpacing: "-0.02em" }}>
          {nome || (carregando ? "Carregando..." : "Estúdio")}
        </h1>
        <p style={{ margin: 0, color: "#4A4640", fontSize: 17 }}>
          Escolha a aula, o professor e o horário. Sem aplicativo, sem cadastro.
        </p>
      </header>

      <a href={`/agendar?tenant=${encodeURIComponent(slug)}`} class="btn-primary" style={{ textDecoration: "none", margin: "20px 0" }}>
        Agendar uma aula
      </a>

      {erro && (
        <div>
          <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>
          <button class="btn-secondary" style={{ marginTop: 12 }} onClick={carregar}>Tentar de novo</button>
        </div>
      )}

      <h2 style={{ fontSize: 20, margin: "28px 0 12px" }}>Aulas</h2>
      {!carregando && aulas.length === 0 && !erro && <p style={{ color: "#57534C" }}>Nenhuma aula cadastrada ainda.</p>}
      {aulas.map((aula) => (
        <div key={aula.id} class="card" style={{ marginBottom: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
            <div>
              <p style={{ margin: 0, fontWeight: 600, fontSize: 17 }}>{aula.name}</p>
              <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{aula.description}</p>
              <p style={{ margin: "8px 0 0", color: "#57534C", fontSize: 14 }}>
                {aula.duration} min · até {aula.capacidade} alunos
              </p>
            </div>
            <p class="font-mono" style={{ margin: 0, fontWeight: 700, whiteSpace: "nowrap" }}>
              {formatBRL(aula.price)}
            </p>
          </div>
        </div>
      ))}

      <h2 style={{ fontSize: 20, margin: "28px 0 12px" }}>Professores</h2>
      {!carregando && professores.length === 0 && !erro && <p style={{ color: "#57534C" }}>Nenhum professor cadastrado ainda.</p>}
      {professores.map((prof) => (
        <div key={prof.id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{prof.name}</p>
          <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{prof.title}</p>
        </div>
      ))}

      <footer style={{ marginTop: 32, paddingTop: 16, borderTop: "1px solid #D4CEC2", color: "#57534C", fontSize: 14 }}>
        <LinhaMarca visivel={marca} />
        <p style={{ margin: "8px 0 0" }}>
          <a href="/privacidade" style={{ color: "#12663D" }}>Política de Privacidade</a>
        </p>
      </footer>
    </div>
  );
}
