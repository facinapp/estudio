/**
 * Acesso ao banco — adaptador mínimo sobre o D1.
 *
 * O Worker usa o binding D1 (`env.DB`); os testes usam um adaptador
 * SQLite em memória (`src/server/test-db.ts`) com a MESMA interface, de
 * forma que as rotas rodam de verdade nos testes — schema, seed,
 * anti-conflito, estoque e caixa incluídos.
 *
 * Toda query de negócio passa por aqui, sempre com `tenant_id = ?`.
 */

export interface DbRunResult {
  lastInsertRowid?: number | bigint;
  changes?: number;
}

export interface Database {
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
  run(sql: string, params?: unknown[]): Promise<DbRunResult>;
  exec(sql: string): Promise<void>;
  /** Várias instruções numa transação só: ou todas valem, ou nenhuma. */
  batch?(stmts: Array<{ sql: string; params?: unknown[] }>): Promise<void>;
}

let current: Database | null = null;

export function bindDatabase(db: Database): void {
  current = db;
}

export function db(): Database {
  if (!current) throw new Error("banco não ligado (bindDatabase)");
  return current;
}

export async function query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  return db().all<T>(sql, params);
}

export async function get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
  return db().get<T>(sql, params);
}

export async function run(sql: string, params: unknown[] = []): Promise<DbRunResult> {
  return db().run(sql, params);
}

/**
 * Roda as instruções numa transação só (D1 `batch`). Se o banco ligado não
 * souber fazer transação, roda uma a uma.
 */
export async function batch(stmts: Array<{ sql: string; params?: unknown[] }>): Promise<void> {
  const banco = db();
  if (banco.batch) return banco.batch(stmts);
  for (const s of stmts) await banco.run(s.sql, s.params ?? []);
}

/** Adaptador D1 (Cloudflare Workers). */
export function d1Database(d1: D1Database): Database {
  return {
    async all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
      const res = await d1.prepare(sql).bind(...params).all<T>();
      return res.results ?? [];
    },
    async get<T>(sql: string, params: unknown[] = []): Promise<T | null> {
      const res = await d1.prepare(sql).bind(...params).first<T>();
      return res ?? null;
    },
    async run(sql: string, params: unknown[] = []): Promise<DbRunResult> {
      const res = await d1.prepare(sql).bind(...params).run();
      return { lastInsertRowid: res.meta?.last_row_id, changes: res.meta?.changes };
    },
    async exec(sql: string): Promise<void> {
      await d1.exec(sql);
    },
    async batch(stmts: Array<{ sql: string; params?: unknown[] }>): Promise<void> {
      await d1.batch(stmts.map((s) => d1.prepare(s.sql).bind(...(s.params ?? []))));
    },
  };
}

/** Fragmento `alias.tenant_id = ?` para compor o WHERE com o tenant do pedido. */
export function tenantClause(alias: string): string {
  return `${alias}.tenant_id = ?`;
}
