import { MAX_PRICE_AGE_DAYS, freshPrices, type PriceRow } from '../../src/modules/recommend/freshPrices';

const NOW = new Date('2026-12-08T10:00:00Z');

function row(commodity: string, modal_price: number | null, arrival_date: string | null): PriceRow {
  return { commodity, modal_price, arrival_date };
}

describe('freshPrices', () => {
  it('quotes a recent price, with the day it is from', () => {
    const got = freshPrices([row('Potato', 1180, '2026-12-07')], NOW);
    expect(got.get('potato')).toEqual({ price: 1180, asOf: '2026-12-07' });
  });

  it('says nothing at all about a crop whose newest price is stale', () => {
    // The mirrors behind this stopped in late September; the app was still
    // telling farmers a crop "could earn about ₹X" from figures like these.
    const got = freshPrices([row('Potato', 1180, '2026-09-20')], NOW);
    expect(got.has('potato')).toBe(false);
  });

  it('takes the median across the mandis that reported that day', () => {
    // One mandi printing an outlier should not move the number a farmer plans
    // around, which taking whichever row came last allowed.
    const got = freshPrices(
      [
        row('Wheat', 2400, '2026-12-07'),
        row('Wheat', 2450, '2026-12-07'),
        row('Wheat', 9999, '2026-12-07'),
      ],
      NOW,
    );
    expect(got.get('wheat')?.price).toBe(2450);
  });

  it('averages the middle two when an even number reported', () => {
    const got = freshPrices(
      [row('Rice', 2000, '2026-12-07'), row('Rice', 2100, '2026-12-07')],
      NOW,
    );
    expect(got.get('rice')?.price).toBe(2050);
  });

  it('uses only the most recent day, not every day in the window', () => {
    const got = freshPrices(
      [
        row('Onion', 1000, '2026-12-01'),
        row('Onion', 1800, '2026-12-07'),
        row('Onion', 1900, '2026-12-07'),
      ],
      NOW,
    );
    expect(got.get('onion')).toEqual({ price: 1850, asOf: '2026-12-07' });
  });

  it('holds the cutoff exactly', () => {
    const atLimit = freshPrices([row('Gram', 5000, '2026-11-24')], NOW); // 14 days
    const pastIt = freshPrices([row('Gram', 5000, '2026-11-23')], NOW); // 15 days
    expect(atLimit.has('gram')).toBe(true);
    expect(pastIt.has('gram')).toBe(false);
    expect(MAX_PRICE_AGE_DAYS).toBe(14);
  });

  it('ignores a date in the future, which is a feed error not a fresher price', () => {
    const got = freshPrices([row('Maize', 2000, '2027-01-05')], NOW);
    expect(got.has('maize')).toBe(false);
  });

  it('skips rows with nothing usable in them', () => {
    const got = freshPrices(
      [
        row('Jute', null, '2026-12-07'),
        row('Jute', 0, '2026-12-07'),
        row('Jute', -5, '2026-12-07'),
        row('Bajra', 2000, null),
        row('', 2000, '2026-12-07'),
      ],
      NOW,
    );
    expect(got.size).toBe(0);
  });

  it('matches crop names across casing and padding', () => {
    const got = freshPrices([row('  POTATO ', 1180, '2026-12-07')], NOW);
    expect(got.get('potato')?.price).toBe(1180);
  });

  it('reads a price the driver hands back as a string', () => {
    const got = freshPrices([{ commodity: 'Tur', modal_price: '6200', arrival_date: '2026-12-06' }], NOW);
    expect(got.get('tur')?.price).toBe(6200);
  });
});
