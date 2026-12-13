import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

/**
 * The directory holding this package's own `package.json`, and so its `.env`.
 *
 * It used to look for a `workspaces` key, because this was one workspace of
 * the app monorepo. Standalone there is no such key, so that walk ran out and
 * returned `src/config` — dotenv then read nothing and every optional setting
 * silently looked unset.
 */
function findPackageRoot(from: string): string {
  let dir = from;
  for (let i = 0; i < 8; i += 1) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return from;
}

const repoRoot = findPackageRoot(__dirname);
// `override: false` — a real environment variable (CI, Docker, Render, Fly)
// always beats the local file.
dotenv.config({ path: path.join(repoRoot, '.env'), override: false });

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    /**
     * Which deployment this process is. NODE_ENV stays a Node concern — it
     * decides whether dependencies and error output are production-shaped —
     * while this says which data and which audience the process is serving.
     * Staging runs with NODE_ENV=production and APP_ENV=staging, because it
     * must behave like production in every way except the database it points
     * at and who is allowed to see it.
     */
    APP_ENV: z.enum(['development', 'staging', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3001),
    API_VERSION: z.string().default('v1'),
    LOG_LEVEL: z.enum(['error', 'warn', 'info', 'http', 'debug']).default('info'),

    /*
     * Which app builds this API still works with.
     *
     * Environment rather than code, so shutting out a build that can no
     * longer talk to us is a dashboard change and a restart — not a deploy
     * and a wait, at the moment it is most needed.
     *
     * Empty by default, and the app reads empty as "carry on". That is the
     * safe direction: the cost of letting an old build through for an hour
     * is a farmer seeing one odd screen, and the cost of a wrong minimum is
     * every farmer locked out of an app that otherwise works offline.
     */
    APP_MIN_SUPPORTED_VERSION: z.string().default(''),
    APP_LATEST_VERSION: z.string().default(''),
    APP_UPDATE_MESSAGE: z.string().default(''),
    APP_STORE_URL_IOS: z.string().default(''),

    ALLOWED_ORIGINS: z.string().default('http://localhost:8081'),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(900_000),
    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),

    SUPABASE_URL: z.string().url('SUPABASE_URL must be your https://<ref>.supabase.co URL'),
    SUPABASE_SERVICE_ROLE_KEY: z
      .string()
      .min(20, 'SUPABASE_SERVICE_ROLE_KEY is required — the API cannot read the database without it'),
    /** Only needed by projects still issuing legacy HS256 access tokens. */
    SUPABASE_JWT_SECRET: z.string().optional(),

    OPENWEATHER_API_KEY: z.string().optional(),
    AGMARKNET_API_KEY: z.string().optional(),
    /**
     * NASA FIRMS. Free, instant, from firms.modaps.eosdis.nasa.gov/api/map_key.
     * Optional: without it the stubble-burning warnings stay off and nothing
     * else changes.
     */
    FIRMS_MAP_KEY: z.string().optional(),
    TOTP_ENCRYPTION_KEY: z.string().optional(),

    /**
     * The website's contact, demo, newsletter, careers and deletion forms.
     *
     * All optional. Without RESEND_API_KEY those routes answer 503 and say
     * where to email instead — the farm API, which is what the phone in a
     * field talks to, must not fail to boot because a careers form has no
     * mail provider.
     */
    /**
     * Sahayak's cloud answers. Without it the ask route answers 503 and the
     * app falls back to the on-device model, which is what phones without
     * the memory for that model have today: nothing.
     */
    GROQ_API_KEY: z.string().optional(),
    GROQ_MODEL: z.string().default('llama-3.3-70b-versatile'),

    RESEND_API_KEY: z.string().optional(),
    CONTACT_TO: z.string().email().optional(),
    CONTACT_FROM: z.string().optional(),
    SITE_URL: z
      .string()
      .url()
      .optional()
      .transform((v) => v?.replace(/\/$/, '')),
    SEND_AUTOREPLY: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),

    ENABLE_JOBS: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    WEATHER_POLL_CRON: z.string().default('*/30 * * * *'),
    MARKET_POLL_CRON: z.string().default('15 * * * *'),
    // Reference data; Sunday 02:30 is enough for a list that changes a few times a year.
    CATALOGUE_SYNC_CRON: z.string().default('30 2 * * 0'),
    // Soil Health Card publishes per cycle, not per day; monthly is ample.
    SOIL_SYNC_CRON: z.string().default('0 3 1 * *'),
    // Crop lists change with the scheme, not the season.
    FERTILISER_SYNC_CRON: z.string().default('0 4 1 * *'),
    // The mirror refreshes daily when its own upstream is alive.
    MANDI_MIRROR_CRON: z.string().default('45 5 * * *'),
    // FIRMS publishes about three hours behind the satellite. Four times a day
    // is enough to catch a burning front moving and cheap enough to leave on
    // outside the season, when it simply finds nothing.
    FIRE_POLL_CRON: z.string().default('0 */6 * * *'),
    // Sentinel-2 revisits every five days; daily catches every pass with room
    // to spare, and each field costs about forty seconds.
    NDVI_SYNC_CRON: z.string().default('0 5 * * *'),
    // Sentinel-1 monitoring runs every 12 hours so every new pass appears within 24 hours.
    S1_SYNC_CRON: z.string().default('0 */12 * * *'),
    CDSE_CLIENT_ID: z.string().optional(),
    CDSE_CLIENT_SECRET: z.string().optional(),
    CDSE_USERNAME: z.string().optional(),
    CDSE_PASSWORD: z.string().optional(),
    S1_FLOODED_VV_MAX_DB: z.coerce.number().default(-14.0),
    S1_FLOODED_VH_MAX_DB: z.coerce.number().default(-21.0),
    S1_DRAINED_VV_MIN_DB: z.coerce.number().default(-11.5),
    S1_DRAINED_VH_MIN_DB: z.coerce.number().default(-18.5),
    S1_MIN_PIXELS: z.coerce.number().int().positive().default(4),
  })
  .transform((raw) => ({
    ...raw,
    isProduction: raw.NODE_ENV === 'production',
    isTest: raw.NODE_ENV === 'test',
    /** True only on the deployment real farmers use. */
    isLive: raw.APP_ENV === 'production',
    isStaging: raw.APP_ENV === 'staging',
    allowedOrigins: raw.ALLOWED_ORIGINS.split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    /** JWKS endpoint for asymmetric (ES256/RS256) Supabase access tokens. */
    supabaseJwksUrl: new URL('/auth/v1/.well-known/jwks.json', raw.SUPABASE_URL).toString(),
    /** Whether the website forms can actually deliver anything. */
    webFormsEnabled: Boolean(raw.RESEND_API_KEY && raw.CONTACT_TO && raw.CONTACT_FROM),
  sahayakCloudEnabled: Boolean(raw.GROQ_API_KEY),
  }));

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((i) => `  · ${i.path.join('.')}: ${i.message}`)
    .join('\n');
  console.error(
    `\nInvalid environment. Fix these in ${path.join(repoRoot, '.env')} (see .env.example):\n${issues}\n`,
  );
  process.exit(1);
}

export const env = parsed.data;
export type Env = typeof env;
export const REPO_ROOT = repoRoot;

/** Warn loudly about optional keys whose absence silently degrades a feature. */
export function reportOptionalEnv(warn: (msg: string) => void): void {
  if (!env.OPENWEATHER_API_KEY) warn('OPENWEATHER_API_KEY is not set — weather endpoints will fail');
  if (!env.AGMARKNET_API_KEY) warn('AGMARKNET_API_KEY is not set — mandi prices will be empty');
  if (!env.GROQ_API_KEY) warn('GROQ_API_KEY is not set — Sahayak will answer on-device only');
  if (!env.TOTP_ENCRYPTION_KEY) warn('TOTP_ENCRYPTION_KEY is not set — two-factor auth is disabled');
}
