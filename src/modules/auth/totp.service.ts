import crypto from 'node:crypto';
import QRCode from 'qrcode';
import speakeasy from 'speakeasy';
import type { TwoFactorSetup, TwoFactorStatus } from '@agronavis/shared-types';
import { env } from '../../config/env';
import { db } from '../../config/supabase';
import { AppError, badRequest, fromPostgrest, notFound } from '../../shared/errors';

const APP_NAME = 'Agronavis';
const CIPHER = 'aes-256-gcm';

/** TOTP second factor. */

function encryptionKey(): Buffer {
  const raw = env.TOTP_ENCRYPTION_KEY;
  if (!raw || raw.length < 32) {
    throw new AppError(
      503,
      'Two-factor auth is not configured: set TOTP_ENCRYPTION_KEY (32+ chars) in .env',
      'TOTP_NOT_CONFIGURED',
    );
  }
  // Hash to exactly 32 bytes so any passphrase length works.
  return crypto.createHash('sha256').update(raw).digest();
}

function encrypt(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(CIPHER, encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString('hex'), tag.toString('hex'), ciphertext.toString('hex')].join(':');
}

function decrypt(payload: string): string {
  const [ivHex, tagHex, dataHex] = payload.split(':');
  if (!ivHex || !tagHex || !dataHex) throw badRequest('Stored 2FA secret is corrupt — set it up again');
  const decipher = crypto.createDecipheriv(CIPHER, encryptionKey(), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]).toString('utf8');
}

const hashCode = (code: string): string =>
  crypto.createHash('sha256').update(code.trim().toUpperCase()).digest('hex');

function generateBackupCodes(count = 8): string[] {
  return Array.from({ length: count }, () => {
    const raw = crypto.randomBytes(4).toString('hex').toUpperCase();
    return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
  });
}

export const totpService = {
  /**
   * Step one of enrolment: issue a secret and QR code. 2FA stays disabled until
   * the farmer proves they scanned it by submitting a valid code.
   */
  async setup(farmerId: string, email: string): Promise<TwoFactorSetup> {
    const secret = speakeasy.generateSecret({ name: `${APP_NAME} (${email})`, length: 20 });
    if (!secret.otpauth_url) throw new AppError(500, 'Could not generate a TOTP secret');

    const backupCodes = generateBackupCodes();
    /*
     * The new secret waits as pending; the live one is untouched.
     *
     * This used to write `two_factor_secret` and `two_factor_enabled: false`
     * together, so calling setup was enough to strip an account of its second
     * factor — with a stolen password and no code at all. The controller now
     * demands a current code before getting here when 2FA is on, and even
     * then the account keeps the authenticator it has until a code from the
     * new one proves the farmer really scanned it.
     *
     * Backup codes move at the same time, for the same reason: issuing a new
     * set here would void the working ones before the new secret is proven.
     */
    const { error } = await db
      .from('farmers')
      .update({
        two_factor_pending_secret: encrypt(secret.base32),
        two_factor_pending_backup_codes: backupCodes.map(hashCode),
      })
      .eq('id', farmerId);
    if (error) throw fromPostgrest(error, 'Start 2FA setup');

    return {
      qrCodeDataUrl: await QRCode.toDataURL(secret.otpauth_url, { margin: 1, width: 320 }),
      manualKey: secret.base32,
      backupCodes, // shown once; only hashes are stored
    };
  },

  /** Verifies a 6-digit code. The first success completes enrolment. */
  async verify(farmerId: string, token: string): Promise<boolean> {
    const { data, error } = await db
      .from('farmers')
      .select('two_factor_secret, two_factor_pending_secret, two_factor_pending_backup_codes, two_factor_enabled, backup_codes')
      .eq('id', farmerId)
      .maybeSingle();
    if (error) throw fromPostgrest(error, 'Load 2FA state');
    if (!data) throw notFound('Farmer not found');

    const pending = data.two_factor_pending_secret;
    const live = data.two_factor_secret;
    if (!pending && !live) throw badRequest('Start two-factor setup first');

    const digits = token.replace(/\D/g, '');
    const matches = (encrypted: string) =>
      speakeasy.totp.verify({
        secret: decrypt(encrypted),
        encoding: 'base32',
        token: digits,
        window: 1, // ±30s, for clock drift on cheap handsets
      });

    // An enrolment in progress is what the code most likely belongs to, and
    // proving it is what promotes the pending secret to the live one.
    if (pending && matches(pending)) {
      const { error: promote } = await db
        .from('farmers')
        .update({
          two_factor_secret: pending,
          two_factor_pending_secret: null,
          // The codes shown during that enrolment are the ones that now work.
          backup_codes: data.two_factor_pending_backup_codes ?? [],
          two_factor_pending_backup_codes: null,
          two_factor_enabled: true,
        })
        .eq('id', farmerId);
      if (promote) throw fromPostgrest(promote, 'Finish 2FA setup');
      return true;
    }

    if (!live) return false;
    const verified = matches(live);
    if (verified && !data.two_factor_enabled) {
      await db.from('farmers').update({ two_factor_enabled: true }).eq('id', farmerId);
    }
    return verified;
  },

  /** Consumes a single-use backup code. */
  async verifyBackupCode(farmerId: string, code: string): Promise<boolean> {
    const { data, error } = await db
      .from('farmers')
      .select('backup_codes')
      .eq('id', farmerId)
      .maybeSingle();
    if (error) throw fromPostgrest(error, 'Load backup codes');

    const codes = data?.backup_codes ?? [];
    const hash = hashCode(code);
    const index = codes.indexOf(hash);
    if (index === -1) return false;

    const remaining = codes.filter((_, i) => i !== index);
    await db.from('farmers').update({ backup_codes: remaining }).eq('id', farmerId);
    return true;
  },

  /** Turning 2FA off requires proving possession first — see the route. */
  async disable(farmerId: string): Promise<void> {
    const { error } = await db
      .from('farmers')
      .update({
        two_factor_enabled: false,
        two_factor_secret: null,
        two_factor_pending_secret: null,
        two_factor_pending_backup_codes: null,
        backup_codes: [],
      })
      .eq('id', farmerId);
    if (error) throw fromPostgrest(error, 'Disable 2FA');
  },

  async status(farmerId: string): Promise<TwoFactorStatus> {
    const { data, error } = await db
      .from('farmers')
      .select('two_factor_enabled, backup_codes')
      .eq('id', farmerId)
      .maybeSingle();
    if (error) throw fromPostgrest(error, 'Load 2FA status');
    return {
      enabled: data?.two_factor_enabled ?? false,
      backupCodesRemaining: data?.backup_codes?.length ?? 0,
    };
  },

  async regenerateBackupCodes(farmerId: string): Promise<string[]> {
    const codes = generateBackupCodes();
    const { error } = await db
      .from('farmers')
      .update({ backup_codes: codes.map(hashCode) })
      .eq('id', farmerId);
    if (error) throw fromPostgrest(error, 'Regenerate backup codes');
    return codes;
  },
};
