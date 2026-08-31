/**
 * Mandates — the signed permissions an agent operates under.
 *
 * Three kinds, each one narrower than its parent:
 *
 *   intent   the human's grant:  "buy coffee, up to Rs 2,000, for 30 minutes"
 *   cart     the exact basket:   "these 2 items, total Rs 1,048, from im_…"
 *   payment  the single charge:  "Rs 1,048 against cm_…, once"
 *
 * WHY A CHAIN AND NOT ONE TOKEN
 * -----------------------------
 * A single "the agent may spend" token cannot answer the question that matters
 * after the fact: authorised by whom, for what, up to how much. The chain can.
 * A cart mandate is only valid if it names a parent intent, and it can never
 * exceed that parent's remaining cap — over-delegation is structurally
 * impossible rather than merely discouraged.
 *
 * Signing is ES256 via `jose`. No custom cryptography anywhere in this repo.
 * The public key is published at /.well-known/jwks.json so a mandate can be
 * verified offline by anyone, including a reviewer with no access to our
 * database.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import {
  SignJWT,
  jwtVerify,
  importJWK,
  exportJWK,
  generateKeyPair,
  type JWK,
  type CryptoKey,
} from "jose";

// Same read-only-filesystem constraint as the store. On Vercel the generated
// key lands in /tmp, which means a cold start produces a NEW keypair and
// mandates signed before it stop verifying. For a demo that is survivable; for
// anything real, set MANDATE_PRIVATE_KEY in the environment so the key is
// stable across instances. The env path is checked first, above.
const KEY_DIR = process.env.VERCEL ? "/tmp/razai" : join(process.cwd(), ".razai");
const KEY_FILE = join(KEY_DIR, "signing-key.json");
const ALG = "ES256";
export const KEY_ID = "razai-mandate-1";

interface KeyPairJwk {
  privateJwk: JWK;
  publicJwk: JWK;
}

let cached: KeyPairJwk | null = null;

/**
 * Load the signing key, generating one on first run.
 *
 * In production this comes from MANDATE_PRIVATE_KEY in the environment. For
 * local development a generated key is written to `.razai/` (gitignored) so
 * that mandates signed before a restart still verify after it — a key that
 * changed on every reload would make the audit trail unverifiable, which is
 * the one thing this project may not get wrong.
 */
async function keys(): Promise<KeyPairJwk> {
  if (cached) return cached;

  const fromEnv = process.env.MANDATE_PRIVATE_KEY;
  if (fromEnv && fromEnv.trim().startsWith("{")) {
    const privateJwk = JSON.parse(fromEnv) as JWK;
    const { d: _d, ...publicJwk } = privateJwk;
    cached = { privateJwk, publicJwk: publicJwk as JWK };
    return cached;
  }

  if (existsSync(KEY_FILE)) {
    cached = JSON.parse(readFileSync(KEY_FILE, "utf8")) as KeyPairJwk;
    return cached;
  }

  const { privateKey, publicKey } = await generateKeyPair(ALG, { extractable: true });
  const privateJwk = await exportJWK(privateKey);
  const publicJwk = await exportJWK(publicKey);
  cached = { privateJwk, publicJwk };
  try {
    mkdirSync(KEY_DIR, { recursive: true });
    writeFileSync(KEY_FILE, JSON.stringify(cached, null, 2), "utf8");
  } catch (err) {
    // Cannot cache the key. Signing still works for this process; mandates just
    // will not verify after a restart. Better than refusing to start.
    console.error("[mandate] could not cache the signing key:", err);
  }
  return cached;
}

export async function publicJwks(): Promise<{ keys: JWK[] }> {
  const { publicJwk } = await keys();
  return { keys: [{ ...publicJwk, alg: ALG, use: "sig", kid: KEY_ID }] };
}

export interface MandateClaims {
  kind: "intent" | "cart" | "payment";
  run_id: string;
  parent_id: string | null;
  cap_paise: number;
  currency: "INR";
  /** Categories this permission covers. Narrows, never widens, down the chain. */
  categories: string[];
  /** Present on cart and payment mandates: the exact basket being authorised. */
  total_paise?: number;
  items?: { product_id: string; qty: number; unit_price_paise: number }[];
}

export function newId(prefix: "im" | "cm" | "pm" | "run" | "cart" | "ord"): string {
  return `${prefix}_${randomBytes(6).toString("hex")}`;
}

export async function signMandate(
  id: string,
  claims: MandateClaims,
  ttlSeconds: number,
): Promise<{ jws: string; expiresAt: string }> {
  const { privateJwk } = await keys();
  const key = (await importJWK(privateJwk, ALG)) as CryptoKey;
  const now = Math.floor(Date.now() / 1000);
  const exp = now + ttlSeconds;

  const jws = await new SignJWT({ ...claims })
    .setProtectedHeader({ alg: ALG, kid: KEY_ID, typ: "JWT" })
    .setJti(id)
    .setSubject(claims.run_id)
    .setIssuer("razai")
    .setAudience("razai-policy-engine")
    .setIssuedAt(now)
    .setNotBefore(now)
    .setExpirationTime(exp)
    .sign(key);

  return { jws, expiresAt: new Date(exp * 1000).toISOString() };
}

export type VerifyMandateResult =
  | { ok: true; claims: MandateClaims & { jti: string; exp: number } }
  | { ok: false; error: string };

export async function verifyMandate(jws: string): Promise<VerifyMandateResult> {
  try {
    const { publicJwk } = await keys();
    const key = (await importJWK({ ...publicJwk, alg: ALG }, ALG)) as CryptoKey;
    const { payload } = await jwtVerify(jws, key, {
      issuer: "razai",
      audience: "razai-policy-engine",
      // No clock tolerance. An expired mandate is expired; "close enough" is
      // not a property you want in a permission system.
      clockTolerance: 0,
    });
    return { ok: true, claims: payload as unknown as MandateClaims & { jti: string; exp: number } };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "verification failed" };
  }
}
