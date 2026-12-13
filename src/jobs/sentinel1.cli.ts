import { logger } from '../config/logger';
import { runSentinel1Sync } from './sentinel1.job';

/**
 * Manual entry point: `npm run sync:s1`.
 *
 * Allows running the Sentinel-1 partner-field drainage monitor on demand
 * or from an external cron runner.
 */
runSentinel1Sync()
  .then((counts) => {
    logger.info('Sentinel-1 sync finished', counts);
    process.exit(0);
  })
  .catch((error: Error) => {
    logger.error('Sentinel-1 sync failed', { error: error.message });
    process.exit(1);
  });
