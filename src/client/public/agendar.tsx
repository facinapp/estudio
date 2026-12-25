/** Agenda pública em 3 passos: aula, horário, seus dados. */
import { useEffect, useState } from "preact/hooks";
import { api, type Aula, type Professor, type Agendamento } from "../api";
import { DateInput, parseDateInput, formatDateInput } from "../components/date-input";
import { LinhaMarca } from "./marca";

function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function formatPhone(value: string): string {
  const d = value.replace(/\D/g, "").slice(0, 11);
  if (d.length === 0) return "";
  if (d.length <= 2) return `(${d}`;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

function hojeISO(): string {
  return new Date().toISOString().slice(0, 10);
}

interface Slot {
  hora: string;
  vagas_restantes: number;
  professores: { id: number; name: string }[];
}

export function Agendar() {
  const params = new URLSearchParams(window.location.search);
  const tenantParam = params.get("tenant") ?? "";
  const [passo, setPasso] = useState(1);
  const [aulas, setAulas] = useState<Aula[]>([]);
  const [professores, setProfessores] = useState<Professor[]>([]);
  const [nomeEstudio, setNomeEstudio] = useState("");
  const [marca, setMarca] = useState<boolean | null>(null);
  const [aulaId, setAulaId] = useState(0);
  const [professorId, setProfessorId] = useState(0);
  const [data, setData] = useState("");
  const [slots, setSlots] = useState<Slot[]>([]);
  const [hora, setHora] = useState("");
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [observacoes, setObservacoes] = useState("");
  const [termo, setTermo] = useState(false);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [sucesso, setSucesso] = useState<null | {
    identifier: string; lista_espera: boolean; credito_origem: string;
    total: number; sinal_valor: number; pix_payload: string; booking: Agendamento | null;
    marca_facin?: boolean;
  }>(null);
  const [meus, setMeus] = useState<Agendamento[]>([]);
  const [codigo, setCodigo] = useState("");
  const [verMeus, setVerMeus] = useState(false);

  const qs = tenantParam ? `?tenant=${encodeURIComponent(tenantParam)}` : "";
  const tenantQS = tenantParam ? `&tenant=${encodeURIComponent(tenantParam)}` : "";

  useEffect(() => {
    api<{ aulas: Aula[] }>("GET", `/api/public/aulas${qs}`)
      .then((d) => setAulas(d.aulas))
      .catch((e) => setErro(e.message));
    api<{ professores: Professor[] }>("GET", `/api/public/professores${qs}`)
      .then((d) => setProfessores(d.professores))
      .catch(() => {});
    api<{ nome: string; marca_facin?: boolean }>("GET", `/api/public/loja${qs}`)
      .then((d) => { setNomeEstudio(d.nome || ""); setMarca(d.marca_facin !== false); })
      .catch(() => {});
  }, []);

  async function buscarHorarios(aula: number, professor: number, dataBR: string) {
    const iso = parseDateInput(dataBR);
    if (!iso) return;
    setCarregando(true);
    setErro("");
    try {
      const d = await api<{ horarios: Slot[] }>(
        "GET",
        `/api/public/disponibilidade?aula_id=${aula}&professor_id=${professor}&data=${iso}${tenantQS}`,
        undefined,
        { timeoutMs: 8_000 },
      );
      setSlots(d.horarios);
    } catch (e) {
      setErro((e as Error).message);
      setSlots([]);
    } finally {
      setCarregando(false);
    }
  }

  function escolherAula(id: number) {
    setAulaId(id);
    setHora("");
    setSlots([]);
    setPasso(2);
  }

  async function confirmar() {
    setErro("");
    setCarregando(true);
    try {
      const iso = parseDateInput(data);
      if (!iso) throw new Error("Data inválida.");
      const path = `/api/public/agendamentos${qs}`;
      const d = await api<{
        identifier: string; lista_espera: boolean; credito_origem: string;
        total: number; sinal_valor: number; pix_payload: string; booking: Agendamento | null;
        marca_facin?: boolean;
      }>("POST", path, {
        nome, telefone, aula_id: aulaId, professor_id: professorId,
        data: iso, hora, observacoes, termo_aceito: termo,
      });
      if (typeof d.marca_facin === "boolean") setMarca(d.marca_facin);
      setCodigo(d.identifier);
      setSucesso(d);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  async function carregarMeus() {
    setErro("");
    setCarregando(true);
    try {
      const d = await api<{ agendamentos: Agendamento[] }>(
        "GET",
        `/api/public/meus-agendamentos?telefone=${encodeURIComponent(telefone)}&codigo=${encodeURIComponent(codigo)}${tenantQS}`,
      );
      setMeus(d.agendamentos);
      setVerMeus(true);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  async function cancelarPublico(identifier: string) {
    setErro("");
    try {
      await api("POST", `/api/public/agendamentos/${encodeURIComponent(identifier)}/cancelar${qs}`, {
        telefone,
      });
      await carregarMeus();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  const aula = aulas.find((a) => a.id === aulaId);
  const professor = professores.find((p) => p.id === professorId);
  const agendarHref = tenantParam ? `/agendar?tenant=${encodeURIComponent(tenantParam)}` : "/agendar";
  const homeHref = tenantParam ? `/p/${encodeURIComponent(tenantParam)}` : "/";

  if (sucesso) {
    return (
      <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px" }}>
        {marca === true
          ? <p style={{ fontWeight: 700, fontSize: 28, color: "#12663D", margin: "24px 0 8px" }}>facin</p>
          : <p style={{ fontWeight: 700, fontSize: 20, color: "#12663D", margin: "24px 0 8px" }}>{nomeEstudio}</p>}
        <h1 style={{ fontSize: 28, margin: "0 0 8px" }}>
          {sucesso.lista_espera ? "Você entrou na lista de espera" : "Aula marcada"}
        </h1>
        <p style={{ color: "#4A4640", fontSize: 17 }}>
          {sucesso.lista_espera
            ? "A turma estava cheia. Assim que abrir uma vaga, o estúdio te avisa."
            : "Seu horário está reservado. O estúdio confirma por WhatsApp."}
        </p>
        <div class="card" style={{ marginTop: 20 }}>
          <p style={{ margin: 0, color: "#57534C", fontSize: 14 }}>Seu código</p>
          <p class="font-mono" style={{ margin: "4px 0 0", fontSize: 24, fontWeight: 700 }}>{sucesso.identifier}</p>
          {sucesso.booking && (
            <p style={{ margin: "12px 0 0", color: "#4A4640" }}>
              {sucesso.booking.aula_name} com {sucesso.booking.professor_name}, {formatDateInput(sucesso.booking.scheduled_date)} às {sucesso.booking.start_time}
            </p>
          )}
          <p style={{ margin: "8px 0 0", color: "#4A4640" }}>
            {sucesso.credito_origem === "pacote" && "Pago com o seu pacote de aulas."}
            {sucesso.credito_origem === "assinatura" && "Pago com a sua assinatura."}
            {sucesso.credito_origem === "avulso" && `Total: ${formatBRL(sucesso.total)}. Pague no estúdio.`}
          </p>
        </div>
        {sucesso.pix_payload && (
          <div class="card" style={{ marginTop: 12 }}>
            <p style={{ margin: 0, fontWeight: 600 }}>Sinal via Pix: {formatBRL(sucesso.sinal_valor)}</p>
            <p style={{ margin: "6px 0 0", color: "#4A4640", fontSize: 14 }}>
              Copie o código e pague no aplicativo do seu banco.
            </p>
            <p class="font-mono" style={{ margin: "12px 0 0", fontSize: 12, wordBreak: "break-all", color: "#57534C" }}>
              {sucesso.pix_payload}
            </p>
            <button
              class="btn-secondary"
              style={{ marginTop: 12 }}
              onClick={() => navigator.clipboard?.writeText(sucesso.pix_payload)}
            >
              Copiar código Pix
            </button>
          </div>
        )}

        <div class="card" style={{ marginTop: 16 }}>
          <p style={{ margin: "0 0 8px", fontWeight: 600 }}>Ver ou cancelar</p>
          <p style={{ margin: "0 0 12px", color: "#57534C", fontSize: 14 }}>
            Use o código do agendamento e o mesmo telefone para ver e cancelar.
          </p>
          <label class="label" htmlFor="codigo-meus">Código</label>
          <input
            id="codigo-meus"
            class="field font-mono"
            placeholder="AGD-12-K7Q2MX"
            value={codigo}
            onInput={(e) => setCodigo((e.target as HTMLInputElement).value.toUpperCase())}
          />
          <label class="label" htmlFor="tel-meus">Telefone com DDD</label>
          <input
            id="tel-meus"
            class="field"
            inputMode="tel"
            placeholder="(00) 00000-0000"
            value={telefone}
            onInput={(e) => setTelefone(formatPhone((e.target as HTMLInputElement).value))}
          />
          <button class="btn-secondary" style={{ marginTop: 12 }} disabled={carregando || telefone.length < 14 || !codigo.trim()} onClick={carregarMeus}>
            {carregando ? "Buscando..." : "Ver agendamento"}
          </button>
          {verMeus && meus.length === 0 && (
            <p style={{ marginTop: 12, color: "#57534C" }}>Nenhum agendamento encontrado.</p>
          )}
          {meus.map((m) => (
            <div key={m.identifier} style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid #D4CEC2" }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{m.identifier} · {m.aula_name}</p>
              <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
                {formatDateInput(m.scheduled_date)} às {m.start_time} · {m.status}
              </p>
              {(m.status === "agendado" || m.status === "confirmado" || m.status === "lista_espera") && (
                <button class="btn-secondary" style={{ height: 44, marginTop: 8 }} onClick={() => cancelarPublico(m.identifier)}>
                  Cancelar agendamento
                </button>
              )}
            </div>
          ))}
        </div>

        <a href={agendarHref} class="btn-primary" style={{ textDecoration: "none", marginTop: 20 }}>
          Agendar outra aula
        </a>
        <p style={{ marginTop: 16, textAlign: "center" }}>
          <a href={homeHref} style={{ color: "#12663D" }}>Voltar para a página do estúdio</a>
        </p>
        <LinhaMarca visivel={marca} />
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px" }}>
      {marca === true && <p style={{ fontWeight: 700, fontSize: 28, color: "#12663D", margin: "24px 0 4px" }}>facin</p>}
      <h1 style={{ fontSize: 28, margin: marca === true ? "0 0 4px" : "24px 0 4px" }}>Agende sua aula</h1>
      {nomeEstudio && <p style={{ color: "#4A4640", margin: "0 0 8px", fontWeight: 600 }}>{nomeEstudio}</p>}
      <p style={{ color: "#57534C", margin: "0 0 20px" }}>
        {passo === 1 && "1 · Aula"}
        {passo === 2 && "2 · Horário"}
        {passo === 3 && "3 · Seus dados"}
      </p>

      {erro && (
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>
          {erro}
        </p>
      )}
      {passo === 1 && (
        <div>
          <p style={{ color: "#4A4640" }}>Qual aula você quer fazer?</p>
          {aulas.length === 0 && !erro && <p style={{ color: "#57534C" }}>Nenhuma aula disponível neste estúdio.</p>}
          {aulas.map((a) => (
            <button
              key={a.id}
              class="card"
              style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer" }}
              onClick={() => escolherAula(a.id)}
            >
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <div>
                  <p style={{ margin: 0, fontWeight: 600, fontSize: 17 }}>{a.name}</p>
                  <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{a.description}</p>
                  <p style={{ margin: "8px 0 0", color: "#57534C", fontSize: 14 }}>
                    {a.duration} min · até {a.capacidade} alunos
                  </p>
                </div>
                <p class="font-mono" style={{ margin: 0, fontWeight: 700, whiteSpace: "nowrap" }}>{formatBRL(a.price)}</p>
              </div>
            </button>
          ))}
        </div>
      )}

      {passo === 2 && aula && (
        <div>
          <div class="card" style={{ marginBottom: 16 }}>
            <p style={{ margin: 0, fontWeight: 600 }}>{aula.name}</p>
            <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
              {aula.duration} min · {formatBRL(aula.price)} · até {aula.capacidade} alunos
            </p>
            <button
              style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, padding: "8px 0 0", cursor: "pointer" }}
              onClick={() => setPasso(1)}
            >
              Trocar de aula
            </button>
          </div>

          <label class="label" htmlFor="professor">Professor</label>
          <select
            id="professor"
            class="field"
            value={professorId}
            onChange={(e) => {
              const id = Number((e.target as HTMLSelectElement).value);
              setProfessorId(id);
              setHora("");
              if (data) buscarHorarios(aulaId, id, data);
            }}
          >
            <option value={0}>Qualquer professor</option>
            {professores.map((p) => (
              <option key={p.id} value={p.id}>{p.name} · {p.title}</option>
            ))}
          </select>

          <div style={{ marginTop: 16 }}>
            <label class="label" htmlFor="data">Data</label>
            <DateInput
              id="data"
              value={data}
              minISO={hojeISO()}
              onChange={(v) => {
                setData(v);
                setHora("");
                if (v.length === 10) buscarHorarios(aulaId, professorId, v);
              }}
            />
          </div>

          {carregando && <p style={{ color: "#57534C" }}>Buscando horários...</p>}
          {slots.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <p class="label">Horários livres</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {slots.map((s) => (
                  <button
                    key={s.hora}
                    class="font-mono"
                    style={{
                      height: 52, minWidth: 88, borderRadius: 12, cursor: "pointer",
                      border: hora === s.hora ? "2px solid #12663D" : "1px solid #B5AEA0",
                      background: hora === s.hora ? "#E3F1EA" : "#FAF8F4",
                      fontWeight: 600, fontSize: 15,
                    }}
                    onClick={() => {
                      setHora(s.hora);
                      if (professorId === 0 && s.professores[0]) {
                        /* professor escolhido na confirmação pelo servidor */
                      }
                    }}
                  >
                    {s.hora}
                    <span style={{ display: "block", fontSize: 11, fontWeight: 400, color: "#57534C" }}>
                      {s.vagas_restantes} {s.vagas_restantes === 1 ? "vaga" : "vagas"}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {data.length === 10 && !carregando && slots.length === 0 && (
            <p style={{ color: "#57534C" }}>Sem horário livre neste dia. Tente outra data.</p>
          )}

          <button
            class="btn-primary"
            style={{ marginTop: 20 }}
            disabled={!hora}
            onClick={() => setPasso(3)}
          >
            Continuar
          </button>
        </div>
      )}

      {passo === 3 && aula && (
        <div>
          <div class="card" style={{ marginBottom: 16 }}>
            <p style={{ margin: 0, fontWeight: 600 }}>{aula.name}{professor ? ` com ${professor.name}` : ""}</p>
            <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
              {formatDateInput(parseDateInput(data) ?? "")} às {hora} · {formatBRL(aula.price)}
            </p>
            <button
              style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, padding: "8px 0 0", cursor: "pointer" }}
              onClick={() => setPasso(2)}
            >
              Trocar o horário
            </button>
          </div>

          <label class="label" htmlFor="nome">Seu nome</label>
          <input
            id="nome"
            class="field"
            placeholder="Nome completo"
            value={nome}
            onInput={(e) => setNome((e.target as HTMLInputElement).value)}
          />

          <div style={{ marginTop: 16 }}>
            <label class="label" htmlFor="telefone">Telefone com DDD</label>
            <input
              id="telefone"
              class="field"
              inputMode="tel"
              placeholder="(00) 00000-0000"
              value={telefone}
              onInput={(e) => setTelefone(formatPhone((e.target as HTMLInputElement).value))}
            />
          </div>

          <div style={{ marginTop: 16 }}>
            <label class="label" htmlFor="obs">Observações (opcional)</label>
            <input
              id="obs"
              class="field"
              placeholder="Alguma limitação, lesão ou pedido?"
              value={observacoes}
              onInput={(e) => setObservacoes((e.target as HTMLInputElement).value)}
            />
          </div>

          <label style={{ display: "flex", gap: 10, marginTop: 20, alignItems: "flex-start", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={termo}
              onChange={(e) => setTermo((e.target as HTMLInputElement).checked)}
              style={{ width: 20, height: 20, marginTop: 2, accentColor: "#12663D" }}
            />
            <span style={{ fontSize: 14, color: "#4A4640" }}>
              Li e aceito o termo de responsabilidade: participo das aulas por minha conta e
              informo ao professor qualquer limitação de saúde antes de começar.
            </span>
          </label>

          <button class="btn-primary" style={{ marginTop: 20 }} disabled={carregando || !termo} onClick={confirmar}>
            {carregando ? "Confirmando..." : "Confirmar agendamento"}
          </button>
        </div>
      )}

      <p style={{ marginTop: 24, textAlign: "center", color: "#57534C", fontSize: 14 }}>
        <a href={homeHref} style={{ color: "#12663D" }}>Voltar para a página do estúdio</a>
      </p>
    </div>
  );
}
