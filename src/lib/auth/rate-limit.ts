/**
 * In-memory login throttle. Valid only because exactly one app process runs
 * (see AGENTS.md); move to Postgres if that ever changes.
 */
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 5;

const failures = new Map<string, number[]>();

function recent(key: string, now: number): number[] {
  const list = (failures.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (list.length) failures.set(key, list);
  else failures.delete(key);
  return list;
}

export function isLoginBlocked(key: string, now = Date.now()): boolean {
  return recent(key, now).length >= MAX_FAILURES;
}

export function recordLoginFailure(key: string, now = Date.now()): void {
  const list = recent(key, now);
  list.push(now);
  failures.set(key, list);
}

export function clearLoginFailures(key: string): void {
  failures.delete(key);
}
