import { describe, expect, it } from "vitest";
import { decryptMessage, encryptMessage } from "@/lib/outbox-crypto";

describe("outbox encryption", () => {
  it("round-trips and never contains the plaintext", () => {
    const stored = encryptMessage("code is 4821");
    expect(stored.startsWith("v1.")).toBe(true);
    expect(stored).not.toContain("4821");
    expect(decryptMessage(stored)).toBe("code is 4821");
  });

  it("uses a fresh IV each time", () => {
    expect(encryptMessage("same")).not.toBe(encryptMessage("same"));
  });

  it("detects tampering and malformed values", () => {
    const [v, iv, tag, ct] = encryptMessage("secret").split(".");
    const flipped = Buffer.from(ct, "base64url");
    flipped[0] ^= 1;
    expect(() => decryptMessage([v, iv, tag, flipped.toString("base64url")].join("."))).toThrow();
    expect(() => decryptMessage("v2.a.b.c")).toThrow();
    expect(() => decryptMessage("plain text")).toThrow();
  });
});
