import { db } from '../../config/supabase';
import { badRequest, fromPostgrest } from '../../shared/errors';
import { bulletins, pmfby } from './calendarSources';
import directory from './districtDirectory.json';
import { MAX_PRICE_AGE_DAYS } from './freshPrices';
import { recommendService } from './recommend.service';
import { readEconomicCoverage } from './economicCoverage';

export async function calendarInventory(code: number) {
  const entry = Object.entries(directory).find(([, state]) => state.code === code);
  if (!entry) throw badRequest('Unknown state code');
  const [state, area] = entry;
  const stateBulletins = bulletins.filter((s) => s.stateCode === code);
  const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  const [coverage, prices, checks, publicationChecks, economics] = await Promise.all([
    recommendService.coverage(code),
    db.rpc('calendar_price_inventory', { p_state: state, p_days: MAX_PRICE_AGE_DAYS }),
    db
      .from('calendar_source_checks')
      .select('feed,checked_at,status,checksum')
      .in('feed', [pmfby.id, ...stateBulletins.map((s) => s.id)]),
    db.from('advisory_source_checks').select('*').eq('state_lgd', code),
    readEconomicCoverage(code, today),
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
        status: economics.yieldStatus,
        source: 'https://desagri.gov.in/divisions-cell/special-data-dissemination-standards-sdds/',
      },
      cost: {
        status: economics.costStatus,
        source: 'https://desagri.gov.in/divisions-cell/cost-studies-cs/',
      },
      price: {
        source:
          'https://data.gov.in/catalog/current-daily-price-various-commodities-various-markets-mandi',
        maxAgeDays: MAX_PRICE_AGE_DAYS,
      },
    },
    districts: Object.entries(area.districts).map(([district, districtCode]) => {
      const economic = economics.district(districtCode);
      return {
        district,
        districtCode,
        priceDate: prices.data?.[district.toLowerCase()] ?? null,
        districtYield: economic.yieldCrops,
        districtCost: economic.districtCostCrops,
        economicPairs: economic.pairedCrops,
        economicPairsWithStateCost: economic.pairedWithStateCost,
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
      };
    }),
  };
}
