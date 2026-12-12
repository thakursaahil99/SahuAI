import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type * as schema from "./schema";

/**
 * Driver-neutral Drizzle handle. Production uses postgres.js; tests use PGlite
 * (real Postgres compiled to WASM, in-process). Repository code takes a `Db`
 * so the same functions run against both.
 */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
