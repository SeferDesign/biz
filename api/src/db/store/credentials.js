import { createHash } from 'node:crypto';
import { apiKeyPreview, hashApiKey } from './shared.js';

async function getApiKey(database, id, userId) {
  const [rows] = await database.execute(
    `SELECT id, user_id, label, key_preview, scope, last_used_at, created_at, updated_at
     FROM api_keys
     WHERE id = ? AND user_id = ? LIMIT 1`,
    [id, userId]
  );
  return rows[0];
}

export const credentialsMethods = {
  async getPasskeysByUser(userId) {
    const [rows] = await this.database.execute(
      `SELECT id, name, created_at FROM passkeys WHERE user_id = ? ORDER BY id`,
      [userId]
    );
    return rows;
  },

  async getPasskeyCredentialsByUser(userId) {
    const [rows] = await this.database.execute(
      'SELECT credential_id, transports FROM passkeys WHERE user_id = ? ORDER BY id',
      [userId]
    );
    return rows.map((row) => ({
      ...row,
      transports: typeof row.transports === 'string' ? JSON.parse(row.transports) : row.transports
    }));
  },

  async getPasskeyByCredentialId(credentialId) {
    const credentialHash = createHash('sha256').update(credentialId).digest();
    const [rows] = await this.database.execute(
      `SELECT user_id, credential_id, public_key, counter, transports
       FROM passkeys WHERE credential_id_hash = ? LIMIT 1`,
      [credentialHash]
    );
    const credential = rows[0];
    if (!credential) return undefined;
    return {
      ...credential,
      public_key: Buffer.from(credential.public_key),
      counter: Number(credential.counter),
      transports: typeof credential.transports === 'string' ? JSON.parse(credential.transports) : credential.transports
    };
  },

  async createPasskeyChallenge({ challenge_id, challenge, purpose, user_id = null }) {
    await this.database.execute('DELETE FROM webauthn_challenges WHERE expires_at <= CURRENT_TIMESTAMP');
    await this.database.execute(
      `INSERT INTO webauthn_challenges (challenge_id, challenge, purpose, user_id, expires_at)
       VALUES (?, ?, ?, ?, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 5 MINUTE))`,
      [challenge_id, challenge, purpose, user_id]
    );
  },

  async consumePasskeyChallenge(challengeId, purpose, userId = null) {
    const [rows] = await this.database.execute(
      `SELECT challenge FROM webauthn_challenges
       WHERE challenge_id = ? AND purpose = ? AND user_id <=> ? AND expires_at > CURRENT_TIMESTAMP LIMIT 1`,
      [challengeId, purpose, userId]
    );
    if (!rows[0]) return undefined;
    const [result] = await this.database.execute(
      'DELETE FROM webauthn_challenges WHERE challenge_id = ? AND purpose = ? AND user_id <=> ? AND expires_at > CURRENT_TIMESTAMP',
      [challengeId, purpose, userId]
    );
    return result.affectedRows === 1 ? rows[0] : undefined;
  },

  async createPasskey(userId, { credential_id, public_key, counter, transports, name }) {
    const credentialHash = createHash('sha256').update(credential_id).digest();
    const [result] = await this.database.execute(
      `INSERT INTO passkeys (user_id, credential_id, credential_id_hash, public_key, counter, transports, name)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [userId, credential_id, credentialHash, public_key, counter, JSON.stringify(transports || []), name]
    );
    const [rows] = await this.database.execute(
      'SELECT id, name, created_at FROM passkeys WHERE id = ? AND user_id = ? LIMIT 1',
      [result.insertId, userId]
    );
    return rows[0];
  },

  async updatePasskeyCounter(credentialId, counter) {
    const credentialHash = createHash('sha256').update(credentialId).digest();
    await this.database.execute(
      'UPDATE passkeys SET counter = ? WHERE credential_id_hash = ?',
      [counter, credentialHash]
    );
  },

  async deletePasskey(userId, id) {
    const [result] = await this.database.execute(
      'DELETE FROM passkeys WHERE id = ? AND user_id = ?',
      [id, userId]
    );
    return result.affectedRows > 0;
  },

  async getApiKeysByUser(userId) {
    const [rows] = await this.database.execute(
      `SELECT id, user_id, label, key_preview, scope, last_used_at, created_at, updated_at
       FROM api_keys
       WHERE user_id = ?
       ORDER BY id DESC`,
      [userId]
    );
    return rows;
  },

  // Returns the new key with its value as `key`: the only time the value is available, because only its digest is stored.
  async createApiKey(userId, { label, key, scope = 'read write' }) {
    const [result] = await this.database.execute(
      'INSERT INTO api_keys (user_id, label, key_value, key_preview, scope) VALUES (?, ?, ?, ?, ?)',
      [userId, label, hashApiKey(key), apiKeyPreview(key), scope]
    );
    return { ...await getApiKey(this.database, result.insertId, userId), key };
  },

  // Changing `key` rotates it; the response then carries the new value as `key`.
  async updateApiKey(userId, id, input) {
    const fields = [];
    const values = [];
    if (input.label !== undefined) {
      fields.push('label = ?');
      values.push(input.label);
    }
    if (input.key !== undefined) {
      fields.push('key_value = ?', 'key_preview = ?');
      values.push(hashApiKey(input.key), apiKeyPreview(input.key));
    }
    if (input.scope !== undefined) {
      fields.push('scope = ?');
      values.push(input.scope);
    }
    if (!fields.length) return null;
    await this.database.execute(
      `UPDATE api_keys SET ${fields.join(', ')} WHERE id = ? AND user_id = ?`,
      [...values, id, userId]
    );
    const updated = await getApiKey(this.database, id, userId);
    return updated && input.key !== undefined ? { ...updated, key: input.key } : updated;
  },

  async deleteApiKey(userId, id) {
    const [result] = await this.database.execute(
      'DELETE FROM api_keys WHERE id = ? AND user_id = ?',
      [id, userId]
    );
    return result.affectedRows > 0;
  },

  // Cuts off everything that can act as the user without a sign-in: their API keys and the apps they connected with OAuth.
  async revokeUserApiAccess(userId) {
    await this.database.execute('DELETE FROM api_keys WHERE user_id = ?', [userId]);
    await this.database.execute('UPDATE oauth_grants SET revoked_at = UTC_TIMESTAMP() WHERE user_id = ? AND revoked_at IS NULL', [userId]);
  },

  // Records the use of a key (at most every 5 minutes, as for sessions) and returns { scope }, or undefined when there is no
  // such key.
  async touchApiKeyLastUsed(key) {
    const digest = hashApiKey(key);
    const [rows] = await this.database.execute('SELECT scope FROM api_keys WHERE key_value = ? LIMIT 1', [digest]);
    if (!rows[0]) return undefined;
    await this.database.execute(
      `UPDATE api_keys SET last_used_at = CURRENT_TIMESTAMP
       WHERE key_value = ? AND (last_used_at IS NULL OR last_used_at < DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 5 MINUTE))`,
      [digest]
    );
    return { scope: rows[0].scope };
  },
};
