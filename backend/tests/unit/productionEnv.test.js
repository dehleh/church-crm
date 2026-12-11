const crypto = require('crypto');
const { validateEnv } = require('../../src/config/env');

describe('production environment validation', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://user:password@db.example/churchos',
      JWT_SECRET: 'a-production-jwt-secret-longer-than-thirty-two-characters',
      JWT_REFRESH_SECRET: 'a-different-production-refresh-secret-longer-than-32-chars',
      CREDENTIAL_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
      REDIS_URL: 'redis://redis.example:6379',
      APP_URL: 'https://church.example.org',
    };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('accepts strong distinct keys and durable production dependencies', () => {
    expect(() => validateEnv()).not.toThrow();
  });

  it('rejects missing Redis, weak secrets, and insecure database TLS', () => {
    delete process.env.REDIS_URL;
    expect(() => validateEnv()).toThrow(/REDIS_URL/);

    process.env.REDIS_URL = 'redis://redis.example:6379';
    process.env.JWT_REFRESH_SECRET = process.env.JWT_SECRET;
    expect(() => validateEnv()).toThrow(/must differ/);

    process.env.JWT_REFRESH_SECRET = 'a-different-production-refresh-secret-longer-than-32-chars';
    process.env.DB_SSL = 'false';
    expect(() => validateEnv()).toThrow(/must use TLS/);
  });
});
