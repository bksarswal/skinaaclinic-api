import crypto from 'node:crypto';

/**
 * Generates a cryptographically random hex token.
 */
export function generateOpaqueToken(bytes: number = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

/**
 * Returns the SHA-256 hex digest of a token for safe database storage.
 */
export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}
