require('dotenv').config();
const { pool } = require('../config/database');
const { decryptSecretsDeep, encryptSecretsDeep } = require('../services/credentialCrypto');

async function rotateProviderCredentials() {
  const oldKey = process.env.CREDENTIAL_ENCRYPTION_KEY_OLD;
  const newKey = process.env.CREDENTIAL_ENCRYPTION_KEY_NEW;
  if (!oldKey || !newKey) throw new Error('Set CREDENTIAL_ENCRYPTION_KEY_OLD and CREDENTIAL_ENCRYPTION_KEY_NEW');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT id, settings, payment_settings FROM churches FOR UPDATE');
    process.env.CREDENTIAL_ENCRYPTION_KEY = oldKey;
    for (const church of rows) {
      const settings = decryptSecretsDeep(church.settings || {});
      const paymentSettings = decryptSecretsDeep(church.payment_settings || {});
      process.env.CREDENTIAL_ENCRYPTION_KEY = newKey;
      await client.query(
        'UPDATE churches SET settings = $2, payment_settings = $3 WHERE id = $1',
        [church.id, JSON.stringify(encryptSecretsDeep(settings, { required: true })), JSON.stringify(encryptSecretsDeep(paymentSettings, { required: true }))]
      );
      process.env.CREDENTIAL_ENCRYPTION_KEY = oldKey;
    }
    await client.query('COMMIT');
    console.log(`Rotated provider and payment credentials for ${rows.length} churches.`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) {
  rotateProviderCredentials().catch((err) => {
    console.error('Credential key rotation failed:', err.message);
    process.exitCode = 1;
  });
}

module.exports = { rotateProviderCredentials };