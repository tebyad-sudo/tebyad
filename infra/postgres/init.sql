-- Runs once when the Postgres volume is created. Migrations also create these.
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
