require('dotenv').config();
const { pool } = require('../config/database');
const { encryptSecretsDeep } = require('../services/credentialCrypto');

async function migrateProviderCredentials() {
  if (!process.env.CREDENTIAL_ENCRYPTION_KEY) {
    throw new Error('Set CREDENTIAL_ENCRYPTION_KEY before migrating provider credentials');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT id, settings, payment_settings FROM churches FOR UPDATE');
    let changed = 0;
    for (const church of rows) {
      const settings = encryptSecretsDeep(church.settings || {}, { required: true });
      const paymentSettings = encryptSecretsDeep(church.payment_settings || {}, { required: true });
      await client.query(
        'UPDATE churches SET settings = $2, payment_settings = $3 WHERE id = $1',
        [church.id, JSON.stringify(settings), JSON.stringify(paymentSettings)]
      );
      changed += 1;
    }
    await client.query('COMMIT');
    console.log(`Encrypted provider and payment credentials for ${changed} churches.`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) {
  migrateProviderCredentials().catch((err) => {
    console.error('Credential encryption migration failed:', err.message);
    process.exitCode = 1;
  });
}

module.exports = { migrateProviderCredentials };