import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { TEST_DATABASE_URL, TEST_DB_NAME } from "./test-env";

// Tests delete rows, so they must never touch anything but the test database.

export default async function setup() {
  const pool = new Pool({ connectionString: TEST_DATABASE_URL, max: 1 });
  try {
    const { rows } = await pool.query<{ current_database: string }>("select current_database()");
    if (rows[0].current_database !== TEST_DB_NAME) {
      throw new Error(`Refusing to run tests against database "${rows[0].current_database}"`);
    }
    await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
  } finally {
    await pool.end();
  }
}
