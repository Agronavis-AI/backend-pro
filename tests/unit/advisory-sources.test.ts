import { publicationFingerprint } from '../../src/jobs/advisory-sources.job';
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
