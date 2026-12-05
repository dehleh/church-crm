require('../setup');

const { EventEmitter } = require('events');

jest.mock('https', () => ({
  request: jest.fn(),
}));

jest.mock('nodemailer', () => ({
  createTransport: jest.fn(),
}));

jest.mock('../../src/config/logger', () => ({
  info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), http: jest.fn(),
  stream: { write: jest.fn() },
}));

const https = require('https');
const nodemailer = require('nodemailer');
const {
  sendEmail,
  sendBrevoEmail,
  verifyBrevoConnection,
  getEmailServiceStatus,
  normalizeRecipients,
  htmlToPlainText,
  BREVO_BATCH_SIZE,
} = require('../../src/services/emailService');

function mockHttpsSequence(responses) {
  let idx = 0;
  https.request.mockImplementation((url, opts, cb) => {
    const spec = responses[Math.min(idx++, responses.length - 1)];
    const req = new EventEmitter();
    req.write = jest.fn();
    req.destroy = jest.fn((err) => {
      if (err) req.emit('error', err);
    });
    req.end = jest.fn(() => {
      process.nextTick(() => {
        if (spec.error) {
          const e = new Error(spec.error.message);
          if (spec.error.code) e.code = spec.error.code;
          req.emit('error', e);
          return;
        }
        const res = new EventEmitter();
        res.statusCode = spec.statusCode || 200;
        res.headers = spec.headers || {};
        cb(res);
        res.emit('data', JSON.stringify(spec.body || {}));
        res.emit('end');
      });
    });
    return req;
  });
}

describe('Brevo Email Service (Across-the-board Primary Provider)', () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...origEnv, NODE_ENV: 'test' };
    delete process.env.BREVO_API_KEY;
    delete process.env.BRAVO_API_KEY;
    delete process.env.RESEND_API_KEY;
    delete process.env.SENDGRID_API_KEY;
    delete process.env.EMAIL_PROVIDER;
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_USER;
  });

  afterAll(() => {
    process.env = origEnv;
  });

  describe('normalizeRecipients & htmlToPlainText', () => {
    it('extracts valid, deduplicated email addresses and drops invalid inputs', () => {
      const list = normalizeRecipients([
        'Grace Chapel <Pastor@tbc.ng>',
        'pastor@tbc.ng',
        '  member@tbc.ng ',
        'not-an-email',
        '',
        null,
      ]);
      expect(list).toEqual(['Pastor@tbc.ng', 'member@tbc.ng']);
    });

    it('strips style/script blocks cleanly when generating plain text fallback', () => {
      const html = '<style>.a{color:red}</style><script>alert(1)</script><h2>Hello Church</h2><p>Line 1<br/>Line 2</p>';
      expect(htmlToPlainText(html)).toBe('Hello Church\nLine 1\nLine 2');
    });
  });

  describe('sendEmail default & provider routing', () => {
    it('routes system emails through platform Brevo when BREVO_API_KEY is configured', async () => {
      process.env.BREVO_API_KEY = 'xkeysib-platform-test';
      mockHttpsSequence([{ statusCode: 201, body: { messageId: '<brevo-1>' } }]);

      const result = await sendEmail({
        to: 'member@tbc.ng',
        subject: 'Welcome to ChurchOS',
        html: '<p>Welcome!</p>',
        replyTo: 'office@tbc.ng',
      });

      expect(result).toMatchObject({ provider: 'brevo', messageId: '<brevo-1>', accepted: ['member@tbc.ng'] });
      expect(https.request).toHaveBeenCalledTimes(1);
      const [url, opts] = https.request.mock.calls[0];
      expect(url).toBe('https://api.brevo.com/v3/smtp/email');
      expect(opts.headers['api-key']).toBe('xkeysib-platform-test');
      const sentPayload = JSON.parse(https.request.mock.results[0].value.write.mock.calls[0][0]);
      expect(sentPayload.to).toEqual([{ email: 'member@tbc.ng' }]);
      expect(sentPayload.replyTo).toEqual({ email: 'office@tbc.ng' });
    });

    it('falls back seamlessly to platform Brevo when church settings specify unconfigured smtp', async () => {
      process.env.BREVO_API_KEY = 'xkeysib-platform-test';
      mockHttpsSequence([{ statusCode: 201, body: { messageId: '<brevo-relay>' } }]);

      const result = await sendEmail(
        { to: 'pastor@tbc.ng', subject: 'Budget Alert', html: '<p>Submitted</p>' },
        { messaging: { email: { provider: 'smtp', smtpHost: '', smtpUser: '', fromName: 'TBC' } } }
      );

      expect(result.provider).toBe('brevo');
      expect(result.messageId).toBe('<brevo-relay>');
    });
  });

  describe('sendBrevoEmail batching & retry robustness', () => {
    it('chunks bulk broadcasts into private messageVersions batches', async () => {
      const recipients = Array.from({ length: BREVO_BATCH_SIZE + 12 }, (_, i) => `member${i}@tbc.ng`);
      mockHttpsSequence([
        { statusCode: 201, body: { messageIds: ['batch-1'] } },
        { statusCode: 201, body: { messageIds: ['batch-2'] } },
      ]);

      const res = await sendBrevoEmail(
        {
          fromEmail: 'noreply@tbc.ng',
          fromName: 'TBC',
          to: recipients,
          subject: 'Sunday Reminder',
          html: '<p>See you at 8am</p>',
        },
        'xkeysib-test'
      );

      expect(https.request).toHaveBeenCalledTimes(2);
      expect(res.batches).toBe(2);
      expect(res.accepted).toHaveLength(BREVO_BATCH_SIZE + 12);

      const batch1Payload = JSON.parse(https.request.mock.results[0].value.write.mock.calls[0][0]);
      const batch2Payload = JSON.parse(https.request.mock.results[1].value.write.mock.calls[0][0]);
      expect(batch1Payload.messageVersions).toHaveLength(BREVO_BATCH_SIZE);
      expect(batch2Payload.messageVersions).toHaveLength(12);
      expect(batch1Payload.to).toBeUndefined();
    });

    it('retries transient 429/503 responses and succeeds on recovery', async () => {
      mockHttpsSequence([
        { statusCode: 429, headers: { 'retry-after': '0' }, body: { message: 'Rate limited' } },
        { statusCode: 503, body: { message: 'Upstream busy' } },
        { statusCode: 201, body: { messageId: '<recovered>' } },
      ]);

      const res = await sendBrevoEmail(
        { fromEmail: 'noreply@tbc.ng', fromName: 'TBC', to: 'user@tbc.ng', subject: 'Hi', html: '<p>Hi</p>' },
        'xkeysib-test'
      );

      expect(https.request).toHaveBeenCalledTimes(3);
      expect(res.messageId).toBe('<recovered>');
    });

    it('fails fast on non-retryable 401 unauthorized API key error', async () => {
      mockHttpsSequence([{ statusCode: 401, body: { message: 'Key not found' } }]);

      await expect(
        sendBrevoEmail(
          { fromEmail: 'noreply@tbc.ng', fromName: 'TBC', to: 'user@tbc.ng', subject: 'Hi', html: '<p>Hi</p>' },
          'bad-key'
        )
      ).rejects.toThrow('Brevo API error (401): Key not found');
      expect(https.request).toHaveBeenCalledTimes(1);
    });
  });

  describe('failover & diagnostics', () => {
    it('fails over to platform Brevo if church Resend delivery fails during live send', async () => {
      process.env.BREVO_API_KEY = 'xkeysib-platform-backup';
      mockHttpsSequence([
        { statusCode: 500, body: { message: 'Resend outage' } },
        { statusCode: 201, body: { messageId: '<brevo-failover>' } },
      ]);

      const res = await sendEmail(
        { to: 'user@tbc.ng', subject: 'Receipt', html: '<p>Paid</p>' },
        { messaging: { email: { provider: 'resend', resendApiKey: 're_bad' } } }
      );

      expect(res).toMatchObject({ provider: 'brevo', failoverFrom: 'resend', messageId: '<brevo-failover>' });
    });

    it('does NOT silently fail over when strictProvider is true (Settings test)', async () => {
      process.env.BREVO_API_KEY = 'xkeysib-platform-backup';
      nodemailer.createTransport.mockReturnValue({
        sendMail: jest.fn().mockRejectedValue(new Error('Invalid login')),
      });

      await expect(
        sendEmail(
          { to: 'user@tbc.ng', subject: 'Test', html: '<p>Test</p>', strictProvider: true },
          { messaging: { email: { provider: 'smtp', smtpHost: 'mail.tbc.ng', smtpPort: '465', smtpUser: 'u', smtpPass: 'p' } } }
        )
      ).rejects.toThrow('Invalid login');
    });

    it('verifies Brevo connection status via /v3/account and inspects effective status', async () => {
      process.env.BREVO_API_KEY = 'xkeysib-platform';
      mockHttpsSequence([{ statusCode: 200, body: { email: 'relay@tbc.ng', companyName: 'TBC', plan: [] } }]);

      const health = await verifyBrevoConnection();
      expect(health).toMatchObject({ connected: true, email: 'relay@tbc.ng', companyName: 'TBC' });

      const status = getEmailServiceStatus({});
      expect(status).toMatchObject({
        effectiveProvider: 'brevo',
        platformBrevoConfigured: true,
      });
    });
  });
});
