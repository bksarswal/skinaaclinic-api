import { z } from 'zod';
import { TryError } from './error.js';

const INDIAN_MOBILE_10_DIGITS = /^[6-9]\d{9}$/;
const INDIAN_MOBILE_WITH_ZERO = /^0([6-9]\d{9})$/;
const INDIAN_MOBILE_WITH_COUNTRY = /^\+?91([6-9]\d{9})$/;

/**
 * Normalizes an Indian mobile number to +91XXXXXXXXXX format.
 * Throws a 400 TryError with code INVALID_PHONE if the number is invalid.
 */
export function normalizePhone(raw: string): string {
  const cleaned = raw.trim().replace(/[\s()-]/g, '');

  if (INDIAN_MOBILE_10_DIGITS.test(cleaned)) {
    return `+91${cleaned}`;
  }

  const zeroMatch = INDIAN_MOBILE_WITH_ZERO.exec(cleaned);
  if (zeroMatch?.[1]) {
    return `+91${zeroMatch[1]}`;
  }

  const countryMatch = INDIAN_MOBILE_WITH_COUNTRY.exec(cleaned);
  if (countryMatch?.[1]) {
    return `+91${countryMatch[1]}`;
  }

  throw TryError('Invalid Indian mobile number', 400, 'INVALID_PHONE');
}

/**
 * Checks whether a string can be normalized as a valid Indian mobile number.
 */
export function isValidIndianPhone(raw: string): boolean {
  const cleaned = raw.trim().replace(/[\s()-]/g, '');
  return (
    INDIAN_MOBILE_10_DIGITS.test(cleaned) ||
    INDIAN_MOBILE_WITH_ZERO.test(cleaned) ||
    INDIAN_MOBILE_WITH_COUNTRY.test(cleaned)
  );
}

export const indianPhoneSchema = z
  .string()
  .trim()
  .refine(isValidIndianPhone, 'Invalid Indian mobile number')
  .transform((val) => normalizePhone(val));
