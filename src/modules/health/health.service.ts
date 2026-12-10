import mongoose from 'mongoose';
import { TryError } from '../../utils/error.js';
import type { z } from 'zod';
import type { healthDataSchema } from './health.validation.js';

const DB_CONNECTION_STATES: Record<number, string> = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

/**
 * Checks database connectivity and returns service health data.
 * Throws a 503 TryError with code SERVICE_UNAVAILABLE if the database is not connected.
 */
export function getHealth(): z.infer<typeof healthDataSchema> {
  const readyState = mongoose.connection.readyState;
  const isDbConnected = readyState === 1;
  const dbState = DB_CONNECTION_STATES[readyState] ?? 'unknown';

  const healthData: z.infer<typeof healthDataSchema> = {
    status: isDbConnected ? 'healthy' : 'unhealthy',
    uptime: process.uptime(),
    db: dbState,
  };

  if (!isDbConnected) {
    throw TryError('Database is not connected', 503, 'SERVICE_UNAVAILABLE', healthData);
  }

  return healthData;
}
