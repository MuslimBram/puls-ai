/**
 * Turns what a person types into a dialable E.164 number (+355691234567).
 *
 * - "+355 69 123 4567" and "00355 69 123 4567" -> "+355691234567"
 * - "069 123 4567" (national format, leading 0) -> the default country code is added
 * - anything else is returned cleaned but without guessing, so the caller can reject it
 */
export const DEFAULT_CALLING_CODE = "355";

const E164 = /^\+[1-9]\d{7,14}$/;

export function normalizePhoneNumber(input: string, defaultCallingCode: string = DEFAULT_CALLING_CODE): string {
  const trimmed = (input ?? "").trim();
  if (!trimmed) return "";
  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return "";
  if (hasPlus) return `+${digits}`;
  if (digits.startsWith("00")) return `+${digits.slice(2)}`;
  if (digits.startsWith("0")) return `+${defaultCallingCode}${digits.slice(1)}`;
  return digits;
}

export function isE164(value: string): boolean {
  return E164.test(value);
}

export const PHONE_FORMAT_HINT = "Enter the number with the country code, e.g. +355 69 123 4567";
