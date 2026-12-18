import { neon } from "@neondatabase/serverless";
import crypto from "crypto";
import { cookies } from "next/headers";

export const ADMIN_COOKIE_NAME = "dapic_admin_session";

let schemaInitialized = false;

export function getSql() {
  return neon(process.env.POSTGRES_URL!);
}

export function hashPassword(password: string, salt?: string): string {
  const usedSalt = salt || crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, usedSalt, 64).toString("hex");
  return `${usedSalt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, "hex");
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function getSessionSecret(): string {
  return process.env.ADMIN_SESSION_SECRET || process.env.POSTGRES_URL || "dapic-fallback-secret";
}

export function createAdminToken(username: string): string {
  const exp = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({ u: username, exp })).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyAdminToken(token: string | undefined): { username: string } | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto
    .createHmac("sha256", getSessionSecret())
    .update(payload)
    .digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      u?: string;
      exp?: number;
    };
    if (!parsed.u || !parsed.exp || parsed.exp < Date.now()) return null;
    return { username: parsed.u };
  } catch {
    return null;
  }
}

export async function getAuthenticatedAdmin(): Promise<{ username: string } | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_COOKIE_NAME)?.value;
  return verifyAdminToken(token);
}

/**
 * Safely ensures all required columns & admin_users table exist with zero manual SQL needed.
 */
export async function ensureSchema() {
  if (schemaInitialized) return;
  const sql = getSql();

  await sql`
    CREATE TABLE IF NOT EXISTS pics (
      id SERIAL PRIMARY KEY,
      code VARCHAR(16) NOT NULL,
      url TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;

  await sql`ALTER TABLE pics ADD COLUMN IF NOT EXISTS last_accessed_at TIMESTAMPTZ;`;
  await sql`ALTER TABLE pics ADD COLUMN IF NOT EXISTS search_count INTEGER NOT NULL DEFAULT 0;`;
  await sql`ALTER TABLE pics ADD COLUMN IF NOT EXISTS delete_after TIMESTAMPTZ;`;

  await sql`
    CREATE TABLE IF NOT EXISTS admin_users (
      id SERIAL PRIMARY KEY,
      username VARCHAR(64) UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;

  const existingAdmins = await sql`SELECT id FROM admin_users LIMIT 1;`;
  if (existingAdmins.length === 0) {
    const defaultHash = hashPassword("pass123");
    await sql`
      INSERT INTO admin_users (username, password_hash)
      VALUES ('admin', ${defaultHash});
    `;
  }

  schemaInitialized = true;
}
