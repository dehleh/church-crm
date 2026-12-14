const { Pool } = require('pg');
const logger = require('./logger');
require('dotenv').config();

// Support Railway's DATABASE_URL or individual env vars
const isProduction = process.env.NODE_ENV === 'production';
const encodedDbSslCa = process.env.DB_CA_CERT_BASE64;
const configuredDbSslCa = encodedDbSslCa
  ? Buffer.from(encodedDbSslCa, 'base64').toString('utf8')
  : process.env.DB_CA_CERT || process.env.DATABASE_CA_CERT;
// Railway variables are commonly pasted with literal \n sequences. Convert
// those to real PEM line breaks before handing the certificate to Node TLS.
const dbSslCa = configuredDbSslCa
  ? configuredDbSslCa.replace(/\\r?\\n/g, '\n').replace(/\r\n/g, '\n').trim()
  : undefined;
const sslRejectUnauthorized = process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false' || Boolean(dbSslCa);

function connectionStringWithExplicitSsl(rawConnectionString) {
  if (!rawConnectionString) return rawConnectionString;
  try {
    const databaseUrl = new URL(rawConnectionString);
    // node-postgres replaces the ssl object when SSL parameters are present in
    // the URL. Strip them so the CA and verification policy below are applied.
    for (const parameter of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey']) {
      databaseUrl.searchParams.delete(parameter);
    }
    return databaseUrl.toString();
  } catch {
    return rawConnectionString;
  }
}

if (isProduction && process.env.DATABASE_URL && (process.env.DB_SSL === 'false' || !sslRejectUnauthorized)) {
  logger.warn('PostgreSQL transport security is disabled or its certificate is not verified. Configure TLS certificate verification for production.');
}

const poolConfig = process.env.DATABASE_URL
  ? {
      connectionString: connectionStringWithExplicitSsl(process.env.DATABASE_URL),
      ssl: process.env.DB_SSL === 'false'
        ? false
        : {
            rejectUnauthorized: sslRejectUnauthorized,
            ...(dbSslCa ? { ca: dbSslCa } : {}),
          },
    }
  : {
      host: process.env.DB_HOST || 'localhost',
      port: parseInt(process.env.DB_PORT) || 5432,
      database: process.env.DB_NAME || 'church_crm',
      user: process.env.DB_USER || 'postgres',
      password: process.env.DB_PASSWORD,
    };

const pool = new Pool({
  ...poolConfig,
  max: parseInt(process.env.DB_POOL_MAX) || 30,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
  statement_timeout: parseInt(process.env.DB_STATEMENT_TIMEOUT || '15000', 10),
});

pool.on('error', (err) => {
  logger.error('Unexpected error on idle client', { error: err.message });
});

const query = async (text, params) => {
  const start = Date.now();
  const res = await pool.query(text, params);
  const duration = Date.now() - start;
  logger.debug('executed query', { text: text.substring(0, 100), duration, rows: res.rowCount });
  return res;
};

const getClient = () => pool.connect();

const healthCheck = async () => {
  const res = await pool.query('SELECT 1');
  return !!res;
};

module.exports = { query, getClient, pool, healthCheck };
