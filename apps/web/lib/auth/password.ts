import { hash, verify } from "@node-rs/argon2";

/**
 * argon2id password hashing (build prompt §12).
 * argon2id is the library's default algorithm (its `Algorithm` export is a
 * const enum we can't import under isolatedModules); password.test.ts checks
 * the hash really starts with `$argon2id$`.
 * Parameters follow the OWASP baseline: 19 MiB memory, 2 iterations, 1 lane.
 * They are stored inside the hash string, so they can be raised later without
 * breaking existing passwords.
 */
const OPTIONS = {
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false; // malformed hash
  }
}

/**
 * Hash of a random throwaway password. Verifying against it when an email is
 * unknown makes "no such user" take as long as "wrong password", so response
 * times don't reveal which emails have accounts.
 */
let dummyHash: Promise<string> | undefined;
export function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword(crypto.randomUUID());
  return dummyHash;
}
