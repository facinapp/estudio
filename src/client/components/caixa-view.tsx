/** Tela Caixa — resumo do dia, formas de pagamento e comissões. */
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { formatBRL, hojeISO } from "../lib/format";
import { DateInput, parseDateInput, formatDateInput } from "./date-input";
import { Banner, Card, EmptyState, ErrorState, ScreenHeader, SkeletonList } from "./ui";

type CaixaDia = {
  total: number;
  por_forma: Record<string, number>;
  comissao_por_professor: Array<{
    professor_id: number;
    professor_name: string;
    comissao: number;
    atendimentos: number;
  }>;
  aulas: number;
  produtos: number;
  sinais: number;
};

export function CaixaView() {
  const [data, setData] = useState(hojeISO());
  const [caixa, setCaixa] = useState<CaixaDia | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar(d: string) {
    setErro("");
    setCarregando(true);
    try {
      const c = await api<CaixaDia>("GET", `/api/owner/caixa?data=${d}`);
      setCaixa(c);
    } catch (e) {
      setErro((e as Error).message);
      setCaixa(null);
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(data); }, [data]);

  if (carregando && !caixa) {
    return (
      <div>
        <ScreenHeader title="Caixa" subtitle="Fechamento do dia no estúdio." />
        <SkeletonList rows={4} />
      </div>
    );
  }

  if (erro && !caixa) {
    return (
      <div>
        <ScreenHeader title="Caixa" />
        <ErrorState message={erro} onRetry={() => carregar(data)} />
      </div>
    );
  }

  const formas = caixa ? Object.entries(caixa.por_forma) : [];
  const vazio = caixa && caixa.total === 0 && caixa.aulas === 0 && caixa.produtos === 0;

  return (
    <div>
      <ScreenHeader title="Caixa" subtitle="Entradas, formas de pagamento e comissões." />
      <div style={{ marginBottom: 16 }}>
        <DateInput
          value={formatDateInput(data)}
          onChange={(v) => {
            const iso = parseDateInput(v);
            if (iso) setData(iso);
          }}
        />
      </div>
      {erro && <Banner kind="error">{erro}</Banner>}

      {caixa && (
        <>
          <Card style={{ textAlign: "center", marginBottom: 16 }}>
            <p class="font-mono stat-number" style={{ fontSize: 32 }}>{formatBRL(caixa.total)}</p>
            <p class="stat-label">
              {caixa.aulas} {caixa.aulas === 1 ? "aula" : "aulas"}
              {" · "}
              {caixa.produtos} {caixa.produtos === 1 ? "produto" : "produtos"}
            </p>
          </Card>

          {vazio && (
            <EmptyState
              title="Nada movimentado neste dia"
              body="Quando aulas forem concluídas ou produtos vendidos, o total aparece aqui."
            />
          )}

          {!vazio && (
            <>
              <h2 class="section-title">Por forma de pagamento</h2>
              {formas.length === 0 && <p class="muted">Sem pagamento registrado.</p>}
              {formas.map(([forma, valor]) => (
                <Card key={forma} style={{ marginBottom: 8 }}>
                  <div class="row-between">
                    <span style={{ textTransform: "capitalize" }}>{forma}</span>
                    <span class="font-mono item-price">{formatBRL(valor)}</span>
                  </div>
                </Card>
              ))}
              {caixa.sinais > 0 && (
                <Card style={{ marginBottom: 8 }}>
                  <div class="row-between">
                    <span>Sinais confirmados</span>
                    <span class="font-mono item-price">{formatBRL(caixa.sinais)}</span>
                  </div>
                </Card>
              )}

              <h2 class="section-title">Comissão por professor</h2>
              {caixa.comissao_por_professor.length === 0 && (
                <EmptyState
                  title="Nenhuma comissão neste dia"
                  body="Comissões entram quando aulas concluídas têm professor com percentual."
                />
              )}
              {caixa.comissao_por_professor.map((c) => (
                <Card key={c.professor_id} style={{ marginBottom: 8 }}>
                  <div class="row-between">
                    <span>
                      {c.professor_name} · {c.atendimentos} {c.atendimentos === 1 ? "aula" : "aulas"}
                    </span>
                    <span class="font-mono item-price">{formatBRL(c.comissao)}</span>
                  </div>
                </Card>
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}
