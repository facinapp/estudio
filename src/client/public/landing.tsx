/** Landing pública do estúdio: imagem real, dados do negócio, aulas. */
import { useEffect, useState } from "preact/hooks";
import { api, type Aula, type Professor } from "../api";
import { formatBRL } from "../lib/format";
import { LinhaMarca } from "./marca";

type HorarioDia = { aberto: boolean; inicio: string; fim: string };

const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

const HERO_IMG =
  "https://images.unsplash.com/photo-1545205597-3d9d02c29597?auto=format&fit=crop&w=1600&q=80";

export function Landing() {
  const params = new URLSearchParams(window.location.search);
  const tenantParam = params.get("tenant") ?? "";
  const qs = tenantParam ? `?tenant=${encodeURIComponent(tenantParam)}` : "";
  const agendarHref = tenantParam ? `/agendar?tenant=${encodeURIComponent(tenantParam)}` : "/agendar";

  const [nome, setNome] = useState("");
  const [endereco, setEndereco] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [marca, setMarca] = useState<boolean | null>(null);
  const [horarios, setHorarios] = useState<Record<string, HorarioDia>>({});
  const [aulas, setAulas] = useState<Aula[]>([]);
  const [professores, setProfessores] = useState<Professor[]>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const loja = await api<{
        nome: string;
        endereco?: string;
        whatsapp?: string;
        horarios?: Record<string, HorarioDia>;
        marca_facin?: boolean;
      }>("GET", `/api/public/loja${qs}`, undefined, { timeoutMs: 8_000 });
      setNome(loja.nome || "");
      setEndereco(loja.endereco || "");
      setWhatsapp(loja.whatsapp || "");
      setHorarios(loja.horarios || {});
      setMarca(loja.marca_facin !== false);
      const a = await api<{ aulas: Aula[] }>("GET", `/api/public/aulas${qs}`, undefined, { timeoutMs: 8_000 });
      setAulas(a.aulas);
      const p = await api<{ professores: Professor[] }>("GET", `/api/public/professores${qs}`, undefined, { timeoutMs: 8_000 });
      setProfessores(p.professores);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  const abertos = DIAS.map((label, i) => {
    const h = horarios[String(i)];
    if (!h?.aberto) return null;
    return `${label} ${h.inicio}–${h.fim}`;
  }).filter(Boolean) as string[];

  return (
    <div class="landing">
      <section class="landing-hero" style={{ backgroundImage: `linear-gradient(180deg, rgba(18,24,20,0.35) 0%, rgba(18,24,20,0.72) 100%), url(${HERO_IMG})` }}>
        <div class="landing-hero-inner">
          {marca === true && <p class="landing-brand">facin</p>}
          <h1 class="landing-name">{nome || (carregando ? "…" : "Estúdio")}</h1>
          <p class="landing-tagline">
            Escolha a aula, o professor e o horário. Sem aplicativo, sem cadastro.
          </p>
          <a href={agendarHref} class="btn-primary landing-cta">Agendar uma aula</a>
        </div>
      </section>

      <div class="landing-body">
        {(endereco || abertos.length > 0 || whatsapp) && (
          <section class="landing-info">
            {endereco && (
              <div>
                <p class="label">Endereço</p>
                <p class="item-title" style={{ fontWeight: 500 }}>{endereco}</p>
              </div>
            )}
            {abertos.length > 0 && (
              <div style={{ marginTop: endereco ? 16 : 0 }}>
                <p class="label">Horários</p>
                <p class="item-meta" style={{ lineHeight: 1.55 }}>{abertos.join(" · ")}</p>
              </div>
            )}
            {whatsapp && (
              <div style={{ marginTop: 16 }}>
                <p class="label">WhatsApp</p>
                <p class="item-meta">{whatsapp}</p>
              </div>
            )}
          </section>
        )}

        {erro && (
          <div style={{ marginTop: 20 }}>
            <p class="banner-error">{erro}</p>
            <button type="button" class="btn-secondary" style={{ marginTop: 12 }} onClick={carregar}>Tentar de novo</button>
          </div>
        )}

        <h2 class="section-title">Aulas</h2>
        {!carregando && aulas.length === 0 && !erro && (
          <p class="muted">Nenhuma aula cadastrada ainda.</p>
        )}
        {aulas.map((aula) => (
          <div key={aula.id} class="card" style={{ marginBottom: 12 }}>
            <div class="row-between" style={{ gap: 12 }}>
              <div>
                <p class="item-title">{aula.name}</p>
                <p class="item-meta">{aula.description}</p>
                <p class="item-meta" style={{ marginTop: 8 }}>
                  {aula.duration} min · até {aula.capacidade} alunos
                </p>
              </div>
              <p class="font-mono item-price" style={{ whiteSpace: "nowrap" }}>
                {formatBRL(aula.price)}
              </p>
            </div>
          </div>
        ))}

        <h2 class="section-title">Professores</h2>
        {!carregando && professores.length === 0 && !erro && (
          <p class="muted">Nenhum professor cadastrado ainda.</p>
        )}
        {professores.map((prof) => (
          <div key={prof.id} class="card" style={{ marginBottom: 12 }}>
            <p class="item-title">{prof.name}</p>
            <p class="item-meta">{prof.title}</p>
          </div>
        ))}

        <div class="card landing-note">
          <p class="item-title">O preço já está na tela.</p>
          <p class="item-meta" style={{ marginTop: 6 }}>
            Cada aula mostra o valor. Você escolhe sabendo quanto custa.
          </p>
        </div>

        <footer class="landing-footer">
          <LinhaMarca visivel={marca} />
          <p style={{ marginTop: 8 }}>
            <a href="/privacidade">Política de Privacidade</a>
            {" · "}
            <a href="/painel">Painel do dono</a>
          </p>
        </footer>
      </div>
    </div>
  );
}
