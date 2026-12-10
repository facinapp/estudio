/** Configurações do estúdio — nome, slug, horários, lembretes, sinal. */
import { useEffect, useState } from "preact/hooks";
import { api, getTenant, setToken, getToken } from "../api";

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
    return <p style={{ color: "#57534C" }}>Carregando ajustes...</p>;
  }

  if (!settings) {
    return (
      <div>
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>
          {erro || "Não foi possível abrir os ajustes."}
        </p>
        <button class="btn-primary" style={{ marginTop: 16 }} onClick={carregar}>
          Tentar de novo
        </button>
      </div>
    );
  }

  return (
    <div>
      {erro && <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>}
      {ok && <p style={{ color: "#0D4F2F", background: "#E3F1EA", borderRadius: 12, padding: 12 }}>{ok}</p>}

      <h3 style={{ fontSize: 18, margin: "8px 0 12px" }}>O estúdio</h3>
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
        <p style={{ margin: "6px 0 0", color: "#57534C", fontSize: 13 }}>
          Link: /p/{slugEdit || "seu-estudio"} · /agendar?tenant={slugEdit || "seu-estudio"}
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

      <h3 style={{ fontSize: 18, margin: "24px 0 12px" }}>Horários</h3>
      {DIAS.map((dia, i) => {
        const h = settings.horarios[String(i)] ?? { aberto: false, inicio: "07:00", fim: "21:00" };
        return (
          <div key={i} class="card" style={{ marginBottom: 8, display: "flex", alignItems: "center", gap: 10 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, cursor: "pointer" }}>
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
                  style={{ width: 84, height: 44, padding: "0 8px", textAlign: "center" }}
                  value={h.inicio}
                  onInput={(e) => setSettings({
                    ...settings,
                    horarios: { ...settings.horarios, [String(i)]: { ...h, inicio: (e.target as HTMLInputElement).value } },
                  })}
                />
                <span style={{ color: "#57534C" }}>às</span>
                <input
                  class="field"
                  style={{ width: 84, height: 44, padding: "0 8px", textAlign: "center" }}
                  value={h.fim}
                  onInput={(e) => setSettings({
                    ...settings,
                    horarios: { ...settings.horarios, [String(i)]: { ...h, fim: (e.target as HTMLInputElement).value } },
                  })}
                />
              </span>
            )}
          </div>
        );
      })}

      <div style={{ display: "flex", gap: 12, marginTop: 16 }}>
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

      <h3 style={{ fontSize: 18, margin: "24px 0 12px" }}>Lembretes e retorno</h3>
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

      <h3 style={{ fontSize: 18, margin: "24px 0 12px" }}>Sinal via Pix</h3>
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

      <h3 style={{ fontSize: 18, margin: "24px 0 12px" }}>Assinatura do estúdio</h3>
      <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", marginBottom: 12 }}>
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
      <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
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

      <button class="btn-primary" style={{ marginTop: 24 }} disabled={salvando} onClick={salvar}>
        {salvando ? "Salvando..." : "Salvar configurações"}
      </button>
    </div>
  );
}
