import { db } from '../../config/supabase';
import { badRequest, fromPostgrest } from '../../shared/errors';
import { bulletins, pmfby } from './calendarSources';
import directory from './districtDirectory.json';
import { MAX_PRICE_AGE_DAYS } from './freshPrices';
import { recommendService } from './recommend.service';

export async function calendarInventory(code: number) {
  const entry = Object.entries(directory).find(([, state]) => state.code === code);
  if (!entry) throw badRequest('Unknown state code');
  const [state, area] = entry;
  const stateBulletins = bulletins.filter((s) => s.stateCode === code);
  const [coverage, prices, checks, publicationChecks] = await Promise.all([
    recommendService.coverage(code),
    db.rpc('calendar_price_inventory', { p_state: state, p_days: MAX_PRICE_AGE_DAYS }),
    db
      .from('calendar_source_checks')
      .select('feed,checked_at,status,checksum')
      .in('feed', [pmfby.id, ...stateBulletins.map((s) => s.id)]),
    db.from('advisory_source_checks').select('*').eq('state_lgd', code),
  ]);
  if (checks.error) throw fromPostgrest(checks.error, 'Read calendar import status');
  if (prices.error) throw fromPostgrest(prices.error, 'Read district market coverage');
  return {
    state,
    stateCode: code,
    asOf: coverage.fetchedAt,
    sources: {
      publicationChecks: publicationChecks.error ? [] : publicationChecks.data,
      publicationMonitorAvailable: !publicationChecks.error,
      stateReferences: coverage.stateReferences ?? [],
      historical: pmfby,
      bulletins: stateBulletins,
      checks: checks.data,
      yield: {
        status: 'not_ingested',
        source: 'https://desagri.gov.in/divisions-cell/special-data-dissemination-standards-sdds/',
      },
      cost: {
        status: 'not_ingested',
        source: 'https://desagri.gov.in/divisions-cell/cost-studies-cs/',
      },
      price: {
        source:
          'https://data.gov.in/catalog/current-daily-price-various-commodities-various-markets-mandi',
        maxAgeDays: MAX_PRICE_AGE_DAYS,
      },
    },
    districts: Object.entries(area.districts).map(([district, districtCode]) => ({
      district,
      districtCode,
      priceDate: prices.data?.[district.toLowerCase()] ?? null,
      districtYield: null,
      districtCost: null,
      bulletin: coverage.bulletins?.[districtCode] ?? null,
      sources: [
        coverage.references?.[districtCode],
        ...(coverage.earlierReferences?.[districtCode] ?? []),
      ].flatMap((s) =>
        s
          ? [
              {
                title: s.sourceTitle,
                edition: s.sourceYear,
                url: s.sourceUrl,
                locator: s.sourceLocator,
                crops: [...new Set(s.windows.map((w) => w.crop))],
                windows: s.windows.length,
              },
            ]
          : [],
      ),
      publishedRules: coverage.rules.filter((r) => r.districtCode === districtCode).length,
    })),
  };
}
