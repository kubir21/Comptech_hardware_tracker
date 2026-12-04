// One source of truth so the config, global setup and workers all point at the
// throwaway database. Never read from the shell: a dev DATABASE_URL must not leak in.
export const TEST_DATABASE_URL = "postgres://localhost:5432/comptech_field_test";
export const TEST_DB_NAME = "comptech_field_test";
