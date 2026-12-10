import { describe, it, expect } from 'vitest';
import {
  normalizePhone,
  isValidIndianPhone,
  indianPhoneSchema,
} from '../src/utils/phone.js';

describe('Phone Utilities', () => {
  it('normalizes valid 10-digit, 0-prefixed, 91-prefixed, and +91 numbers', () => {
    expect(normalizePhone('9876543210')).toBe('+919876543210');
    expect(normalizePhone('09876543210')).toBe('+919876543210');
    expect(normalizePhone('919876543210')).toBe('+919876543210');
    expect(normalizePhone('+919876543210')).toBe('+919876543210');
    expect(normalizePhone(' +91 98765-43210 ')).toBe('+919876543210');
    expect(normalizePhone('+91 (98765) 43210')).toBe('+919876543210');
  });

  it('rejects invalid phone numbers', () => {
    expect(isValidIndianPhone('1234567890')).toBe(false);
    expect(isValidIndianPhone('987654321')).toBe(false);
    expect(isValidIndianPhone('+19876543210')).toBe(false);
    expect(() => normalizePhone('5123456789')).toThrowError('Invalid Indian mobile number');
  });

  it('indianPhoneSchema validates and normalizes via Zod', () => {
    expect(indianPhoneSchema.parse('98765 43210')).toBe('+919876543210');
    expect(indianPhoneSchema.safeParse('12345').success).toBe(false);
  });
});
