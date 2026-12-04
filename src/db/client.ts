import "server-only";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";
import { env } from "@/lib/env";

// Reuse one pool across dev hot reloads; each reload would otherwise leak one.
const globalForDb = globalThis as unknown as { __pgPool?: Pool };

function pool(): Pool {
  globalForDb.__pgPool ??= new Pool({ connectionString: env().DATABASE_URL, max: 10 });
  return globalForDb.__pgPool;
}

export function db() {
  return drizzle(pool(), { schema });
}

export type Db = ReturnType<typeof db>;
