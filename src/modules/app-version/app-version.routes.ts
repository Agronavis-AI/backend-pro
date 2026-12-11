import { Router, type Request, type Response } from 'express';
import { env } from '../../config/env';
import { ok } from '../../shared/http';

/**
 * Which app builds this API still works with.
 *
 * Deliberately public, and that is the whole point of it. When the contract
 * moves — verification, evidence, carbon — an older build starts sending
 * shapes this server no longer understands, and the first thing to break is
 * often its own sign-in. A gate that needs a token cannot tell an app its
 * token will never work again.
 *
 * Also deliberately dull: no database, no upstream, nothing that can be slow
 * or down. The app asks this before it shows anything, so it has to answer
 * immediately or not matter.
 *
 * The figures come from the environment rather than the code so that
 * shutting out a broken build is a dashboard change and a restart, not a
 * deploy. Unset means no minimum, which the app reads as "carry on" — the
 * safe direction, because the alternative is locking out every farmer in a
 * field with no signal.
 */
export const appVersionRoutes: Router = Router();

const PLAY_URL = 'https://play.google.com/store/apps/details?id=com.agronavis.app';

appVersionRoutes.get('/', (req: Request, res: Response) => {
  const platform = String(req.query.platform ?? 'android').toLowerCase();

  // Cacheable: this changes a handful of times a year, and every cold start
  // of every app asks for it.
  res.set('Cache-Control', 'public, max-age=300');

  ok(res, {
    minimumSupported: env.APP_MIN_SUPPORTED_VERSION,
    latest: env.APP_LATEST_VERSION,
    storeUrl: platform === 'ios' ? env.APP_STORE_URL_IOS : PLAY_URL,
    message: env.APP_UPDATE_MESSAGE,
  });
});
