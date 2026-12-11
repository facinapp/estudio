-- Camada de plano do estúdio: plano por tenant (grátis ou pago, ativação
-- manual) e uso mensal de alunos ativos.
--
-- Para bancos NOVOS, schema.sql já cria tudo. Para bancos EXISTENTES
-- (staging/produção): wrangler d1 execute db-estudio --remote --file=src/server/migrations/005-plano.sql
CREATE TABLE IF NOT EXISTS tenant_plano (
  tenant_id TEXT PRIMARY KEY,
  plano TEXT NOT NULL DEFAULT 'gratis',
  ativado_em TEXT NOT NULL DEFAULT '',
  origem TEXT NOT NULL DEFAULT 'manual',
  observacao TEXT NOT NULL DEFAULT '',
  carencia_mes TEXT NOT NULL DEFAULT '',
  carencia_inicio TEXT NOT NULL DEFAULT '',
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS uso_mensal (
  tenant_id TEXT NOT NULL,
  mes TEXT NOT NULL,
  aluno_id INTEGER NOT NULL,
  agendamento_id INTEGER NOT NULL DEFAULT 0,
  contado_em TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (tenant_id, mes, aluno_id)
);
