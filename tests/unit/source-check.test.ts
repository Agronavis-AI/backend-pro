import { describeFetchFailure } from '../../src/jobs/sourceCheck';
import { economicsFingerprint, economicsSources } from '../../src/jobs/economics.job';

describe('describeFetchFailure', () => {
  it('names an expired certificate, and says verification stays on', () => {
    // The real case: desagri.gov.in's certificate expired on 22 December 2026
    // and the import was blocked. The temptation at that point is to turn
    // verification off — for a source that sets what farmers spend.
    const message = describeFetchFailure({ code: 'CERT_HAS_EXPIRED', message: 'certificate has expired' });
    expect(message).toMatch(/certificate has expired/i);
    expect(message).toMatch(/not being disabled/i);
  });

  it('tells an incomplete chain apart from an expired certificate', () => {
    // Different fix, different owner: one is renewal, the other is the
    // intermediate they forgot to serve.
    const chain = describeFetchFailure({ code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', message: 'x' });
    expect(chain).toMatch(/complete certificate chain/i);
    expect(chain).not.toMatch(/expired/i);
  });

  it('separates a name that does not resolve from a host that will not answer', () => {
    expect(describeFetchFailure({ code: 'ENOTFOUND', message: 'x' })).toMatch(/did not resolve/i);
    expect(describeFetchFailure({ code: 'ETIMEDOUT', message: 'x' })).toMatch(/did not answer in time/i);
  });

  it('falls back to the message, trimmed, for anything unrecognised', () => {
    expect(describeFetchFailure(new Error('Request failed with status code 503')))
      .toBe('Request failed with status code 503');
    expect(describeFetchFailure(new Error('x'.repeat(500))).length).toBe(300);
  });

  it('says something for a thrown value that is not an error at all', () => {
    expect(describeFetchFailure(undefined)).toBe('Unknown error');
    expect(describeFetchFailure('a string')).toBe('Unknown error');
  });
});

describe('economicsFingerprint', () => {
  const base = 'https://desagri.gov.in/divisions-cell/cost-studies-cs/';

  it('tracks the documents on offer, not the page around them', () => {
    const a = economicsFingerprint(
      '<a href="/reports/cost-2024.pdf">Cost 2024</a><span>visits: 41</span>', base);
    const b = economicsFingerprint(
      '<a href="/reports/cost-2024.pdf">Cost 2024</a><span>visits: 42</span>', base);
    // A counter ticking is not a new release.
    expect(a).toBe(b);
  });

  it('changes when a new release appears', () => {
    const before = economicsFingerprint('<a href="/reports/cost-2024.pdf">a</a>', base);
    const after = economicsFingerprint(
      '<a href="/reports/cost-2024.pdf">a</a><a href="/reports/cost-2025.pdf">b</a>', base);
    expect(after).not.toBe(before);
  });

  it('does not depend on the order links happen to appear in', () => {
    const one = economicsFingerprint('<a href="/a.pdf">a</a><a href="/b.xlsx">b</a>', base);
    const two = economicsFingerprint('<a href="/b.xlsx">b</a><a href="/a.pdf">a</a>', base);
    expect(one).toBe(two);
  });

  it('ignores links that are not publications, and insecure ones', () => {
    expect(() => economicsFingerprint('<a href="/about">About</a>', base)).toThrow(/No supported/);
    expect(() => economicsFingerprint('<a href="http://x.test/a.pdf">a</a>', base)).toThrow(/No supported/);
  });

  it('refuses a page it found nothing on rather than hashing emptiness', () => {
    // An empty hash would compare equal next time and report "available"
    // for a page that had silently lost its documents.
    expect(() => economicsFingerprint('<html></html>', base)).toThrow(/No supported/);
  });
});

describe('the economics sources themselves', () => {
  it('are national, which is why the state column had to allow null', () => {
    expect(economicsSources.length).toBeGreaterThan(0);
    for (const source of economicsSources) expect(source.state).toBeNull();
  });

  it('are all https, since a cost figure read over http is not evidence', () => {
    for (const source of economicsSources) expect(source.url.startsWith('https://')).toBe(true);
  });

  it('have distinct ids, which the monitor keys on', () => {
    const ids = economicsSources.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
