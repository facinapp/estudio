-- Aulas podem ser desativadas sem apagar o histórico de agendamentos.
ALTER TABLE aulas ADD COLUMN ativo INTEGER NOT NULL DEFAULT 1;
