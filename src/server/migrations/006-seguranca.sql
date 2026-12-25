-- Segurança antes da venda no thelinkpays (24/12/2026).
--
-- Para bancos NOVOS, schema.sql já cria tudo. Para bancos EXISTENTES
-- (staging/produção): wrangler d1 execute db-estudio --remote --file=src/server/migrations/006-seguranca.sql
--
-- O que muda:
--  - Pix por estúdio (antes vinha de FACIN_PIX_* do Worker, igual para todos
--    os estúdios). O tenant piloto `default` continua com o Pix do Worker até
--    cadastrar o próprio; os outros estúdios cadastram o deles em Ajustes.
--  - Troca de endereço registrada (só uma vez, antes do plano pago).
--  - Tabela de tentativas para o limite de login, PIN, cadastro e rotas públicas.
--  - Linha em `tenants` para estúdios antigos que não tinham (fim do arquivo).
ALTER TABLE configuracoes ADD COLUMN pix_chave TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_nome TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_cidade TEXT NOT NULL DEFAULT '';
ALTER TABLE tenants ADD COLUMN slug_trocado_em TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS tentativas_login (
  chave TEXT PRIMARY KEY,
  tentativas INTEGER NOT NULL DEFAULT 0,
  janela_inicio INTEGER NOT NULL DEFAULT 0,
  bloqueado_ate INTEGER NOT NULL DEFAULT 0
);

-- Estúdios antigos sem linha em `tenants` (criados pelo setup de PIN aberto
-- ou pelo modo piloto, antes do cadastro): ganham a linha agora, para que
-- nenhum cadastro ou troca de endereço pegue o endereço deles. O código novo
-- também confere todas as tabelas, mas a linha deixa o estado explícito.
-- Antes, conferir quantos são (só leitura):
--   SELECT tenant_id FROM owner_auth WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp)
  SELECT tenant_id, '', '' FROM owner_auth WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp)
  SELECT tenant_id, '', '' FROM tenant_contas WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp)
  SELECT tenant_id, '', '' FROM configuracoes WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp)
  SELECT DISTINCT tenant_id, '', '' FROM alunos WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp)
  SELECT DISTINCT tenant_id, '', '' FROM agendamentos WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
-- Também quem só tem professores ou aulas cadastrados (modo aberto antigo) e
-- quem só tem o plano pago. Plano grátis sozinho NÃO: a vitrine antiga criava
-- essa linha para qualquer ?tenant= aberto, e isso não é um estúdio.
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp)
  SELECT DISTINCT tenant_id, '', '' FROM professores WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp)
  SELECT DISTINCT tenant_id, '', '' FROM aulas WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp)
  SELECT tenant_id, '', '' FROM tenant_plano WHERE plano = 'pago' AND tenant_id NOT IN (SELECT tenant_id FROM tenants);
