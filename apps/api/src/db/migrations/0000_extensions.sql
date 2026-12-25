-- Extensions required by the schema (architecture row 10).
-- pgvector: RAG chunk embeddings. pg_trgm: fuzzy Persian title search.
CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;
