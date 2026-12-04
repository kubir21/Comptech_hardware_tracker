/**
 * Phone handling. Numbers are stored in E.164 so the login lookup, the
 * WhatsApp recipient and duplicate checks all agree on one spelling.
 * Bare Indian mobiles (10 digits starting 6-9) get +91; anything else must
 * carry an explicit country code.
 */
export function normalizePhone(input: string): string | null {
  const trimmed = input.trim();
  const hasPlus = trimmed.startsWith("+");
  let digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;

  if (hasPlus) {
    return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  }
  if (digits.startsWith("00")) {
    digits = digits.slice(2);
    return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  }
  if (digits.length === 10 && /^[6-9]/.test(digits)) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith("0") && /^[6-9]/.test(digits[1])) {
    return `+91${digits.slice(1)}`;
  }
  if (digits.length === 12 && digits.startsWith("91") && /^[6-9]/.test(digits[2])) {
    return `+${digits}`;
  }
  return null;
}

/** Full JID so wacli never resolves the target by contact name. */
export function toWhatsappJid(e164: string): string {
  return `${e164.replace(/\D/g, "")}@s.whatsapp.net`;
}
