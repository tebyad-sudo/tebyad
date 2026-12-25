import { Client } from 'pg';
import { runMigrations } from '../src/db/migrate.js';

/** Recreates the test database schema from migrations before the e2e run. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgres://tebyad:tebyad@localhost:5432/tebyad_test';
  const client = new Client({ connectionString: url });
  await client.connect();
  await client.query('DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;');
  await client.end();
  await runMigrations(url);
}
