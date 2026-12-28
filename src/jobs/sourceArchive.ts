import { createHash } from 'node:crypto';
import { extname } from 'node:path';

/**
 * Proving a figure's document is the document it claims to be, before it is
 * archived.
 *
 * Pulled out of the economics importer so the verification itself — the
 * part that must be right — can be tested without a real file, a real
 * Supabase project or a real `main()` invocation.
 */

export const EXTENSION_MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.csv': 'text/csv',
};

/** sha256 of a file's bytes, in the same lowercase hex form stored on a row. */
export function checksumOf(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Where a document is archived and what it is served as — once its checksum
 * is confirmed. Throws rather than returning an error: a mismatch here means
 * a row asserts a source it cannot prove, which must stop the whole import
 * rather than quietly import the rows around it.
 */
export function verifyAndLocate(
  file: string,
  bytes: Buffer,
  expectedChecksum: string,
): { path: string; contentType: string } {
  const actual = checksumOf(bytes);
  if (actual !== expectedChecksum) {
    throw new Error(
      `${file} does not match its asserted checksum: expected ${expectedChecksum}, got ${actual}`,
    );
  }

  const ext = extname(file).toLowerCase();
  const contentType = EXTENSION_MIME[ext];
  if (!contentType) throw new Error(`${file}: unsupported extension for the evidence archive`);

  // The checksum is the key: the same document imported twice is the same
  // object, never a duplicate, and the path is reconstructable from the row
  // alone without a lookup table.
  return { path: `${expectedChecksum}${ext}`, contentType };
}
