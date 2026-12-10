import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const TOKEN_FILE = 'auth-token';
const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/; // 32 bytes, base64url, no padding

export function tokenFilePath(dataDir: string): string {
  return join(dataDir, TOKEN_FILE);
}

function generateToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

async function writeTokenAtomically(dataDir: string, token: string): Promise<void> {
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const target = tokenFilePath(dataDir);
  const temp = `${target}.${randomBytes(6).toString('hex')}.tmp`;
  // mode 0o600 is enforced on POSIX; on Windows the per-user %LOCALAPPDATA% ACL protects it.
  await writeFile(temp, token, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  await rename(temp, target);
}

/** Returns the existing token, creating a new random one if none (or an invalid one) exists. */
export async function ensureToken(dataDir: string): Promise<string> {
  try {
    const existing = (await readFile(tokenFilePath(dataDir), 'utf8')).trim();
    if (TOKEN_PATTERN.test(existing)) return existing;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const token = generateToken();
  await writeTokenAtomically(dataDir, token);
  return token;
}

export async function rotateToken(dataDir: string): Promise<string> {
  const token = generateToken();
  await writeTokenAtomically(dataDir, token);
  return token;
}

const sha256 = (value: string): Buffer => createHash('sha256').update(value, 'utf8').digest();

/**
 * Constant-time verifier. Comparing fixed-length digests avoids leaking the token
 * length or prefix through timing.
 */
export function createTokenVerifier(expectedToken: string): (candidate: string) => boolean {
  const expectedDigest = sha256(expectedToken);
  return (candidate: string) => timingSafeEqual(sha256(candidate), expectedDigest);
}
