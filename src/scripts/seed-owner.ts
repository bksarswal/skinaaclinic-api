import path from 'node:path';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';
import { connectDB, disconnectDB } from '../config/db.js';
import * as StaffService from '../modules/staff/staff.service.js';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '../modules/staff/staff.types.js';
import { logger } from '../utils/logger.js';
import { indianPhoneSchema } from '../utils/phone.js';

dotenv.config({ quiet: true });

export const seedOwnerEnvSchema = z.object({
  SEED_OWNER_NAME: z.string().trim().min(1, 'SEED_OWNER_NAME is required').max(120),
  SEED_OWNER_EMAIL: z.string().trim().email('SEED_OWNER_EMAIL must be a valid email'),
  SEED_OWNER_PHONE: indianPhoneSchema,
  SEED_OWNER_PASSWORD: z
    .string()
    .min(PASSWORD_MIN_LENGTH, `SEED_OWNER_PASSWORD must be at least ${PASSWORD_MIN_LENGTH} characters`)
    .max(PASSWORD_MAX_LENGTH, `SEED_OWNER_PASSWORD must be at most ${PASSWORD_MAX_LENGTH} characters`),
});

export type SeedOwnerEnv = z.infer<typeof seedOwnerEnvSchema>;

/**
 * Validates seed environment variables and idempotently creates the initial OWNER via StaffService.
 * Never logs or returns the seed password.
 */
export async function runSeedOwner(
  envSource: Record<string, string | undefined> = process.env,
): Promise<{ seeded: boolean; ownerId: string; email: string }> {
  const parsed = seedOwnerEnvSchema.safeParse({
    SEED_OWNER_NAME: envSource['SEED_OWNER_NAME'],
    SEED_OWNER_EMAIL: envSource['SEED_OWNER_EMAIL'],
    SEED_OWNER_PHONE: envSource['SEED_OWNER_PHONE'],
    SEED_OWNER_PASSWORD: envSource['SEED_OWNER_PASSWORD'],
  });

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid seed owner configuration: ${issues}`);
  }

  const result = await StaffService.seedInitialOwner({
    fullName: parsed.data.SEED_OWNER_NAME,
    email: parsed.data.SEED_OWNER_EMAIL,
    phone: parsed.data.SEED_OWNER_PHONE,
    temporaryPassword: parsed.data.SEED_OWNER_PASSWORD,
  });

  if (result.seeded) {
    logger.info(
      { ownerId: result.owner.id, email: result.owner.email, role: result.owner.role },
      'Initial OWNER seeded successfully',
    );
  }
  else
  {
    logger.info(
      { ownerId: result.owner.id, email: result.owner.email },
      'Active OWNER already exists; skipping seed',
    );
  }

  return {
    seeded: result.seeded,
    ownerId: result.owner.id,
    email: result.owner.email,
  };
}

async function main(): Promise<void> {
  try {
    await connectDB();
    await runSeedOwner(process.env);
  }
  catch (err: unknown)
  {
    logger.error(
      { message: err instanceof Error ? err.message : 'Unknown error' },
      'Failed to seed initial owner',
    );
    process.exitCode = 1;
  }
  finally
  {
    await disconnectDB();
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectExecution) {
  void main();
}
