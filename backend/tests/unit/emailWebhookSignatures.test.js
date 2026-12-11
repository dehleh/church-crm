const crypto = require('crypto');
const { verifyResend, verifySendGrid, normalizedEvents } = require('../../src/controllers/emailWebhookController');

describe('email provider webhook validation', () => {
  it('verifies Resend Svix signatures and rejects altered payloads', () => {
    const rawBody = Buffer.from('{"type":"email.delivered","data":{"email_id":"msg-1","to":["person@example.com"]}}');
    const id = 'evt-1';
    const timestamp = String(Math.floor(Date.now() / 1000));
    const key = crypto.randomBytes(32);
    const secret = `whsec_${key.toString('base64')}`;
    const signature = crypto.createHmac('sha256', key)
      .update(`${id}.${timestamp}.${rawBody.toString('utf8')}`)
      .digest('base64');
    const req = {
      headers: { 'svix-id': id, 'svix-timestamp': timestamp, 'svix-signature': `v1,${signature}` },
      rawBody,
    };

    expect(verifyResend(req, secret)).toBe(true);
    expect(verifyResend({ ...req, rawBody: Buffer.from('altered') }, secret)).toBe(false);
    expect(normalizedEvents('resend', JSON.parse(rawBody), req)[0]).toMatchObject({
      type: 'delivered', email: 'person@example.com', messageId: 'msg-1',
    });
  });

  it('verifies SendGrid ECDSA signatures over timestamp and raw payload', () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const rawBody = Buffer.from('[{"event":"delivered","email":"person@example.com","sg_event_id":"evt-2"}]');
    const signature = crypto.sign('sha256', Buffer.concat([Buffer.from(timestamp), rawBody]), privateKey).toString('base64');
    const req = {
      headers: {
        'x-twilio-email-event-webhook-signature': signature,
        'x-twilio-email-event-webhook-timestamp': timestamp,
      },
      rawBody,
    };

    expect(verifySendGrid(req, publicKey.export({ type: 'spki', format: 'pem' }))).toBe(true);
    expect(verifySendGrid({ ...req, rawBody: Buffer.from('altered') }, publicKey.export({ type: 'spki', format: 'pem' }))).toBe(false);
    expect(normalizedEvents('sendgrid', JSON.parse(rawBody), req)[0]).toMatchObject({
      id: 'evt-2', type: 'delivered', email: 'person@example.com',
    });
  });
});
