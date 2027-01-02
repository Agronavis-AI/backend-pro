import { bckvVarietyFingerprint, publicationFingerprint } from '../../src/jobs/advisory-sources.job';
it('tracks publication links independently of ordering and volatile page content', () => {
  const base = 'https://example.org/advice/';
  const a = publicationFingerprint('<a href="one.pdf">One</a><a href="two.pdf">Two</a>', base);
  expect(publicationFingerprint('<span>different timestamp</span><a href="two.pdf">Two</a><a href="one.pdf">One</a>', base)).toBe(a);
  expect(publicationFingerprint('<a href="three.pdf">Three</a>', base)).not.toBe(a);
});
it('rejects navigation-only pages and insecure publication links', () => {
  expect(() => publicationFingerprint('<a href="/login">Login</a>', 'https://example.org')).toThrow();
  expect(() => publicationFingerprint('<a href="http://example.org/a.pdf">Download</a>', 'https://example.org')).toThrow();
});

it('tracks the BCKV variety table while ignoring layout and navigation', () => {
  const table = '<table><tr><th>Crop</th><th>Variety</th><th>Registration / Notification</th></tr>'
    + '<tr><td>Rice</td><td>Bidhan variety with durable traits and a documented release record</td><td>SVRC 2025</td></tr>'
    + '<tr><td>Jute</td><td>Another documented variety with agronomic characteristics</td><td>CVRC 2024</td></tr></table>';
  const original = bckvVarietyFingerprint(`<nav>Today</nav>${table}`);
  expect(bckvVarietyFingerprint(`<nav>Tomorrow</nav>${table.replaceAll('<td>', '<td class="cell">')}`))
    .toBe(original);
  expect(bckvVarietyFingerprint(table.replace('SVRC 2025', 'SVRC 2026'))).not.toBe(original);
  expect(() => bckvVarietyFingerprint('<table><tr><td>Login</td></tr></table>')).toThrow();
});
