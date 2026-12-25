/**
 * Identificadores de agendamento — `AGD-N-XXXXXX` (AGD-12-K7Q2MX, ...).
 *
 * O `N` é sequencial (o dono acha a aula pelo número); o final tem 6
 * caracteres aleatórios (30 bits, sem 0/O/1/I). É esse código que o aluno
 * usa, junto com o telefone, para ver, cancelar ou remarcar pela agenda
 * pública: só o número seria adivinhável (quem marca uma aula vê o último
 * número e chuta os anteriores). Códigos antigos (`AGD-N`, sem o final)
 * continuam no painel, mas a rota pública não aceita (`codigoPublicoValido`).
 *
 * O número vem de um contador ÚNICO do D1 (`_meta.booking_counter`),
 * incrementado numa instrução só (UPDATE ... RETURNING), sem corrida entre
 * dois pedidos. Antes era SELECT e depois gravação: dois agendamentos ao
 * mesmo tempo pegavam o mesmo número e um deles falhava com erro 500.
 *
 * Na primeira chamada de cada isolate, o contador é alinhado ao maior número
 * já usado, para nunca repetir um identificador emitido antes.
 */
import { get, run } from "../db.ts";

let alinhado = false;

const ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODIGO_PUBLICO_RE = /^[A-Z0-9]{1,12}-\d{1,12}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;

/** 6 caracteres aleatórios do ALFABETO (32 símbolos: 5 bits cada, 30 bits). */
export function sufixoAleatorio(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => ALFABETO[b & 31]).join("");
}

/** O código tem o formato novo (com o final aleatório)? Só esse vale na rota pública. */
export function codigoPublicoValido(codigo: string): boolean {
  return CODIGO_PUBLICO_RE.test(codigo);
}

async function alinharContador(): Promise<void> {
  await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('booking_counter', '0')");
  const maior = await get<{ n: number | null }>(
    "SELECT MAX(CAST(SUBSTR(identifier, INSTR(identifier, '-') + 1) AS INTEGER)) as n FROM agendamentos",
  );
  const n = Number(maior?.n ?? 0);
  if (Number.isFinite(n) && n > 0) {
    await run(
      "UPDATE _meta SET value = CAST(? AS TEXT) WHERE key = 'booking_counter' AND CAST(value AS INTEGER) < ?",
      [n, n],
    );
  }
  alinhado = true;
}

/** Próximo identificador de agendamento (único no D1 inteiro). */
export async function nextBookingIdentifier(): Promise<string> {
  if (!alinhado) await alinharContador();
  const row = await get<{ value: string }>(
    "UPDATE _meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = 'booking_counter' RETURNING value",
  );
  const next = parseInt(row?.value ?? "", 10);
  if (!Number.isFinite(next)) throw new Error("Contador de agendamentos indisponível.");
  const prefix = await get<{ value: string }>("SELECT value FROM _meta WHERE key = 'booking_prefix'");
  return `${prefix?.value || "AGD"}-${next}-${sufixoAleatorio()}`;
}
