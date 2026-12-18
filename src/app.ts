import fs from 'node:fs';
import path from 'node:path';
import compression from 'compression';
import cors from 'cors';
import express, { type Application, type Request, type Response } from 'express';
import helmet from 'helmet';
import { env, REPO_ROOT } from './config/env';
import { db } from './config/supabase';
import { globalLimiter } from './middleware/rate-limit.middleware';
import { optionalAuth } from './middleware/auth.middleware';
import { firmsStatus } from './modules/fires/fires.service';
import { errorMiddleware, notFoundMiddleware } from './middleware/error.middleware';
import { requestContext } from './middleware/request-context.middleware';

import { advisoryRoutes } from './modules/advisory/advisory.routes';
import { authRoutes } from './modules/auth/auth.routes';
import { communityRoutes } from './modules/community/community.routes';
import { cropRoutes } from './modules/crops/crops.routes';
import { fireRoutes } from './modules/fires/fires.routes';
import { recommendRoutes } from './modules/recommend/recommend.routes';
import { sahayakRoutes } from './modules/sahayak/sahayak.routes';
import { satelliteRoutes } from './modules/satellite/satellite.routes';
import { farmerRoutes } from './modules/farmers/farmers.routes';
import { farmRoutes } from './modules/farms/farms.routes';
import { marketRoutes } from './modules/market/market.routes';
import { notificationRoutes } from './modules/notifications/notifications.routes';
import { soilRoutes } from './modules/soil/soil.routes';
import { storageRoutes } from './modules/storage/storage.routes';
import { taskRoutes } from './modules/tasks/tasks.routes';
import { weatherRoutes } from './modules/weather/weather.routes';
import { appVersionRoutes } from './modules/app-version/app-version.routes';
import { webRoutes } from './modules/web/web.routes';
import { fieldRecordRoutes } from './modules/field-records/field-records.routes';

export function createApp(): Application {
  const app = express();

  // Behind Render/Fly/Nginx the client IP arrives in X-Forwarded-For; the rate
  // limiter would otherwise bucket every request under the proxy's address.
  app.set('trust proxy', 1);

  const supabaseOrigin = new URL(env.SUPABASE_URL).origin;
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          connectSrc: ["'self'", supabaseOrigin],
          workerSrc: ["'self'"],
          manifestSrc: ["'self'"],
        },
      },
    }),
  );
  app.use(compression());

  app.use(
    cors({
      origin: (origin, callback) => {
        // No Origin header: a native app or a server-to-server call, not a browser.
        if (!origin) return callback(null, true);
        if (env.allowedOrigins.includes(origin)) return callback(null, true);
        callback(new Error(`Origin ${origin} is not allowed by CORS`));
      },
      credentials: true,
    }),
  );

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(requestContext);

  /*
   * Name the farmer before counting their requests.
   *
   * The limiter keys on `req.user` when it has one, but nothing had attached
   * a user this early — the routers authenticate themselves — so every
   * request fell through to the address bucket. On a carrier-grade NAT that
   * is one budget of RATE_LIMIT_MAX for a whole mobile network: a village on
   * the same exit could lock each other out while doing nothing wrong.
   *
   * This verifies a bearer token if one is present and attaches the user,
   * rejecting nothing — the public routes stay public and anonymous requests
   * still fall back to the address. Verification is local signature work
   * against a cached key set, and `requireAuth` reuses the result rather than
   * repeating it.
   */
  app.use(optionalAuth);

  // The outer ceiling. Per-route tiers live beside each router; this one only
  // stops a single client flooding the process. See rate-limit.middleware.ts
  // for why the key is the farmer rather than the address.
  app.use(globalLimiter);

  app.get('/health', (_req: Request, res: Response) => {
    res.json({
      status: 'healthy',
      service: 'agronavis-api',
      // No hardcoded fallback: it used to read '1.2.0', a number from before
      // the first public release, so a start that did not go through `npm` would
      // report a version that never shipped. `npm start` sets this; say so when
      // it is absent rather than inventing one.
      version: process.env.npm_package_version ?? 'unknown',
      /**
       * Which build this actually is. The package version barely moves, so a
       * deploy that had not gone out looked identical to one that had — and a
       * bug fixed in the repo but not yet on the server is indistinguishable
       * from one that was never fixed. Render sets this; it is absent locally.
       */
      commit: process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? 'local',
      /**
       * Whether NASA FIRMS is answering this server. It reached the point of
       * timing out in production while working fine from a laptop, and
       * without this there was no way to tell from outside.
       */
      firms: firmsStatus,
      environment: env.NODE_ENV,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/health/ready', async (_req: Request, res: Response) => {
    const [dbCheck, bucketCheck] = await Promise.all([
      db.from('partners').select('id', { count: 'exact', head: true }).limit(1),
      db.storage.getBucket('field-record-evidence'),
    ]);

    const dbOk = !dbCheck.error;
    const storageOk = !bucketCheck.error && Boolean(bucketCheck.data);
    const ready = dbOk && storageOk;

    res.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : 'degraded',
      checks: {
        database: dbOk ? 'ok' : 'unavailable',
        fieldRecordStorage: storageOk ? 'ok' : 'unavailable',
      },
      timestamp: new Date().toISOString(),
    });
  });

  const prefix = `/api/${env.API_VERSION}`;

  const fieldAppDir = path.join(REPO_ROOT, 'public', 'field-app');
  app.get('/field-app/config.json', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      supabaseUrl: env.SUPABASE_URL,
      supabaseAnonKey: env.SUPABASE_ANON_KEY ?? null,
      apiBase: prefix,
    });
  });
  if (fs.existsSync(fieldAppDir)) {
    app.use(
      '/field-app',
      express.static(fieldAppDir, {
        index: 'index.html',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('sw.js')) {
            res.setHeader('Cache-Control', 'no-cache');
            res.setHeader('Service-Worker-Allowed', '/field-app/');
          }
        },
      }),
    );
    app.get('/field-app/*', (_req: Request, res: Response) => {
      const indexFile = path.join(fieldAppDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).json({ success: false, error: 'Field app not built', code: 'NOT_FOUND' });
      }
    });
  }

  app.use(`${prefix}/auth`, authRoutes);
  app.use(`${prefix}/farmers`, farmerRoutes);
  app.use(`${prefix}/farms`, farmRoutes);
  app.use(`${prefix}/crops`, cropRoutes);
  app.use(`${prefix}/tasks`, taskRoutes);
  app.use(`${prefix}/soil`, soilRoutes);
  app.use(`${prefix}/advisory`, advisoryRoutes);
  app.use(`${prefix}/fires`, fireRoutes);
  app.use(`${prefix}/satellite`, satelliteRoutes);
  app.use(`${prefix}/recommend`, recommendRoutes);
  app.use(`${prefix}/sahayak`, sahayakRoutes);
  app.use(`${prefix}/weather`, weatherRoutes);
  app.use(`${prefix}/market`, marketRoutes);
  app.use(`${prefix}/community`, communityRoutes);
  app.use(`${prefix}/notifications`, notificationRoutes);
  app.use(`${prefix}/storage`, storageRoutes);
  app.use(`${prefix}/field-records`, fieldRecordRoutes);

  /**
   * The website's forms, mounted twice on purpose.
   *
   * `/api/*` is what agronavis.in already calls, and the site and this service
   * deploy separately — the paths have to keep working through the switch.
   * `/api/v1/*` is where they belong alongside everything else.
   */
  /*
   * Public, and before anything that authenticates.
   *
   * An app this API has outgrown may not be able to sign in at all — a
   * changed token shape, a dropped field — and a gate behind `requireAuth`
   * cannot tell such a build why nothing works. It also answers at both the
   * versioned path and the bare one, because the build that most needs to
   * ask is the old one that may not know the prefix.
   */
  app.use(`${prefix}/app-version`, appVersionRoutes);
  app.use('/app-version', appVersionRoutes);

  app.use(`${prefix}/web`, webRoutes);
  app.use('/api', webRoutes);

  app.get('/', (_req: Request, res: Response) => {
    res.json({
      name: 'Agronavis API',
      version: '1.2.0',
      base: prefix,
      health: '/health',
      modules: [
        'auth',
        'farmers',
        'farms',
        'crops',
        'tasks',
        'soil',
        'advisory',
        'fires',
        'satellite',
        'weather',
        'market',
        'community',
        'notifications',
        'storage',
        'field-records',
      ],
    });
  });

  app.use(notFoundMiddleware);
  app.use(errorMiddleware);

  return app;
}
