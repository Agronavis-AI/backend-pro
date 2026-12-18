
import { createHash, randomBytes } from "node:crypto";

/**
 * Generates cryptographically secure random salt bytes.
 *
 * The final salt length should be aligned with the
 * official Agronavis hashing specification.
 */
export function generateSalt(byteLength = 32): Buffer {
  if (!Number.isSafeInteger(byteLength) || byteLength <= 0) {
    throw new Error("Salt byte length must be a positive integer");
  }

  return randomBytes(byteLength);
}

/**
 * Converts bytes into a lowercase hexadecimal string.
 */
export function bytesToHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

/**
 * Computes SHA-256 over the exact bytes provided.
 *
 * IMPORTANT:
 * This function does not perform JSON canonicalization
 * or decide how salt and record bytes should be combined.
 */
export function sha256Hex(data: Uint8Array): string {
  return createHash("sha256")
    .update(data)
    .digest("hex");
}
