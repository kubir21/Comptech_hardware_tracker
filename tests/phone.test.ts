import { describe, expect, it } from "vitest";
import { normalizePhone, toWhatsappJid } from "@/lib/phone";

describe("normalizePhone", () => {
  it.each([
    ["9876543210", "+919876543210"],
    ["98765 43210", "+919876543210"],
    ["098765-43210", "+919876543210"],
    ["919876543210", "+919876543210"],
    ["+91 98765 43210", "+919876543210"],
    ["+14155550123", "+14155550123"],
    ["0014155550123", "+14155550123"],
  ])("accepts %s", (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it.each(["", "abc", "12345", "5876543210", "+123", "98765432101234567"])("rejects %s", (input) => {
    expect(normalizePhone(input)).toBeNull();
  });

  it("builds a full JID so wacli never resolves by contact name", () => {
    expect(toWhatsappJid("+919876543210")).toBe("919876543210@s.whatsapp.net");
  });
});
