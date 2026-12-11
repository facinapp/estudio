/** Casca do painel — navegação principal + Mais. Telas vivem em components/. */
import { useEffect, useState } from "preact/hooks";
import { api, getToken, setToken } from "./api";
import { MAIN_NAV, MAIS_NAV, type ScreenId } from "./lib/format";
import { LoginView } from "./components/login-view";
import { HojeView } from "./components/hoje-view";
import { AulasView } from "./components/aulas-view";
import { ProfessoresView } from "./components/professores-view";
import { AlunosView } from "./components/alunos-view";
import { PacotesView } from "./components/pacotes-view";
import { ProdutosView } from "./components/produtos-view";
import { CaixaView } from "./components/caixa-view";
import { LembretesView } from "./components/lembretes-view";
import { MessagesView } from "./components/messages-view";
import { SettingsView } from "./components/settings-view";
import { PlanoView } from "./components/plano-view";
import { avisoDoPlano, type PlanoInfo } from "./lib/plano";

export function App() {
  const [logado, setLogado] = useState(false);
  const [checando, setChecando] = useState(true);
  const [tela, setTela] = useState<ScreenId>("hoje");
  const [maisAberto, setMaisAberto] = useState(false);
  const [nomeNegocio, setNomeNegocio] = useState("");
  const [plano, setPlano] = useState<PlanoInfo | null>(null);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      api<{ hasPin: boolean; accessConfigured?: boolean }>("GET", "/api/owner/status")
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

  useEffect(() => {
    if (!logado) return;
    api<{ nome?: string }>("GET", "/api/settings")
      .then((s) => setNomeNegocio(s.nome || ""))
      .catch(() => setNomeNegocio(""));
  }, [logado]);

  useEffect(() => {
    if (!logado) return;
    api<PlanoInfo>("GET", "/api/owner/plano")
      .then(setPlano)
      .catch(() => setPlano(null));
  }, [logado, tela]);

  function irPara(id: ScreenId) {
    setTela(id);
    setMaisAberto(false);
  }

  if (checando) {
    return (
      <div class="app-shell">
        <p class="muted" style={{ padding: "32px 0" }}>Carregando o painel...</p>
      </div>
    );
  }

  if (!logado) {
    return <LoginView onLogin={() => setLogado(true)} negocioNome={nomeNegocio} />;
  }

  const maisAtivo = MAIS_NAV.some((m) => m.id === tela);
  const aviso = plano && tela !== "plano" ? avisoDoPlano(plano) : "";

  return (
    <div class="app-shell">
      <header class="app-topbar">
        <div>
          <p class="brand-mark">facin</p>
          {nomeNegocio && <p class="brand-sub">{nomeNegocio}</p>}
        </div>
        <div class="topbar-actions">
          <button type="button" class="btn-ghost" onClick={() => irPara("ajustes")}>Ajustes</button>
          <button
            type="button"
            class="btn-ghost"
            onClick={() => { setToken(null); setLogado(false); }}
          >
            Sair
          </button>
        </div>
      </header>

      {aviso && (
        <button
          type="button"
          class={plano?.estado === "pausado" ? "plano-faixa plano-faixa-alerta" : "plano-faixa"}
          onClick={() => irPara("plano")}
        >
          <span>{aviso}</span>
          <span class="plano-faixa-link">Ver plano</span>
        </button>
      )}

      <main class="app-main">
        {tela === "hoje" && <HojeView />}
        {tela === "aulas" && <AulasView />}
        {tela === "professores" && <ProfessoresView />}
        {tela === "alunos" && <AlunosView />}
        {tela === "pacotes" && <PacotesView />}
        {tela === "produtos" && <ProdutosView />}
        {tela === "caixa" && <CaixaView />}
        {tela === "lembretes" && <LembretesView />}
        {tela === "mensagens" && <MessagesView />}
        {tela === "ajustes" && <SettingsView />}
        {tela === "plano" && <PlanoView />}
      </main>

      {maisAberto && (
        <div class="mais-sheet" role="dialog" aria-label="Mais módulos">
          <button type="button" class="mais-backdrop" aria-label="Fechar" onClick={() => setMaisAberto(false)} />
          <div class="mais-panel">
            <div class="mais-handle" />
            <p class="mais-title">Mais</p>
            <p class="mais-sub">Todos os módulos do estúdio</p>
            <ul class="mais-list">
              {MAIS_NAV.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    class={tela === item.id ? "mais-item mais-item-active" : "mais-item"}
                    onClick={() => irPara(item.id)}
                  >
                    <span class="mais-item-label">{item.label}</span>
                    <span class="mais-item-hint">{item.hint}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <nav class="app-nav" aria-label="Navegação principal">
        {MAIN_NAV.map((item) => (
          <button
            key={item.id}
            type="button"
            class={tela === item.id ? "nav-tab nav-tab-active" : "nav-tab"}
            onClick={() => irPara(item.id)}
          >
            {item.label}
          </button>
        ))}
        <button
          type="button"
          class={maisAtivo || maisAberto ? "nav-tab nav-tab-active" : "nav-tab"}
          onClick={() => setMaisAberto((v) => !v)}
          aria-expanded={maisAberto}
        >
          Mais
        </button>
      </nav>
    </div>
  );
}
