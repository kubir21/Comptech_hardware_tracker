import { describe, expect, it } from "vitest";
import { dummyHash, hashPassword, verifyPassword } from "@/lib/auth/password";
import { clearLoginFailures, isLoginBlocked, recordLoginFailure } from "@/lib/auth/rate-limit";

describe("password hashing", () => {
  it("verifies the right password and rejects others", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(await verifyPassword("correct horse battery", hash)).toBe(true);
    expect(await verifyPassword("wrong", hash)).toBe(false);
  });

  it("uses a fresh salt each time", async () => {
    expect(await hashPassword("same")).not.toBe(await hashPassword("same"));
  });

  it("rejects malformed stored values instead of throwing", async () => {
    expect(await verifyPassword("x", "")).toBe(false);
    expect(await verifyPassword("x", "bcrypt$1$2")).toBe(false);
  });

  it("the dummy hash is a valid hash that matches nothing realistic", async () => {
    expect(await verifyPassword("anything", await dummyHash())).toBe(false);
  });
});

describe("login rate limit", () => {
  it("blocks after 5 failures in the window and expires after 15 minutes", () => {
    const key = "phone:+910000000001";
    const t0 = 1_000_000;
    for (let i = 0; i < 4; i++) recordLoginFailure(key, t0 + i);
    expect(isLoginBlocked(key, t0 + 10)).toBe(false);
    recordLoginFailure(key, t0 + 5);
    expect(isLoginBlocked(key, t0 + 10)).toBe(true);
    expect(isLoginBlocked(key, t0 + 15 * 60 * 1000 + 10)).toBe(false);
  });

  it("clears on success", () => {
    const key = "phone:+910000000002";
    for (let i = 0; i < 5; i++) recordLoginFailure(key, 1);
    clearLoginFailures(key);
    expect(isLoginBlocked(key, 2)).toBe(false);
  });
});
