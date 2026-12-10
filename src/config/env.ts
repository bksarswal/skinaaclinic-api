import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ quiet: true });

export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),

  PORT: z.coerce.number().int().positive().default(8080),

  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),

  // Minimum 32 characters enforced to prevent weak secrets in production.
  JWT_ACCESS_SECRET: z
    .string()
    .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z
    .string()
    .min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),

  JWT_ACCESS_EXPIRES_IN: z.string().min(1, 'JWT_ACCESS_EXPIRES_IN is required'),
  JWT_REFRESH_EXPIRES_IN: z
    .string()
    .min(1, 'JWT_REFRESH_EXPIRES_IN is required'),

  CLIENT_URL: z.string().url('CLIENT_URL must be a valid URL'),

  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),

  BCRYPT_SALT_ROUNDS: z.coerce
    .number()
    .int()
    .min(8, 'BCRYPT_SALT_ROUNDS must be at least 8')
    .max(20, 'BCRYPT_SALT_ROUNDS must be at most 20')
    .default(12),

  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),

  // Express 'trust proxy' setting: false (default), true, hop count (e.g. 1), or IP/subnet string.
  TRUST_PROXY: z
    .string()
    .trim()
    .optional()
    .default('false')
    .transform((val): boolean | number | string => {
      const lower = val.toLowerCase();
      if (lower === '' || lower === 'false' || lower === '0') {
        return false;
      }
      if (lower === 'true') {
        return true;
      }
      if (/^\d+$/.test(val)) {
        return Number(val);
      }
      return val;
    }),

  // Optional seed variables used only by src/scripts/seed-owner.ts; server startup does not require them.
  SEED_OWNER_NAME: z.string().trim().optional(),
  SEED_OWNER_EMAIL: z.string().trim().optional(),
  SEED_OWNER_PHONE: z.string().trim().optional(),
  SEED_OWNER_PASSWORD: z.string().optional(),
}).superRefine((data, ctx) => {
  if (data.NODE_ENV === 'production' && data.COOKIE_SAMESITE === 'none') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['COOKIE_SAMESITE'],
      message: 'COOKIE_SAMESITE=none is not supported in Phase 1 production',
    });
  }
});

export type Env = z.infer<typeof envSchema>;

/**
 * Pure function to validate environment configuration.
 * Returns the typed, frozen config or throws an error listing every invalid variable.
 */
export function parseEnv(input: unknown): Env {
  const result = envSchema.safeParse(input);

  if (!result.success) {
    const lines = result.error.issues.map((issue) => {
      const field = issue.path.length > 0 ? issue.path.join('.') : '(root)';
      return `  • ${field}: ${issue.message}`;
    });

    throw new Error(
      `Invalid environment configuration – fix the following variables:\n${lines.join('\n')}`,
    );
  }

  return Object.freeze(result.data);
}

let loadedEnv: Env;
try {
  loadedEnv = parseEnv(process.env);
}
catch (error)
{
  if (error instanceof Error) {
    console.error(`\n❌ ${error.message}\n`);
  }
  else
  {
    console.error('\n❌ Unknown error validating environment variables.\n');
  }
  process.exit(1);
}

export const env = loadedEnv;
