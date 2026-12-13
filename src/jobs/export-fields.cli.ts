import fs from 'node:fs';
import path from 'node:path';
import { logger } from '../config/logger';
import { exportFieldsGeoJson } from '../modules/satellite/fieldExport';

function parseOutPath(argv: string[]): string {
  const idx = argv.indexOf('--out');
  if (idx !== -1 && argv[idx + 1]) {
    return path.resolve(argv[idx + 1]!);
  }
  return path.resolve(process.cwd(), 'eo-pipeline/data/fields_w1.geojson');
}

async function main(): Promise<void> {
  const outPath = parseOutPath(process.argv.slice(2));
  const collection = await exportFieldsGeoJson();

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(collection, null, 2)}\n`, 'utf8');

  logger.info('W1 GeoJSON export complete', {
    outPath,
    features: collection.features.length,
  });
}

main()
  .then(() => process.exit(0))
  .catch((error: Error) => {
    logger.error('W1 GeoJSON export failed', { error: error.message });
    process.exit(1);
  });
