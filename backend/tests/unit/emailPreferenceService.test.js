jest.mock('../../src/config/database', () => ({ query: jest.fn() }));

const db = require('../../src/config/database');
const {
  createPreferenceToken,
  verifyPreferenceToken,
  getEmailRecipientPolicy,
  canEmailRecipient,
} = require('../../src/services/emailPreferenceService');

describe('email preference and consent policy', () => {
  const previousSecret = process.env.EMAIL_PREFERENCE_TOKEN_SECRET;

  beforeEach(() => {
    process.env.EMAIL_PREFERENCE_TOKEN_SECRET = 'a-stable-test-preference-key-that-is-long-enough';
    jest.clearAllMocks();
  });

  afterAll(() => {
    if (previousSecret === undefined) delete process.env.EMAIL_PREFERENCE_TOKEN_SECRET;
    else process.env.EMAIL_PREFERENCE_TOKEN_SECRET = previousSecret;
  });

  it('creates an opaque, verifiable token scoped to a church and normalized email', () => {
    const token = createPreferenceToken({ churchId: 'church-1', email: ' Person@Example.com ' });
    expect(token).not.toContain('Person@Example.com');
    expect(verifyPreferenceToken(token)).toMatchObject({ churchId: 'church-1', email: 'person@example.com' });
    expect(verifyPreferenceToken(`${token}tampered`)).toBeNull();
  });

  it('prevents an unsubscribe from being overridden by an older consent record', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ email_normalized: 'person@example.com' }] })
      .mockResolvedValueOnce({ rows: [] });
    const policy = await getEmailRecipientPolicy('church-1', [{ email: 'person@example.com' }]);
    expect(canEmailRecipient({ email: 'person@example.com', email_marketing_consent: true }, policy)).toBe(false);
  });

  it('allows only explicit consent or preference opt-in when not unsubscribed or suppressed', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ email_normalized: 'opted-in@example.com' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const policy = await getEmailRecipientPolicy('church-1', [
      { email: 'opted-in@example.com' },
      { email: 'consented@example.com' },
      { email: 'unknown@example.com' },
    ]);
    expect(canEmailRecipient({ email: 'opted-in@example.com' }, policy)).toBe(true);
    expect(canEmailRecipient({ email: 'consented@example.com', email_marketing_consent: true }, policy)).toBe(true);
    expect(canEmailRecipient({ email: 'unknown@example.com', email_marketing_consent: false }, policy)).toBe(false);
  });
});
