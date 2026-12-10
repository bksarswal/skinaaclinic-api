import { describe, it, expect } from 'vitest';
import {
  isValidIstDateString,
  isValidTimeString,
  timeToMinutes,
  formatUtcToIstDateString,
  formatUtcToIstIsoString,
  getCurrentIstDateString,
  istDateRangeToUtc,
} from '../src/utils/date.js';

describe('IST Date Utilities', () => {
  it('validates YYYY-MM-DD calendar dates strictly', () => {
    expect(isValidIstDateString('2026-12-10')).toBe(true);
    expect(isValidIstDateString('2024-02-29')).toBe(true);
    expect(isValidIstDateString('2026-02-29')).toBe(false);
    expect(isValidIstDateString('2026-04-31')).toBe(false);
    expect(isValidIstDateString('10-12-2026')).toBe(false);
  });

  it('validates HH:mm 24-hour times and converts to minutes', () => {
    expect(isValidTimeString('00:00')).toBe(true);
    expect(isValidTimeString('09:30')).toBe(true);
    expect(isValidTimeString('23:59')).toBe(true);
    expect(isValidTimeString('24:00')).toBe(false);
    expect(isValidTimeString('9:30')).toBe(false);

    expect(timeToMinutes('09:30')).toBe(570);
    expect(() => timeToMinutes('25:00')).toThrowError('Invalid time format');
  });

  it('converts UTC Date to IST YYYY-MM-DD and ISO string', () => {
    // 2026-12-10T18:45:00Z is 2026-12-11T00:15:00+05:30 in IST
    const utcDate = new Date('2026-12-10T18:45:00.000Z');
    expect(formatUtcToIstDateString(utcDate)).toBe('2026-12-11');
    expect(getCurrentIstDateString(utcDate)).toBe('2026-12-11');
    expect(formatUtcToIstIsoString(utcDate)).toBe('2026-12-11T00:15:00+05:30');
  });

  it('converts IST date range to exact UTC boundaries', () => {
    const { start, end } = istDateRangeToUtc('2026-12-10', '2026-12-10');
    expect(start.toISOString()).toBe('2026-12-09T18:30:00.000Z');
    expect(end.toISOString()).toBe('2026-12-10T18:29:59.999Z');

    expect(() => istDateRangeToUtc('2026-12-11', '2026-12-10')).toThrowError(
      'Start date cannot be after end date',
    );
  });
});
