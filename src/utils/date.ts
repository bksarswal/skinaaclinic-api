import { z } from 'zod';
import { TryError } from './error.js';

const IST_OFFSET_MINUTES = 330;
const IST_OFFSET_MS = IST_OFFSET_MINUTES * 60 * 1000;
const IST_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_24H_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * Validates an IST calendar date string in YYYY-MM-DD format.
 */
export function isValidIstDateString(value: string): boolean {
  if (!IST_DATE_REGEX.test(value)) {
    return false;
  }

  const parts = value.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

/**
 * Validates a 24-hour time string in HH:mm format.
 */
export function isValidTimeString(value: string): boolean {
  return TIME_24H_REGEX.test(value);
}

/**
 * Converts a validated HH:mm string to minutes since 00:00.
 */
export function timeToMinutes(time: string): number {
  if (!isValidTimeString(time)) {
    throw TryError('Invalid time format, expected HH:mm', 400, 'INVALID_TIME');
  }

  const parts = time.split(':');
  const hours = Number(parts[0]);
  const minutes = Number(parts[1]);
  return hours * 60 + minutes;
}

/**
 * Formats a UTC Date as an IST YYYY-MM-DD calendar date string.
 */
export function formatUtcToIstDateString(date: Date): string {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = pad2(ist.getUTCMonth() + 1);
  const day = pad2(ist.getUTCDate());
  return `${year}-${month}-${day}`;
}

/**
 * Returns the current IST calendar date string in YYYY-MM-DD format.
 */
export function getCurrentIstDateString(now: Date = new Date()): string {
  return formatUtcToIstDateString(now);
}

/**
 * Formats a UTC Date as an ISO-8601 string in IST (+05:30).
 */
export function formatUtcToIstIsoString(date: Date): string {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const datePart = formatUtcToIstDateString(date);
  const hours = pad2(ist.getUTCHours());
  const minutes = pad2(ist.getUTCMinutes());
  const seconds = pad2(ist.getUTCSeconds());
  return `${datePart}T${hours}:${minutes}:${seconds}+05:30`;
}

/**
 * Converts an inclusive IST date range (YYYY-MM-DD) into UTC start and end Date boundaries.
 */
export function istDateRangeToUtc(
  startDate: string,
  endDate: string = startDate,
): { start: Date; end: Date } {
  if (!isValidIstDateString(startDate) || !isValidIstDateString(endDate)) {
    throw TryError('Invalid date format, expected YYYY-MM-DD', 400, 'INVALID_DATE');
  }

  const startParts = startDate.split('-').map(Number);
  const endParts = endDate.split('-').map(Number);

  const startUtcMs =
    Date.UTC(startParts[0]!, startParts[1]! - 1, startParts[2]!, 0, 0, 0, 0) - IST_OFFSET_MS;
  const endUtcMs =
    Date.UTC(endParts[0]!, endParts[1]! - 1, endParts[2]!, 23, 59, 59, 999) - IST_OFFSET_MS;

  const start = new Date(startUtcMs);
  const end = new Date(endUtcMs);

  if (start > end) {
    throw TryError('Start date cannot be after end date', 400, 'INVALID_DATE_RANGE');
  }

  return { start, end };
}

export const istDateStringSchema = z
  .string()
  .trim()
  .refine(isValidIstDateString, 'Invalid date format, expected YYYY-MM-DD');

export const timeStringSchema = z
  .string()
  .trim()
  .refine(isValidTimeString, 'Invalid time format, expected HH:mm');
