/** Configurações do estúdio — nome, slug, horários, lembretes, sinal. */
import { useEffect, useState } from "preact/hooks";
import { api, getTenant, setToken, getToken } from "../api";
import { Banner, Card, ErrorState, ScreenHeader, SkeletonList, TouchButton } from "./ui";

interface DiaHorario {
  aberto: boolean;
  inicio: string;
  fim: string;
}

interface Settings {
  nome: string;
  whatsapp: string;
  endereco: string;
  antecedencia_minima_min: number;
  intervalo_min: number;
  horarios: Record<string, DiaHorario>;
  lembrete_janelas: number[];
  retorno_dias: number;
  sinal_tipo: string;
  sinal_valor: number;
  assinatura_nome: string;
  assinatura_preco: number;
  assinatura_aulas_mes: number;
  assinatura_ativo: boolean;
  pix_chave: string;
  pix_nome: string;
  pix_cidade: string;
  dias_semana: string[];
}

const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

export function SettingsView() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [slug, setSlug] = useState(getTenant() ?? "");
  const [slugEdit, setSlugEdit] = useState(getTenant() ?? "");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);

  async function carregar() {
    setErro("");
    setOk("");
    setCarregando(true);
    setSettings(null);
    try {
      const data = await api<Settings>("GET", "/api/settings", undefined, { timeoutMs: 8_000 });
      setSettings(data);
      const atual = getTenant() ?? "";
      setSlug(atual);
      setSlugEdit(atual);
    } catch (e) {
      setErro((e as Error).message || "Não foi possível carregar os ajustes.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  const [pinAtual, setPinAtual] = useState("");
  const [senhaPin, setSenhaPin] = useState("");
  const [pinNovo, setPinNovo] = useState("");
  const [msgPin, setMsgPin] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [salvandoPin, setSalvandoPin] = useState(false);

  // PIN novo: 6 a 8 dígitos, com o PIN atual ou a senha da conta. A troca
  // derruba os outros acessos; este aparelho recebe um token novo.
  async function trocarPin() {
    setMsgPin(null);
    setSalvandoPin(true);
    try {
      const r = await api<{ token: string; tenant: string }>(
        "POST", "/api/owner/pin", { pin_novo: pinNovo, pin_atual: pinAtual, senha: senhaPin }, { timeoutMs: 8_000 },
      );
      setToken(r.token, r.tenant);
      setPinAtual("");
      setSenhaPin("");
      setPinNovo("");
      setMsgPin({ kind: "ok", text: "PIN salvo. Os outros aparelhos precisam entrar de novo." });
    } catch (e) {
      setMsgPin({ kind: "error", text: (e as Error).message });
    } finally {
      setSalvandoPin(false);
    }
  }

  async function salvar() {
    if (!settings) return;
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      await api("PUT", "/api/settings", settings, { timeoutMs: 8_000 });
      if (slugEdit && slugEdit !== slug) {
        const r = await api<{ tenant: string; token?: string }>("POST", "/api/auth/slug", { slug: slugEdit }, { timeoutMs: 8_000 });
        setToken(r.token || getToken(), r.tenant);
        setSlug(r.tenant);
        setSlugEdit(r.tenant);
      }
      setOk("Configurações salvas.");
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  if (carregando) {
    return (
      <div>
        <ScreenHeader title="Ajustes" subtitle="Nome, horários e regras do estúdio." />
        <SkeletonList rows={5} />
      </div>
    );
  }

  if (!settings) {
    return (
      <div>
        <ScreenHeader title="Ajustes" />
        <ErrorState message={erro || "Não foi possível abrir os ajustes."} onRetry={carregar} />
      </div>
    );
  }

  return (
    <div>
      <ScreenHeader title="Ajustes" subtitle="Nome, horários e regras do estúdio." />
      {erro && <Banner kind="error">{erro}</Banner>}
      {ok && <Banner kind="ok">{ok}</Banner>}

      <h2 class="section-title">O estúdio</h2>
      <Card style={{ marginBottom: 16 }}>
        <label class="label" htmlFor="cfg-nome">Nome do estúdio</label>
        <input id="cfg-nome" class="field" value={settings.nome} onInput={(e) => setSettings({ ...settings, nome: (e.target as HTMLInputElement).value })} />
        <div style={{ marginTop: 12 }}>
          <label class="label" htmlFor="cfg-slug">Endereço público (slug)</label>
          <input
            id="cfg-slug"
            class="field"
            value={slugEdit}
            onInput={(e) => setSlugEdit((e.target as HTMLInputElement).value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))}
          />
          <p class="item-meta" style={{ marginTop: 6 }}>
            Link: /p/{slugEdit || "seu-estudio"} · /agendar?tenant={slugEdit || "seu-estudio"}
          </p>
          <p class="item-meta" style={{ marginTop: 4 }}>
            O endereço pode ser trocado uma vez, antes do plano pago. Depois, só pelo suporte.
          </p>
        </div>
        <div style={{ marginTop: 12 }}>
          <label class="label" htmlFor="cfg-wa">WhatsApp do estúdio</label>
          <input id="cfg-wa" class="field" inputMode="tel" placeholder="(00) 00000-0000" value={settings.whatsapp} onInput={(e) => setSettings({ ...settings, whatsapp: (e.target as HTMLInputElement).value })} />
        </div>
        <div style={{ marginTop: 12 }}>
          <label class="label" htmlFor="cfg-end">Endereço</label>
          <input id="cfg-end" class="field" placeholder="Rua, número, bairro" value={settings.endereco} onInput={(e) => setSettings({ ...settings, endereco: (e.target as HTMLInputElement).value })} />
        </div>
      </Card>

      <h2 class="section-title">Horários</h2>
      {DIAS.map((dia, i) => {
        const h = settings.horarios[String(i)] ?? { aberto: false, inicio: "07:00", fim: "21:00" };
        return (
          <Card key={i} style={{ marginBottom: 8 }}>
            <div class="row-between" style={{ alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", minHeight: 48 }}>
                <input
                  type="checkbox"
                  checked={h.aberto}
                  onChange={(e) => setSettings({
                    ...settings,
                    horarios: { ...settings.horarios, [String(i)]: { ...h, aberto: (e.target as HTMLInputElement).checked } },
                  })}
                  style={{ width: 20, height: 20, accentColor: "#12663D" }}
                />
                <span style={{ fontWeight: 600 }}>{dia}</span>
              </label>
              {h.aberto && (
                <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <input
                    class="field"
                    style={{ width: 84, height: 48, padding: "0 8px", textAlign: "center" }}
                    value={h.inicio}
                    onInput={(e) => setSettings({
                      ...settings,
                      horarios: { ...settings.horarios, [String(i)]: { ...h, inicio: (e.target as HTMLInputElement).value } },
                    })}
                  />
                  <span class="muted">às</span>
                  <input
                    class="field"
                    style={{ width: 84, height: 48, padding: "0 8px", textAlign: "center" }}
                    value={h.fim}
                    onInput={(e) => setSettings({
                      ...settings,
                      horarios: { ...settings.horarios, [String(i)]: { ...h, fim: (e.target as HTMLInputElement).value } },
                    })}
                  />
                </span>
              )}
            </div>
          </Card>
        );
      })}

      <div class="field-row" style={{ marginTop: 16 }}>
        <div style={{ flex: 1 }}>
          <label class="label" htmlFor="cfg-ant">Antecedência mínima (min)</label>
          <input
            id="cfg-ant" class="field" inputMode="numeric" type="number" min={0}
            value={settings.antecedencia_minima_min}
            onInput={(e) => setSettings({ ...settings, antecedencia_minima_min: Number((e.target as HTMLInputElement).value) })}
          />
        </div>
        <div style={{ flex: 1 }}>
          <label class="label" htmlFor="cfg-int">Intervalo entre aulas (min)</label>
          <input
            id="cfg-int" class="field" inputMode="numeric" type="number" min={15}
            value={settings.intervalo_min}
            onInput={(e) => setSettings({ ...settings, intervalo_min: Number((e.target as HTMLInputElement).value) })}
          />
        </div>
      </div>

      <h2 class="section-title">Lembretes e retorno</h2>
      <Card style={{ marginBottom: 16 }}>
        <label class="label" htmlFor="cfg-jan">Lembretes antes da aula (minutos, separados por vírgula)</label>
        <input
          id="cfg-jan" class="field" placeholder="1440, 120"
          value={settings.lembrete_janelas.join(", ")}
          onInput={(e) => {
            const nums = (e.target as HTMLInputElement).value.split(",").map((v) => Number(v.trim())).filter((n) => Number.isFinite(n));
            setSettings({ ...settings, lembrete_janelas: nums });
          }}
        />
        <div style={{ marginTop: 12 }}>
          <label class="label" htmlFor="cfg-ret">Dias sem visita para entrar em "Hora de voltar"</label>
          <input
            id="cfg-ret" class="field" inputMode="numeric" type="number" min={1}
            value={settings.retorno_dias}
            onInput={(e) => setSettings({ ...settings, retorno_dias: Number((e.target as HTMLInputElement).value) })}
          />
        </div>
      </Card>

      <h2 class="section-title">Sinal via Pix</h2>
      <Card style={{ marginBottom: 16 }}>
        <label class="label" htmlFor="cfg-sinal-tipo">Tipo de sinal</label>
        <select
          id="cfg-sinal-tipo" class="field"
          value={settings.sinal_tipo}
          onChange={(e) => setSettings({ ...settings, sinal_tipo: (e.target as HTMLSelectElement).value })}
        >
          <option value="nenhum">Sem sinal</option>
          <option value="fixo">Valor fixo (R$)</option>
          <option value="percentual">Percentual do total (%)</option>
        </select>
        {settings.sinal_tipo !== "nenhum" && (
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="cfg-sinal-v">Valor do sinal</label>
            <input
              id="cfg-sinal-v" class="field" inputMode="decimal" type="number" min={0} step="0.01"
              value={settings.sinal_valor}
              onInput={(e) => setSettings({ ...settings, sinal_valor: Number((e.target as HTMLInputElement).value) })}
            />
          </div>
        )}
        <p style={{ margin: "12px 0 8px", color: "#57534C" }}>O sinal cai na chave Pix do estúdio. Sem chave, a agenda não mostra Pix.</p>
        <label class="label" htmlFor="cfg-pix-chave">Chave Pix (CPF/CNPJ só números, celular com +55, e-mail ou chave aleatória)</label>
        <input
          id="cfg-pix-chave" class="field" autoComplete="off" maxLength={77}
          value={settings.pix_chave ?? ""}
          onInput={(e) => setSettings({ ...settings, pix_chave: (e.target as HTMLInputElement).value })}
        />
        <label class="label" htmlFor="cfg-pix-nome" style={{ marginTop: 12 }}>Nome de quem recebe</label>
        <input
          id="cfg-pix-nome" class="field" maxLength={25}
          value={settings.pix_nome ?? ""}
          onInput={(e) => setSettings({ ...settings, pix_nome: (e.target as HTMLInputElement).value })}
        />
        <label class="label" htmlFor="cfg-pix-cidade" style={{ marginTop: 12 }}>Cidade</label>
        <input
          id="cfg-pix-cidade" class="field" maxLength={15}
          value={settings.pix_cidade ?? ""}
          onInput={(e) => setSettings({ ...settings, pix_cidade: (e.target as HTMLInputElement).value })}
        />
      </Card>

      <h2 class="section-title">Assinatura do estúdio</h2>
      <Card style={{ marginBottom: 16 }}>
        <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", marginBottom: 12, minHeight: 48 }}>
          <input
            type="checkbox"
            checked={settings.assinatura_ativo}
            onChange={(e) => setSettings({ ...settings, assinatura_ativo: (e.target as HTMLInputElement).checked })}
            style={{ width: 20, height: 20, accentColor: "#12663D" }}
          />
          <span style={{ fontWeight: 600 }}>Assinatura ativa</span>
        </label>
        <label class="label" htmlFor="cfg-ass-nome">Nome da assinatura</label>
        <input
          id="cfg-ass-nome" class="field" placeholder="Ex.: Mensal ilimitado"
          value={settings.assinatura_nome}
          onInput={(e) => setSettings({ ...settings, assinatura_nome: (e.target as HTMLInputElement).value })}
        />
        <div class="field-row" style={{ marginTop: 12 }}>
          <div style={{ flex: 1 }}>
            <label class="label" htmlFor="cfg-ass-p">Preço mensal (R$)</label>
            <input
              id="cfg-ass-p" class="field" inputMode="decimal" type="number" min={0} step="0.01"
              value={settings.assinatura_preco}
              onInput={(e) => setSettings({ ...settings, assinatura_preco: Number((e.target as HTMLInputElement).value) })}
            />
          </div>
          <div style={{ flex: 1 }}>
            <label class="label" htmlFor="cfg-ass-a">Aulas por mês</label>
            <input
              id="cfg-ass-a" class="field" inputMode="numeric" type="number" min={0}
              value={settings.assinatura_aulas_mes}
              onInput={(e) => setSettings({ ...settings, assinatura_aulas_mes: Number((e.target as HTMLInputElement).value) })}
            />
          </div>
        </div>
      </Card>

      <TouchButton variant="primary" disabled={salvando} onClick={salvar}>
        {salvando ? "Salvando..." : "Salvar configurações"}
      </TouchButton>

      <h2 class="section-title" style={{ marginTop: 24 }}>PIN do painel</h2>
      <Card style={{ marginBottom: 16 }}>
        {msgPin && <Banner kind={msgPin.kind}>{msgPin.text}</Banner>}
        <p style={{ margin: "0 0 8px", color: "#57534C" }}>
          Para criar ou trocar o PIN, confirme com o PIN atual ou com a senha da conta.
        </p>
        <label class="label" htmlFor="cfg-pin-atual">PIN atual (se já tem)</label>
        <input
          id="cfg-pin-atual" class="field" type="password" inputMode="numeric" autoComplete="current-password" maxLength={8}
          value={pinAtual}
          onInput={(e) => setPinAtual((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8))}
        />
        <label class="label" htmlFor="cfg-pin-senha" style={{ marginTop: 12 }}>ou a senha da conta</label>
        <input
          id="cfg-pin-senha" class="field" type="password" autoComplete="current-password"
          value={senhaPin}
          onInput={(e) => setSenhaPin((e.target as HTMLInputElement).value)}
        />
        <label class="label" htmlFor="cfg-pin-novo" style={{ marginTop: 12 }}>PIN novo (6 a 8 dígitos)</label>
        <input
          id="cfg-pin-novo" class="field" type="password" inputMode="numeric" autoComplete="new-password" maxLength={8}
          value={pinNovo}
          onInput={(e) => setPinNovo((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8))}
        />
        <div style={{ marginTop: 12 }}>
          <TouchButton variant="secondary" disabled={salvandoPin || pinNovo.length < 6} onClick={trocarPin}>
            {salvandoPin ? "Salvando..." : "Salvar PIN"}
          </TouchButton>
        </div>
      </Card>
    </div>
  );
}
