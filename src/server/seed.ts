/**
 * Seed do piloto estúdio — dados de exemplo em PT-BR, sem dado real.
 *
 * Professores, aulas com capacidade, produtos e pacotes de exemplo. O
 * seed só insere quando a tabela está vazia no D1 inteiro (piloto) ou
 * quando o tenant novo não tem professores (seedTenant, cadastro).
 * Sample data must never fail a request; retry on the next one.
 */
import { get, query, run } from "./db.ts";

 /** [id, name, email, title, color, comissao_percent] */
const PROFESSORES: ReadonlyArray<readonly [number, string, string, string, string, number]> = [
  [1, "Camila Duarte", "", "Yoga", "#12663D", 30],
  [2, "Rafael Monteiro", "", "Pilates", "#0D4F2F", 30],
  [3, "Beatriz Lima", "", "Funcional", "#78440A", 25],
  [4, "Thiago Santos", "", "Alongamento", "#57534C", 25],
];

/** [id, name, description, duration, price, capacidade, color, category] */
const AULAS: ReadonlyArray<readonly [number, string, string, string, number, number, number, string, string]> = [
  [1, "Yoga Flow", "Aula de yoga com foco em respiração e mobilidade.", 60, 45, 15, "#12663D", "yoga"],
  [2, "Pilates Reformer", "Pilates no reformer, força e postura.", 50, 60, 8, "#0D4F2F", "pilates"],
  [3, "Pilates Mat", "Pilates no solo, sem aparelho.", 50, 40, 12, "#0D4F2F", "pilates"],
  [4, "Funcional", "Treino funcional em circuito, para todos os níveis.", 45, 35, 16, "#78440A", "funcional"],
  [5, "Alongamento", "Alongamento guiado para flexibilidade e recuperação.", 40, 30, 15, "#57534C", "alongamento"],
  [6, "Yoga Restaurativo", "Yoga suave, para relaxar e dormir melhor.", 60, 45, 12, "#12663D", "yoga"],
  [7, "HIIT Leve", "Intervalado de baixo impacto, condicionamento.", 30, 35, 14, "#8B1D1D", "funcional"],
  [8, "Meditação Guiada", "Respiração e meditação para começar o dia.", 30, 25, 20, "#12663D", "yoga"],
];

/** [id, name, email, phone] */
const ALUNOS: ReadonlyArray<readonly [number, string, string, string]> = [
  [1, "Ana Souza", "", "(81) 99911-2233"],
  [2, "Bruno Almeida", "", "(81) 98822-3344"],
  [3, "Carla Mendes", "", "(81) 97733-4455"],
  [4, "Diego Ferreira", "", "(81) 96644-5566"],
];

/** [id, name, brand, category, price, cost, stock] */
const PRODUTOS: ReadonlyArray<readonly [number, string, string, string, number, number, number]> = [
  [1, "Tapete de yoga", "Estúdio", "acessório", 89.9, 45, 12],
  [2, "Garrafa térmica 750ml", "Estúdio", "acessório", 59.9, 28, 20],
  [3, "Meia antiderrapante", "Estúdio", "vestuário", 34.9, 15, 30],
  [4, "Faixa elástica", "Estúdio", "acessório", 24.9, 10, 25],
  [5, "Bloco de yoga", "Estúdio", "acessório", 39.9, 18, 15],
];

/** [id, nome, aulas_inclusas, preco, validade_dias, ativo] */
const PACOTES: ReadonlyArray<readonly [number, string, number, number, number, number]> = [
  [1, "Pacote 4 aulas", 4, 140, 30, 1],
  [2, "Pacote 8 aulas", 8, 260, 30, 1],
  [3, "Pacote 12 aulas", 12, 360, 30, 1],
  [4, "Pacote 20 aulas", 20, 540, 60, 1],
];

async function seedIfEmpty(
  table: string,
  cols: string[],
  rows: ReadonlyArray<readonly unknown[]>,
): Promise<void> {
  const row = await get<{ count: number }>(`SELECT COUNT(*) as count FROM ${table}`);
  if ((row?.count ?? 0) > 0) return;
  const placeholders = cols.map(() => "?").join(", ");
  for (const values of rows) {
    await run(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${placeholders})`, [...values]);
  }
}

export async function ensureSeeded(): Promise<void> {
  try {
    // Migração leve: bancos D1 antigos sem a coluna ativo nas aulas.
    await run("ALTER TABLE aulas ADD COLUMN ativo INTEGER NOT NULL DEFAULT 1").catch(() => null);
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('booking_counter', '0')");
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('booking_prefix', 'AGD')");
    await seedIfEmpty("professores", ["id", "name", "email", "title", "color", "comissao_percent"], PROFESSORES);
    await seedIfEmpty(
      "aulas",
      ["id", "name", "description", "duration", "price", "capacidade", "color", "category", "ativo"],
      AULAS.map((row) => [...row, 1] as const),
    );
    await seedIfEmpty("alunos", ["id", "name", "email", "phone"], ALUNOS);
    await seedIfEmpty("produtos", ["id", "name", "brand", "category", "price", "cost", "stock"], PRODUTOS);
    await seedIfEmpty("pacotes", ["id", "nome", "aulas_inclusas", "preco", "validade_dias", "ativo"], PACOTES);
  } catch {
    // Sample data must never fail a request; retry on the next one.
  }
}

/**
 * Seed de um tenant novo (cadastro): os mesmos professores, aulas,
 * produtos e pacotes de exemplo do piloto, com o tenant_id do novo tenant
 * e ids próprios (autoincremento). Idempotente: se o tenant já tem
 * professores, não faz nada.
 */
export async function seedTenant(tenant: string, nomeEstudio = ""): Promise<void> {
  const existing = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM professores WHERE tenant_id = ?", [tenant],
  );
  if ((existing?.count ?? 0) > 0) return;
  for (const [, name, email, title, color, comissao] of PROFESSORES) {
    await run(
      "INSERT INTO professores (tenant_id, name, email, title, color, comissao_percent) VALUES (?, ?, ?, ?, ?, ?)",
      [tenant, name, email, title, color, comissao],
    );
  }
  for (const [, name, description, duration, price, capacidade, color, category] of AULAS) {
    await run(
      "INSERT INTO aulas (tenant_id, name, description, duration, price, capacidade, color, category, ativo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)",
      [tenant, name, description, duration, price, capacidade, color, category],
    );
  }
  for (const [, name, brand, category, price, cost, stock] of PRODUTOS) {
    await run(
      "INSERT INTO produtos (tenant_id, name, brand, category, price, cost, stock) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [tenant, name, brand, category, price, cost, stock],
    );
  }
  for (const [, nome, aulasInclusas, preco, validadeDias, ativo] of PACOTES) {
    await run(
      "INSERT INTO pacotes (tenant_id, nome, aulas_inclusas, preco, validade_dias, ativo) VALUES (?, ?, ?, ?, ?, ?)",
      [tenant, nome, aulasInclusas, preco, validadeDias, ativo],
    );
  }
  await run(
    "INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES (?, ?, '')",
    [tenant, nomeEstudio],
  );
  if (nomeEstudio) {
    await run(
      "UPDATE tenants SET nome = ? WHERE tenant_id = ? AND (nome IS NULL OR nome = '')",
      [nomeEstudio, tenant],
    ).catch(() => null);
  }
}

export async function listProfessores(tenant: string): Promise<unknown[]> {
  return query("SELECT * FROM professores WHERE tenant_id = ? ORDER BY name", [tenant]);
}
