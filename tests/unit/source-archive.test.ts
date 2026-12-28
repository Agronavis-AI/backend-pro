import { checksumOf, verifyAndLocate } from '../../src/jobs/sourceArchive';

describe('checksumOf', () => {
  it('matches a known sha256', () => {
    // sha256("hello") is a fixed, independently checkable value.
    expect(checksumOf(Buffer.from('hello')))
      .toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
  });

  it('is sensitive to a single byte', () => {
    expect(checksumOf(Buffer.from('hello'))).not.toBe(checksumOf(Buffer.from('Hello')));
  });
});

describe('verifyAndLocate', () => {
  const bytes = Buffer.from('a state cost study, in spirit');
  const checksum = checksumOf(bytes);

  it('locates a document whose bytes match the asserted checksum', () => {
    const result = verifyAndLocate('cost-wb-2026.pdf', bytes, checksum);
    expect(result).toEqual({ path: `${checksum}.pdf`, contentType: 'application/pdf' });
  });

  it('keys the path on the checksum, not the filename', () => {
    // Two different local filenames for the same bytes must land on the same
    // archived object, which is what makes re-importing the same document
    // a no-op instead of a duplicate.
    const a = verifyAndLocate('first-copy.pdf', bytes, checksum);
    const b = verifyAndLocate('second-copy.pdf', bytes, checksum);
    expect(a.path).toBe(b.path);
  });

  it('refuses a file whose bytes do not match what the row asserts', () => {
    // This is the entire point: a human can type any 64 hex characters into
    // the JSON, and this is what catches a checksum that does not back it.
    const wrong = checksumOf(Buffer.from('a different document entirely'));
    expect(() => verifyAndLocate('cost-wb-2026.pdf', bytes, wrong)).toThrow(/does not match/);
  });

  it('names both the expected and the actual checksum in the failure', () => {
    const wrong = 'f'.repeat(64);
    expect(() => verifyAndLocate('x.pdf', bytes, wrong))
      .toThrow(new RegExp(`expected ${wrong}, got ${checksum}`));
  });

  it('recognises every format the archive accepts', () => {
    for (const [ext, mime] of [
      ['.pdf', 'application/pdf'],
      ['.xls', 'application/vnd.ms-excel'],
      ['.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
      ['.csv', 'text/csv'],
    ] as const) {
      expect(verifyAndLocate(`x${ext}`, bytes, checksum).contentType).toBe(mime);
    }
  });

  it('is not fooled by case in the extension', () => {
    expect(verifyAndLocate('REPORT.PDF', bytes, checksum).contentType).toBe('application/pdf');
  });

  it('refuses a format the archive was not built to serve', () => {
    expect(() => verifyAndLocate('report.docx', bytes, checksum)).toThrow(/unsupported extension/);
    expect(() => verifyAndLocate('report', bytes, checksum)).toThrow(/unsupported extension/);
  });

  it('checks the bytes before the extension', () => {
    // A wrong checksum is the more serious problem; it should not be masked
    // by also having picked an unsupported extension.
    expect(() => verifyAndLocate('report.docx', bytes, 'f'.repeat(64))).toThrow(/does not match/);
  });
});
