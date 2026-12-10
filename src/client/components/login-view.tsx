/** Login do dono — marca, negócio, PIN e conta com recuperação visível. */
import { useEffect, useState } from "preact/hooks";
import { api, getTenant, setToken } from "../api";

export function LoginView(props: {
  onLogin: (tenant: string) => void;
  negocioNome?: string;
}) {
  const [modo, setModo] = useState<"pin" | "conta">("pin");
  const [pin, setPin] = useState("");
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [nomeEstudio, setNomeEstudio] = useState("");
  const [cadastro, setCadastro] = useState(false);
  const [erroPin, setErroPin] = useState("");
  const [erroConta, setErroConta] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [criarPin, setCriarPin] = useState(false);
  const [recuperar, setRecuperar] = useState(false);
  const [negocio, setNegocio] = useState(props.negocioNome || "");

  useEffect(() => {
    if (props.negocioNome) setNegocio(props.negocioNome);
  }, [props.negocioNome]);

  useEffect(() => {
    const tenant = getTenant();
    const qs = tenant ? `?tenant=${encodeURIComponent(tenant)}` : "";
    api<{ nome?: string }>("GET", `/api/public/loja${qs}`)
      .then((l) => { if (l.nome) setNegocio(l.nome); })
      .catch(() => { /* landing pública pode falhar sem tenant */ });
  }, []);

  async function entrarPin() {
    setErroPin("");
    setCarregando(true);
    try {
      if (criarPin) {
        await api("POST", "/api/owner/setup", { pin });
      }
      const d = await api<{ token: string; tenant: string }>("POST", "/api/owner/login", { pin });
      setToken(d.token, d.tenant);
      props.onLogin(d.tenant);
    } catch (e) {
      const msg = (e as Error).message;
      if (msg.includes("Nenhum PIN criado")) {
        setCriarPin(true);
        setErroPin("Crie o PIN de acesso do painel (4 a 8 dígitos). Só a primeira vez.");
      } else {
        setErroPin(msg);
      }
    } finally {
      setCarregando(false);
    }
  }

  async function entrarConta() {
    setErroConta("");
    setCarregando(true);
    try {
      const path = cadastro ? "/api/auth/cadastro" : "/api/auth/login";
      const body = cadastro
        ? { email, senha, nome_estudio: nomeEstudio }
        : { email, senha };
      const d = await api<{ token: string; tenant: string }>("POST", path, body);
      setToken(d.token, d.tenant);
      props.onLogin(d.tenant);
    } catch (e) {
      setErroConta((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  return (
    <div class="login-shell">
      <div class="login-hero" aria-hidden="true" />
      <div class="login-card">
        <p class="brand-mark">facin</p>
        <h1 class="login-title">{negocio || "Painel do estúdio"}</h1>
        <p class="login-lead">
          Entre com o PIN do estúdio ou com a conta do dono.
        </p>

        <div class="mode-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={modo === "pin"}
            class={modo === "pin" ? "mode-tab mode-tab-active" : "mode-tab"}
            onClick={() => { setModo("pin"); setRecuperar(false); }}
          >
            PIN
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={modo === "conta"}
            class={modo === "conta" ? "mode-tab mode-tab-active" : "mode-tab"}
            onClick={() => setModo("conta")}
          >
            Conta
          </button>
        </div>

        {modo === "pin" && (
          <div>
            {erroPin && <p class="banner-error">{erroPin}</p>}
            <label class="label" htmlFor="pin">{criarPin ? "Crie o PIN de acesso" : "PIN de acesso"}</label>
            <input
              id="pin"
              class="field"
              type="password"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="••••"
              maxLength={8}
              value={pin}
              onInput={(e) => setPin((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8))}
              onKeyDown={(e) => { if (e.key === "Enter") entrarPin(); }}
            />
            <div class="pin-pad">
              {[1, 2, 3, 4, 5, 6, ori, 8, 9].map((n) => (
                <button key={n} type="button" class="btn-secondary" onClick={() => setPin((p) => (p + String(n)).slice(0, 8))}>
                  {n}
                </button>
              ))}
              <button type="button" class="btn-secondary" onClick={() => setPin("")}>Limpar</button>
              <button type="button" class="btn-secondary" onClick={() => setPin((p) => (p + "0").slice(0, 8))}>0</button>
              <button type="button" class="btn-secondary" onClick={() => setPin((p) => p.slice(0, -1))}>Apagar</button>
            </div>
            <button type="button" class="btn-primary" style={{ marginTop: 16 }} disabled={carregando || pin.length < 4} onClick={entrarPin}>
              {carregando ? "Entrando..." : criarPin ? "Criar PIN e entrar" : "Entrar com PIN"}
            </button>
            <p class="recovery-hint">
              Esqueceu o PIN? Use a aba Conta ou peça ao dono para redefinir o acesso no suporte facin.
            </p>
          </div>
        )}

        {modo === "conta" && !recuperar && (
          <div>
            {erroConta && <p class="banner-error">{erroConta}</p>}
            {cadastro && (
              <div style={{ marginBottom: 16 }}>
                <label class="label" htmlFor="nome-estudio">Nome do estúdio</label>
                <input
                  id="nome-estudio"
                  class="field"
                  placeholder="Ex.: Estúdio Yoga Flor"
                  value={nomeEstudio}
                  onInput={(e) => setNomeEstudio((e.target as HTMLInputElement).value)}
                />
              </div>
            )}
            <label class="label" htmlFor="email">E-mail</label>
            <input
              id="email"
              class="field"
              inputMode="email"
              placeholder="você@exemplo.com"
              value={email}
              onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
            />
            <div style={{ marginTop: 16 }}>
              <label class="label" htmlFor="senha">Senha</label>
              <input
                id="senha"
                class="field"
                type="password"
                placeholder="Sua senha"
                value={senha}
                onInput={(e) => setSenha((e.target as HTMLInputElement).value)}
                onKeyDown={(e) => { if (e.key === "Enter") entrarConta(); }}
              />
            </div>
            <button type="button" class="btn-primary" style={{ marginTop: 20 }} disabled={carregando} onClick={entrarConta}>
              {carregando ? "Entrando..." : cadastro ? "Criar conta e entrar" : "Entrar com conta"}
            </button>
            <button
              type="button"
              class="link-btn link-btn-block"
              onClick={() => { setCadastro(!cadastro); setErroConta(""); }}
            >
              {cadastro ? "Já tenho conta" : "Criar conta do estúdio"}
            </button>
            <button
              type="button"
              class="link-btn link-btn-block"
              onClick={() => setRecuperar(true)}
            >
              Esqueci a senha
            </button>
          </div>
        )}

        {modo === "conta" && recuperar && (
          <div>
            <h2 class="section-title" style={{ marginTop: 0 }}>Recuperar acesso</h2>
            <p class="item-meta" style={{ marginBottom: 16 }}>
              Ainda não há redefinição automática por e-mail. Entre com o PIN do estúdio na aba PIN,
              ou fale com o suporte facin com o e-mail da conta para liberar um novo acesso.
            </p>
            <button type="button" class="btn-primary" onClick={() => { setModo("pin"); setRecuperar(false); }}>
              Entrar com PIN
            </button>
            <button type="button" class="link-btn link-btn-block" onClick={() => setRecuperar(false)}>
              Voltar ao login da conta
            </button>
          </div>
        )}

        <p class="login-footer">
          <a href="/">Voltar para a página do estúdio</a>
        </p>
      </div>
    </div>
  );
}
