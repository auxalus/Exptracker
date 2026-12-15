/**
 * Normalizes a phone number into E.164 format using the configured default country code.
 */
export function normalizePhoneNumber(
  rawPhone: string,
  defaultCountryCode = "+91",
): string {
  const trimmed = rawPhone.trim();
  if (!trimmed) {
    throw new Error("Phone number is required.");
  }

  const sanitizedCountry = defaultCountryCode.trim().startsWith("+")
    ? defaultCountryCode.trim()
    : `+${defaultCountryCode.trim().replace(/\D/g, "")}`;
  const countryDigits = sanitizedCountry.replace(/\D/g, "");

  let cleaned = trimmed.replace(/[\s().-]/g, "");
  if (cleaned.startsWith("00")) {
    cleaned = `+${cleaned.slice(2)}`;
  }

  if (cleaned.startsWith("+")) {
    const digits = cleaned.slice(1).replace(/\D/g, "");
    if (digits.length < 7 || digits.length > 15) {
      throw new Error(`Invalid international phone number: "${rawPhone}".`);
    }
    return `+${digits}`;
  }

  const digitsOnly = cleaned.replace(/\D/g, "");
  if (!digitsOnly) {
    throw new Error(`Invalid phone number: "${rawPhone}".`);
  }

  // Strip a single trunk zero (e.g. 09876543210 -> +919876543210)
  const withoutTrunkZero =
    digitsOnly.length === 11 && digitsOnly.startsWith("0")
      ? digitsOnly.slice(1)
      : digitsOnly;

  let fullDigits: string;
  if (withoutTrunkZero.length === 10) {
    fullDigits = `${countryDigits}${withoutTrunkZero}`;
  } else if (
    countryDigits &&
    withoutTrunkZero.startsWith(countryDigits) &&
    withoutTrunkZero.length >= countryDigits.length + 7
  ) {
    fullDigits = withoutTrunkZero;
  } else if (withoutTrunkZero.length >= 7 && withoutTrunkZero.length <= 15) {
    fullDigits = `${countryDigits}${withoutTrunkZero}`;
  } else {
    throw new Error(`Invalid phone number length: "${rawPhone}".`);
  }

  if (fullDigits.length < 7 || fullDigits.length > 15) {
    throw new Error(`Invalid phone number: "${rawPhone}".`);
  }

  return `+${fullDigits}`;
}

export function isValidPhoneInput(
  rawPhone: string,
  defaultCountryCode = "+91",
): boolean {
  try {
    normalizePhoneNumber(rawPhone, defaultCountryCode);
    return true;
  } catch {
    return false;
  }
}
