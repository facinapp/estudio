/** Seletor de data em PT-BR — calendário próprio (sem type=date nativo MM/DD). */
import { useEffect, useRef, useState } from "preact/hooks";

const MESES = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
];
const DIAS = ["D", "S", "T", "Q", "Q", "S", "S"];

function formatDate(value: string): string {
  const d = value.replace(/\D/g, "").slice(0, 8);
  if (d.length === 0) return "";
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}

/** "DD/MM/AAAA" -> "AAAA-MM-DD", ou null. */
export function parseDateInput(value: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || year < 1900 || year > 2100) return null;
  const daysInMonth = new Date(year, month, 0).getDate();
  if (day > daysInMonth) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** "AAAA-MM-DD" -> "DD/MM/AAAA". */
export function formatDateInput(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}

export function DateInput(props: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  minISO?: string;
}) {
  const [text, setText] = useState(props.value);
  const [aberto, setAberto] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => { setText(props.value); }, [props.value]);

  useEffect(() => {
    if (!aberto) return;
    const onDoc = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setAberto(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [aberto]);

  const selectedISO = parseDateInput(text);
  const base = selectedISO
    ? new Date(Number(selectedISO.slice(0, 4)), Number(selectedISO.slice(5, 7)) - 1, 1)
    : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const [cursor, setCursor] = useState({ y: base.getFullYear(), m: base.getMonth() });

  useEffect(() => {
    if (aberto) {
      const iso = parseDateInput(text);
      if (iso) setCursor({ y: Number(iso.slice(0, 4)), m: Number(iso.slice(5, 7)) - 1 });
      else setCursor({ y: new Date().getFullYear(), m: new Date().getMonth() });
    }
  }, [aberto]);

  function escolher(day: number) {
    const iso = `${cursor.y}-${String(cursor.m + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    if (props.minISO && iso < props.minISO) return;
    const br = formatDateInput(iso);
    setText(br);
    props.onChange(br);
    setAberto(false);
  }

  const firstWeekday = new Date(cursor.y, cursor.m, 1).getDay();
  const total = daysInMonth(cursor.y, cursor.m);
  const cells: Array<number | null> = [];
  for (let i = 0; i < firstWeekday; i++) cells.push(null);
  for (let d = 1; d <= total; d++) cells.push(d);

  return (
    <div ref={root} style={{ position: "relative" }}>
      <div style={{ display: "flex", gap: 8 }}>
        <input
          id={props.id}
          class="field"
          inputMode="numeric"
          placeholder={props.placeholder ?? "DD/MM/AAAA"}
          value={text}
          onInput={(e) => {
            const v = formatDate((e.target as HTMLInputElement).value);
            setText(v);
            if (v.length === 10) props.onChange(v);
          }}
          onFocus={() => setAberto(true)}
          style={{ flex: 1 }}
        />
        <button
          type="button"
          class="btn-secondary"
          style={{ width: 52, height: 52, flexShrink: 0, padding: 0 }}
          aria-label="Abrir calendário"
          onClick={() => setAberto((v) => !v)}
        >
          ▾
        </button>
      </div>
      {aberto && (
        <div
          class="card"
          style={{
            position: "absolute", zIndex: 40, left: 0, right: 0, marginTop: 8,
            padding: 12, boxShadow: "0 8px 24px rgba(24,23,21,0.12)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <button
              type="button"
              class="btn-secondary"
              style={{ width: 40, height: 40, padding: 0 }}
              onClick={() => setCursor((c) => c.m === 0 ? { y: c.y - 1, m: 11 } : { y: c.y, m: c.m - 1 })}
            >
              ‹
            </button>
            <p style={{ margin: 0, fontWeight: 700 }}>{MESES[cursor.m]} {cursor.y}</p>
            <button
              type="button"
              class="btn-secondary"
              style={{ width: 40, height: 40, padding: 0 }}
              onClick={() => setCursor((c) => c.m === 11 ? { y: c.y + 1, m: 0 } : { y: c.y, m: c.m + 1 })}
            >
              ›
            </button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4, marginBottom: 4 }}>
            {DIAS.map((d, i) => (
              <span key={i} style={{ textAlign: "center", fontSize: 12, color: "#57534C", fontWeight: 600 }}>{d}</span>
            ))}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4 }}>
            {cells.map((day, i) => {
              if (day === null) return <span key={`e-${i}`} />;
              const iso = `${cursor.y}-${String(cursor.m + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
              const disabled = Boolean(props.minISO && iso < props.minISO);
              const selected = selectedISO === iso;
              return (
                <button
                  key={iso}
                  type="button"
                  disabled={disabled}
                  onClick={() => escolher(day)}
                  style={{
                    height: 40, borderRadius: 10, border: selected ? "2px solid #12663D" : "1px solid transparent",
                    background: selected ? "#E3F1EA" : "transparent",
                    color: disabled ? "#B5AEA0" : "#181715",
                    fontWeight: selected ? 700 : 500, cursor: disabled ? "default" : "pointer",
                  }}
                >
                  {day}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
