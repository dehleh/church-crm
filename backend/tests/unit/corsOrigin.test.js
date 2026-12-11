const { isOriginAllowed } = require('../../src/utils/corsOrigin');

describe('CORS origin policy', () => {
  it('allows configured application and church custom domains', () => {
    expect(isOriginAllowed('https://church.example', ['https://church.example'])).toBe(true);
  });

  it('allows local development origins without opening production or loopback origins', () => {
    expect(isOriginAllowed('http://localhost:5173')).toBe(true);
    expect(isOriginAllowed('http://localhost:5173', [], { allowLocalhost: false })).toBe(false);
    expect(isOriginAllowed('https://unconfigured.example', ['https://app.example'])).toBe(false);
  });

  it('rejects malformed and non-HTTP origins', () => {
    expect(isOriginAllowed('not-a-url', ['https://app.example'])).toBe(false);
    expect(isOriginAllowed('file://localhost/path')).toBe(false);
  });
});
