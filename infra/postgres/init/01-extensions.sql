-- Runs once, when the Postgres volume is first created.
-- pgvector: embeddings for RAG + web passages (Phase 3/4).
CREATE EXTENSION IF NOT EXISTS vector;
-- gen_random_uuid() is built into PG13+, so no pgcrypto needed.
