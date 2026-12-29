import { randomUUID } from 'node:crypto';
import { billingEmail } from '../src/people.js';
import { recurringDate } from '../src/recurring/schedule.js';
import { collectDueInvoiceRuns } from '../src/recurring/invoice-schedule.js';
import { businessTime } from '../src/date.js';
import { businessDate } from '../src/date.js';
import { apiKeyPreview, hashApiKey } from '../src/db/store/shared.js';

// What the store hands back for a key: everything but the stored digest.
const publicApiKey = ({ key: _digest, ...rest }) => rest;

const initialSnapshot = {
  invoices: [
    { id: 1, client_id: 1, status: 'draft', total: 1200, cost: 1200, currency: 'USD', date: '2025-01-10', created_at: '2025-01-10T00:00:00Z' },
    { id: 2, client_id: 2, status: 'sent', total: 980.5, cost: 980.5, currency: 'USD', date: '2025-02-05', created_at: '2025-02-05T00:00:00Z' },
    { id: 3, client_id: 1, status: 'paid', total: 2150, cost: 2150, currency: 'USD', date: '2025-03-01', paiddate: '2025-03-15', paid: true, created_at: '2025-03-01T00:00:00Z' }
  ],
  clients: [
    { id: 1, name: 'Acme Inc.', email: 'billing@acme.com', people: [{ name: 'Acme Billing', email: 'billing@acme.com', include_on_invoices: true }], payment_terms: 'Net 15', created_at: '2025-01-01T00:00:00Z' },
    { id: 2, name: 'Northwind', email: 'finance@northwind.example', people: [{ name: 'Northwind Finance', email: 'finance@northwind.example', include_on_invoices: true }], payment_terms: 'Net 15', created_at: '2025-01-02T00:00:00Z' }
  ],
  lines: [
    { id: 1, invoice_id: 1, description: 'Design retainer', amount: 600, total: 600 },
    { id: 2, invoice_id: 1, description: 'Development sprint', amount: 600, total: 600 },
    { id: 3, invoice_id: 2, description: 'Consulting hours', amount: 980.5, total: 980.5 }
  ],
  vendors: [
    { id: 1, name: 'Adobe', category: 'Software', notes: '' },
    { id: 2, name: 'Office Depot', category: 'Supplies', notes: '' }
  ],
  expenses: [
    { id: 1, name: 'Creative Cloud', vendor_id: 1, date: '2025-01-15', cost: 59.99, account: 'Business', notes: '' },
    { id: 2, name: 'Printer paper', vendor_id: 2, date: '2025-02-10', cost: 42.5, account: 'Business', notes: '' }
  ],
  years: [
    { id: 1, year: 2025, taxrate: 0.25, goal_year: 24000, goals_months: Array(12).fill(2000) },
    { id: 2, year: 2024, taxrate: 0.25, goal_year: 24000, goals_months: Array(12).fill(2000) }
  ]
};

export function createMemoryStore() {
  const snapshot = structuredClone(initialSnapshot);
  const invoiceEmailSends = [];
  const invoiceTemplates = [];
  const invoicePayments = [];
  const recurringExpenseRules = [];
  const recurringInvoiceRules = [];
  const timeEntries = [];
  const withClientName = (entry) => {
    const { changed_at: changedAt, ...visible } = entry;
    return { ...visible, client_name: snapshot.clients.find((client) => client.id === entry.client_id)?.name ?? null };
  };
  const triageDismissals = [];
  const history = [];
  const users = [];
  const userSessions = [];
  const apiKeys = [];
  const oauthClients = [];
  const oauthCodes = [];
  const oauthGrants = [];
  const oauthTokens = [];
  const oauthDeviceCodes = [];
  const passkeys = [];
  const passkeyChallenges = new Map();
  return {
    users,
    userSessions,
    oauthTokens,
    oauthDeviceCodes,
    invoicePayments,
    recurringExpenseRules,
    recurringInvoiceRules,
    history,
    async getClientAccess(id) {
      const client = snapshot.clients.find((item) => item.id === Number(id));
      return client ? { id: client.id, access_token: client.access_token } : undefined;
    },
    async getInvoiceAccess(id) {
      const invoice = snapshot.invoices.find((item) => item.id === Number(id));
      return invoice ? { id: invoice.id, client_id: invoice.client_id, access_token: invoice.access_token, status: invoice.status, paid: invoice.paid } : undefined;
    },
    async hasClient(id) {
      return snapshot.clients.some((item) => item.id === Number(id));
    },
    async hasVendor(id) {
      return snapshot.vendors.some((item) => item.id === Number(id));
    },
    async hasInvoice(id) {
      return snapshot.invoices.some((item) => item.id === Number(id));
    },
    async getClientName(id) {
      const client = snapshot.clients.find((item) => item.id === Number(id));
      return client ? { name: client.name } : undefined;
    },
    async getInvoiceLine(invoiceId, id) {
      return snapshot.lines.find((item) => item.invoice_id === Number(invoiceId) && item.id === Number(id));
    },
    async getClientInvoices(clientId, { includeDrafts = false } = {}) {
      return snapshot.invoices.filter((invoice) => invoice.client_id === Number(clientId) &&
        (includeDrafts || invoice.paid || invoice.status !== 'draft'))
        .toSorted((left, right) => String(right.date || '').localeCompare(String(left.date || '')) || right.id - left.id);
    },
    async getUserByEmail(email) {
      return users.find((user) => user.email.toLowerCase() === email.toLowerCase());
    },
    async getPasswordResetUser(email) {
      const user = await this.getUserByEmail(email);
      return user ? { id: user.id, email: user.email } : undefined;
    },
    async getUserPassword(id) {
      const user = users.find((item) => item.id === Number(id));
      return user ? { id: user.id, encrypted_password: user.encrypted_password } : undefined;
    },
    async getUserProfile(id) {
      const user = users.find((item) => item.id === Number(id));
      return user ? {
        id: user.id,
        email: user.email,
        first_name: user.first_name || '',
        last_name: user.last_name || ''
      } : undefined;
    },
    async createUserSession(userId, tokenHash, ttlSeconds, userAgent = '') {
      const session = {
        id: Math.max(0, ...userSessions.map((item) => item.id)) + 1,
        user_id: Number(userId),
        token_hash: tokenHash,
        user_agent: String(userAgent).slice(0, 512),
        created_at: new Date().toISOString(),
        last_used_at: null,
        expires_at: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
        revoked_at: null
      };
      userSessions.push(session);
      return session.id;
    },
    async getUserSessionByTokenHash(tokenHash) {
      const session = userSessions.find((item) => item.token_hash === tokenHash &&
        !item.revoked_at && new Date(item.expires_at).getTime() > Date.now());
      const user = session && users.find((item) => item.id === session.user_id);
      if (!session || !user) return null;
      session.last_used_at = new Date().toISOString();
      return {
        session_id: session.id,
        id: user.id,
        email: user.email,
        first_name: user.first_name || '',
        last_name: user.last_name || ''
      };
    },
    async getUserSessions(userId) {
      return userSessions
        .filter((item) => item.user_id === Number(userId) && !item.revoked_at && new Date(item.expires_at).getTime() > Date.now())
        .sort((left, right) => String(right.last_used_at || right.created_at).localeCompare(String(left.last_used_at || left.created_at)))
        .map(({ id, user_agent, created_at, last_used_at, expires_at }) => ({ id, user_agent, created_at, last_used_at, expires_at }));
    },
    async revokeUserSession(userId, sessionId) {
      const session = userSessions.find((item) => item.id === Number(sessionId) && item.user_id === Number(userId) && !item.revoked_at);
      if (!session) return false;
      session.revoked_at = new Date().toISOString();
      return true;
    },
    async revokeUserSessions(userId, exceptSessionId = null) {
      let revoked = 0;
      for (const session of userSessions) {
        if (session.user_id !== Number(userId) || session.revoked_at ||
            (exceptSessionId != null && session.id === Number(exceptSessionId))) continue;
        session.revoked_at = new Date().toISOString();
        revoked += 1;
      }
      return revoked;
    },
    async updateUserProfile(id, { first_name, last_name }) {
      const user = users.find((item) => item.id === Number(id));
      if (!user) return undefined;
      user.first_name = first_name;
      user.last_name = last_name;
      return {
        id: user.id,
        email: user.email,
        first_name: user.first_name || '',
        last_name: user.last_name || ''
      };
    },
    async updateUserPassword(id, encryptedPassword, currentSessionId = null) {
      const user = users.find((item) => item.id === Number(id));
      if (user) Object.assign(user, { encrypted_password: encryptedPassword, reset_password_token: null, reset_password_sent_at: null });
      await this.revokeUserSessions(id, currentSessionId);
    },
    async createPasswordReset(id, tokenDigest) {
      const user = users.find((item) => item.id === Number(id));
      if (user) Object.assign(user, { reset_password_token: tokenDigest, reset_password_sent_at: new Date() });
    },
    async consumePasswordReset(tokenDigest, encryptedPassword) {
      const user = users.find((item) => item.reset_password_token === tokenDigest);
      if (!user || !user.reset_password_sent_at || Date.now() - new Date(user.reset_password_sent_at).getTime() > 6 * 60 * 60 * 1000) return false;
      Object.assign(user, { encrypted_password: encryptedPassword, reset_password_token: null, reset_password_sent_at: null });
      await this.revokeUserSessions(user.id);
      await this.revokeUserApiAccess(user.id);
      return true;
    },
    async recordUserSignIn() {},
    async consumeUserOtp(id, timestep) {
      const user = users.find((item) => item.id === Number(id));
      if (!user || Number(user.consumed_timestep ?? 0) >= timestep) return false;
      user.consumed_timestep = timestep;
      return true;
    },
    async getUserOtpSettings(id) {
      const user = users.find((item) => item.id === Number(id));
      return user ? {
        id: user.id,
        otp_required_for_login: user.otp_required_for_login,
        encrypted_otp_secret: user.encrypted_otp_secret,
        encrypted_otp_secret_iv: user.encrypted_otp_secret_iv,
        encrypted_otp_secret_salt: user.encrypted_otp_secret_salt,
        consumed_timestep: user.consumed_timestep
      } : undefined;
    },
    async saveUserOtpSecret(id, secret) {
      const user = users.find((item) => item.id === Number(id));
      if (!user || user.otp_required_for_login) return false;
      Object.assign(user, secret, { consumed_timestep: null });
      return true;
    },
    async enableUserOtp(id) {
      const user = users.find((item) => item.id === Number(id));
      if (!user || !user.encrypted_otp_secret) return false;
      user.otp_required_for_login = true;
      return true;
    },
    async disableUserOtp(id) {
      const user = users.find((item) => item.id === Number(id));
      if (user) Object.assign(user, {
        otp_required_for_login: false,
        encrypted_otp_secret: null,
        encrypted_otp_secret_iv: null,
        encrypted_otp_secret_salt: null,
        consumed_timestep: null
      });
    },
    async getPasskeysByUser(userId) {
      return passkeys.filter((passkey) => passkey.user_id === Number(userId)).map(({ id, name, created_at }) => ({ id, name, created_at }));
    },
    async getPasskeyCredentialsByUser(userId) {
      return passkeys.filter((passkey) => passkey.user_id === Number(userId));
    },
    async getPasskeyByCredentialId(credentialId) {
      return passkeys.find((passkey) => passkey.credential_id === credentialId);
    },
    async createPasskeyChallenge(challenge) {
      passkeyChallenges.set(challenge.challenge_id, {
        ...challenge,
        user_id: challenge.user_id ?? null,
        expires_at: Date.now() + 5 * 60 * 1000
      });
    },
    async consumePasskeyChallenge(challengeId, purpose, userId = null) {
      const challenge = passkeyChallenges.get(challengeId);
      if (!challenge || challenge.purpose !== purpose || challenge.user_id !== userId || challenge.expires_at <= Date.now()) return undefined;
      passkeyChallenges.delete(challengeId);
      return challenge;
    },
    async createPasskey(userId, passkey) {
      if (passkeys.some((item) => item.credential_id === passkey.credential_id)) {
        const error = new Error('Duplicate passkey');
        error.code = 'ER_DUP_ENTRY';
        throw error;
      }
      const created = {
        id: Math.max(0, ...passkeys.map((item) => item.id)) + 1,
        user_id: Number(userId),
        ...passkey,
        created_at: new Date().toISOString()
      };
      passkeys.push(created);
      return { id: created.id, name: created.name, created_at: created.created_at };
    },
    async updatePasskeyCounter(credentialId, counter) {
      const passkey = passkeys.find((item) => item.credential_id === credentialId);
      if (passkey) passkey.counter = counter;
    },
    async deletePasskey(userId, id) {
      const index = passkeys.findIndex((passkey) => passkey.id === Number(id) && passkey.user_id === Number(userId));
      if (index < 0) return false;
      passkeys.splice(index, 1);
      return true;
    },
    async getApiKeysByUser(userId) {
      return apiKeys
        .filter((key) => key.user_id === Number(userId))
        .sort((left, right) => right.id - left.id)
        .map(publicApiKey);
    },
    async createApiKey(userId, input) {
      const digest = hashApiKey(input.key);
      if (apiKeys.some((item) => item.key === digest)) {
        const error = new Error('Duplicate entry');
        error.code = 'ER_DUP_ENTRY';
        throw error;
      }
      const now = new Date().toISOString();
      const apiKey = {
        id: Math.max(0, ...apiKeys.map((item) => item.id)) + 1,
        user_id: Number(userId),
        label: input.label,
        key: digest,
        key_preview: apiKeyPreview(input.key),
        scope: input.scope ?? 'read write',
        last_used_at: null,
        created_at: now,
        updated_at: now
      };
      apiKeys.push(apiKey);
      return { ...publicApiKey(apiKey), key: input.key };
    },
    async updateApiKey(userId, id, updates) {
      const apiKey = apiKeys.find((item) => item.id === Number(id) && item.user_id === Number(userId));
      if (!apiKey) return undefined;
      const nextDigest = updates.key === undefined ? apiKey.key : hashApiKey(updates.key);
      if (nextDigest !== apiKey.key && apiKeys.some((item) => item.key === nextDigest)) {
        const error = new Error('Duplicate entry');
        error.code = 'ER_DUP_ENTRY';
        throw error;
      }
      Object.assign(apiKey, {
        ...(updates.label === undefined ? {} : { label: updates.label }),
        ...(updates.key === undefined ? {} : { key: nextDigest, key_preview: apiKeyPreview(updates.key) }),
        ...(updates.scope === undefined ? {} : { scope: updates.scope }),
        updated_at: new Date().toISOString()
      });
      return updates.key === undefined ? publicApiKey(apiKey) : { ...publicApiKey(apiKey), key: updates.key };
    },
    async deleteApiKey(userId, id) {
      const index = apiKeys.findIndex((item) => item.id === Number(id) && item.user_id === Number(userId));
      if (index === -1) return false;
      apiKeys.splice(index, 1);
      return true;
    },
    async revokeUserApiAccess(userId) {
      for (let index = apiKeys.length - 1; index >= 0; index -= 1) {
        if (apiKeys[index].user_id === Number(userId)) apiKeys.splice(index, 1);
      }
      for (const grant of oauthGrants) {
        if (grant.user_id === Number(userId) && !grant.revoked_at) grant.revoked_at = new Date().toISOString();
      }
    },
    async touchApiKeyLastUsed(key) {
      const digest = hashApiKey(key);
      const apiKey = apiKeys.find((item) => item.key === digest);
      if (!apiKey) return undefined;
      if (!apiKey.last_used_at || Date.now() - Date.parse(apiKey.last_used_at) > 5 * 60_000) {
        apiKey.last_used_at = new Date().toISOString();
        apiKey.updated_at = new Date().toISOString();
      }
      return { scope: apiKey.scope };
    },
    async createOAuthClient(input) {
      const client = { ...input, created_at: new Date().toISOString() };
      oauthClients.push(client);
      return client;
    },
    async getOAuthClient(clientId) {
      return oauthClients.find((client) => client.client_id === clientId);
    },
    async createOAuthAuthorizationCode({ ttlSeconds, ...code }) {
      oauthCodes.push({ ...code, resource: code.resource ?? null, expires_at: Date.now() + ttlSeconds * 1000 });
    },
    async consumeOAuthAuthorizationCode(codeHash) {
      const index = oauthCodes.findIndex((code) => code.code_hash === codeHash && code.expires_at > Date.now());
      if (index < 0) return undefined;
      const [{ code_hash: removed, expires_at: expired, ...code }] = oauthCodes.splice(index, 1);
      return code;
    },
    async createOAuthGrant({ user_id, client_id, scope }) {
      const grant = {
        id: Math.max(0, ...oauthGrants.map((item) => item.id)) + 1,
        user_id: Number(user_id),
        client_id,
        scope,
        created_at: new Date().toISOString(),
        last_used_at: null,
        revoked_at: null
      };
      oauthGrants.push(grant);
      return grant.id;
    },
    async createOAuthToken({ token_hash, grant_id, kind, ttlSeconds }) {
      oauthTokens.push({ token_hash, grant_id, kind, expires_at: Date.now() + ttlSeconds * 1000, used_at: null });
    },
    async getOAuthAccessToken(tokenHash) {
      const token = oauthTokens.find((item) => item.token_hash === tokenHash && item.kind === 'access' && item.expires_at > Date.now());
      const grant = token && oauthGrants.find((item) => item.id === token.grant_id && !item.revoked_at);
      if (!grant) return undefined;
      grant.last_used_at = new Date().toISOString();
      return { grant_id: grant.id, user_id: grant.user_id, client_id: grant.client_id, scope: grant.scope };
    },
    async getOAuthRefreshToken(tokenHash) {
      const token = oauthTokens.find((item) => item.token_hash === tokenHash && item.kind === 'refresh' && item.expires_at > Date.now());
      const grant = token && oauthGrants.find((item) => item.id === token.grant_id);
      return grant && {
        grant_id: grant.id,
        user_id: grant.user_id,
        client_id: grant.client_id,
        scope: grant.scope,
        used_at: token.used_at,
        used_seconds_ago: token.used_at ? Math.floor((Date.now() - Date.parse(token.used_at)) / 1000) : null,
        revoked_at: grant.revoked_at
      };
    },
    async useOAuthRefreshToken(tokenHash) {
      const token = oauthTokens.find((item) => item.token_hash === tokenHash && item.used_at === null);
      if (!token) return false;
      token.used_at = new Date().toISOString();
      return true;
    },
    async getOAuthGrantsByUser(userId) {
      return oauthGrants
        .filter((grant) => grant.user_id === Number(userId) && !grant.revoked_at)
        .map((grant) => ({
          id: grant.id,
          client_id: grant.client_id,
          client_name: oauthClients.find((client) => client.client_id === grant.client_id)?.client_name,
          scope: grant.scope,
          created_at: grant.created_at,
          last_used_at: grant.last_used_at
        }))
        .sort((left, right) => right.id - left.id);
    },
    async revokeOAuthGrant(userId, id) {
      const grant = oauthGrants.find((item) => item.id === Number(id) && item.user_id === Number(userId) && !item.revoked_at);
      if (!grant) return false;
      grant.revoked_at = new Date().toISOString();
      return true;
    },
    async revokeOAuthGrantById(id) {
      const grant = oauthGrants.find((item) => item.id === Number(id) && !item.revoked_at);
      if (!grant) return false;
      grant.revoked_at = new Date().toISOString();
      return true;
    },
    async revokeOAuthGrantByToken(tokenHash) {
      const token = oauthTokens.find((item) => item.token_hash === tokenHash);
      return token ? this.revokeOAuthGrantById(token.grant_id) : false;
    },
    async createOAuthDeviceCode({ ttlSeconds, ...code }) {
      if (oauthDeviceCodes.some((item) => item.user_code === code.user_code)) {
        const error = new Error('Duplicate entry');
        error.code = 'ER_DUP_ENTRY';
        throw error;
      }
      oauthDeviceCodes.push({ ...code, status: 'pending', user_id: null, granted_scope: null, expires_at: Date.now() + ttlSeconds * 1000, last_polled_at: null });
    },
    async getOAuthDeviceCodeByUserCode(userCode) {
      const code = oauthDeviceCodes.find((item) => item.user_code === userCode && item.expires_at > Date.now());
      return code && { user_code: code.user_code, client_id: code.client_id, scope: code.scope, status: code.status };
    },
    async decideOAuthDeviceCode(userCode, { user_id, approved, granted_scope }) {
      const code = oauthDeviceCodes.find((item) => item.user_code === userCode && item.status === 'pending' && item.expires_at > Date.now());
      if (!code) return false;
      Object.assign(code, { status: approved ? 'approved' : 'denied', user_id, granted_scope: approved ? granted_scope : null });
      return true;
    },
    async pollOAuthDeviceCode(deviceCodeHash) {
      const code = oauthDeviceCodes.find((item) => item.device_code_hash === deviceCodeHash && item.expires_at > Date.now());
      if (!code) return undefined;
      const secondsSincePoll = code.last_polled_at === null ? null : Math.floor((Date.now() - code.last_polled_at) / 1000);
      code.last_polled_at = Date.now();
      return { client_id: code.client_id, status: code.status, user_id: code.user_id, granted_scope: code.granted_scope, seconds_since_poll: secondsSincePoll };
    },
    async consumeOAuthDeviceCode(deviceCodeHash) {
      const index = oauthDeviceCodes.findIndex((item) => item.device_code_hash === deviceCodeHash && item.status !== 'pending');
      if (index < 0) return false;
      oauthDeviceCodes.splice(index, 1);
      return true;
    },
    async getSnapshot(selection) {
      const records = {
        ...snapshot,
        clients: sortClientsByRecentActivity(snapshot.clients, snapshot.invoices)
      };
      if (!selection) return records;
      return Object.fromEntries(Object.entries(records).map(([table, rows]) => [table,
        !selection[table] ? [] : selection[table] === true ? rows : rows.map((row) =>
          Object.fromEntries(selection[table].map((field) => [field, row[field]])))
      ]));
    },
    async recordHistory(entry) {
      const record = {
        id: Math.max(0, ...history.map((item) => item.id)) + 1,
        created_at: new Date().toISOString(),
        ...structuredClone(entry)
      };
      history.push(record);
      return record.id;
    },
    async listHistory({ entityType, entityId, pageSize, offset }) {
      const filtered = history.filter((record) =>
        (!entityType || record.entity_type === entityType) &&
        (!entityId || record.entity_id === Number(entityId))
      ).toSorted((left, right) => String(right.created_at).localeCompare(String(left.created_at)) || right.id - left.id);
      const items = filtered.slice(offset, offset + pageSize).map((record) => {
        const collection = { client: 'clients', expense: 'expenses', vendor: 'vendors', invoice: 'invoices' }[record.entity_type];
        const entity = record.entity_type === 'time_entry'
          ? timeEntries.find((item) => item.id === record.entity_id)
          : snapshot[collection]?.find((item) => item.id === record.entity_id);
        const actor = users.find((user) => user.id === record.actor_user_id);
        return {
          ...record,
          actor_first_name: actor?.first_name ?? null,
          actor_last_name: actor?.last_name ?? null,
          entity_name: entity?.name ?? null,
          client_name: ['invoice', 'time_entry'].includes(record.entity_type)
            ? snapshot.clients.find((client) => client.id === entity?.client_id)?.name ?? null : null,
          vendor_name: record.entity_type === 'expense'
            ? snapshot.vendors.find((vendor) => vendor.id === entity?.vendor_id)?.name ?? null : null
        };
      });
      return { items, total: filtered.length };
    },
    async claimDueScheduledInvoices(now = new Date()) {
      const today = businessDate(now);
      const nowTime = businessTime(now);
      const due = snapshot.invoices.filter((invoice) => invoice.status === 'draft' && !invoice.paid && invoice.scheduled_date &&
        (invoice.scheduled_date < today || (invoice.scheduled_date === today && invoice.scheduled_time <= nowTime)));
      for (const invoice of due) Object.assign(invoice, { scheduled_date: null, scheduled_time: null });
      return due.map((invoice) => invoice.id);
    },
    async listTriageDismissals() {
      return [...triageDismissals];
    },
    async dismissTriageItem(itemKey) {
      if (!triageDismissals.includes(itemKey)) triageDismissals.push(itemKey);
    },
    async restoreTriageDismissals() {
      return triageDismissals.splice(0).length;
    },
    async listScheduledInvoices() {
      return snapshot.invoices.filter((invoice) => invoice.status === 'draft' && invoice.paid !== true && invoice.scheduled_date)
        .sort((left, right) => left.scheduled_date.localeCompare(right.scheduled_date) ||
          String(left.scheduled_time || '').localeCompare(String(right.scheduled_time || '')) || left.id - right.id)
        .map((invoice) => ({
          ...invoice,
          client_name: snapshot.clients.find((client) => Number(client.id) === Number(invoice.client_id))?.name
        }));
    },
    async getInvoiceTriage({ today, limit = 5, dismissed = {} }) {
      const isPastDue = (invoice) => {
        if (!invoice.date) return false;
        const terms = snapshot.clients.find((client) => Number(client.id) === Number(invoice.client_id))?.payment_terms;
        const days = { 'Net 30': 30, 'Net 60': 60, 'Net 90': 90 }[terms] ?? 15;
        const due = Date.parse(`${String(invoice.date).slice(0, 10)}T00:00:00Z`) + days * 86_400_000;
        return due < Date.parse(`${today}T00:00:00Z`);
      };
      const section = (predicate, hiddenIds = []) => {
        const open = snapshot.invoices.filter((invoice) => invoice.paid !== true && predicate(invoice));
        const matches = open.filter((invoice) => !hiddenIds.includes(invoice.id))
          .sort((left, right) => String(left.date || '').localeCompare(String(right.date || '')) || left.id - right.id);
        return {
          count: matches.length,
          hidden: open.length - matches.length,
          total: matches.reduce((sum, invoice) => sum + Number(invoice.cost ?? invoice.total ?? 0), 0),
          items: matches.slice(0, limit).map((invoice) => ({
            ...invoice,
            client_name: snapshot.clients.find((client) => Number(client.id) === Number(invoice.client_id))?.name
          }))
        };
      };
      return {
        drafts: section((invoice) => invoice.status === 'draft' && !invoice.scheduled_date, dismissed.drafts),
        overdue: section((invoice) => invoice.status === 'sent' && isPastDue(invoice), dismissed.overdue)
      };
    },
    async getDashboardSummary() {
      const asOf = businessDate();
      const [year, month] = asOf.split('-').map(Number);
      const monthKey = `${year}-${String(month).padStart(2, '0')}`;
      const trailingStart = new Date(Date.UTC(year, month - 5, 1));
      const dataStart = new Date(Date.UTC(year, 0, 1));
      if (trailingStart < dataStart) dataStart.setTime(trailingStart.getTime());
      const firstMonth = dataStart.toISOString().slice(0, 7);
      const monthlyRevenue = {};
      let yearRevenueToDate = 0;
      const monthlyExpenses = {};
      const addMonthly = (totals, key, amount) => {
        totals[key] = (totals[key] || 0) + Number(amount || 0);
      };
      for (const invoice of snapshot.invoices) {
        const date = String(invoice.paiddate || invoice.date || '');
        const key = date.slice(0, 7);
        if ((invoice.paid === true || invoice.status === 'paid') && key >= firstMonth && key <= monthKey) {
          addMonthly(monthlyRevenue, key, invoice.cost ?? invoice.total);
          if (key.startsWith(`${year}-`) && date <= asOf) yearRevenueToDate += Number(invoice.cost ?? invoice.total ?? 0);
        }
      }
      for (const expense of snapshot.expenses) {
        const date = String(expense.date || '').slice(0, 7);
        if (!expense.is_planned && date >= firstMonth && date <= monthKey) addMonthly(monthlyExpenses, date, expense.cost);
      }
      const yearRecords = snapshot.years.filter((record) =>
        Number(record.year) >= trailingStart.getUTCFullYear() && Number(record.year) <= year);
      const currentYearTotal = (totals) => Object.entries(totals)
        .filter(([key]) => key.startsWith(`${year}-`))
        .reduce((total, [, value]) => total + value, 0);
      const openInvoices = snapshot.invoices.filter((invoice) => invoice.paid !== true && invoice.status !== 'paid');
      const recentInvoices = [...snapshot.invoices]
        .sort((left, right) => String(right.date || '').localeCompare(String(left.date || '')) ||
          ({ draft: 0, sent: 1, paid: 2 }[left.status] ?? 3) - ({ draft: 0, sent: 1, paid: 2 }[right.status] ?? 3) ||
          Number(right.id) - Number(left.id))
        .slice(0, 6)
        .map((invoice) => ({
          ...invoice,
          client_name: snapshot.clients.find((client) => Number(client.id) === Number(invoice.client_id))?.name
        }));
      return {
        year,
        asOf,
        month: monthKey,
        openInvoices: {
          count: openInvoices.length,
          total: openInvoices.reduce((total, invoice) => total + Number(invoice.cost ?? invoice.total ?? 0), 0)
        },
        monthlyRevenue,
        monthlyExpenses,
        yearRevenue: currentYearTotal(monthlyRevenue),
        yearRevenueToDate,
        yearExpenses: currentYearTotal(monthlyExpenses),
        yearRecords,
        recentInvoices
      };
    },
    async searchRecords() {
      const clientsById = new Map(snapshot.clients.map((client) => [Number(client.id), client]));
      const vendorsById = new Map(snapshot.vendors.map((vendor) => [Number(vendor.id), vendor]));
      return {
        clients: snapshot.clients,
        vendors: snapshot.vendors,
        expenses: snapshot.expenses.map((expense) => ({
          ...expense,
          vendor_name: vendorsById.get(Number(expense.vendor_id))?.name
        })),
        invoices: snapshot.invoices.map((invoice) => ({
          ...invoice,
          client_name: clientsById.get(Number(invoice.client_id))?.name
        })),
        lines: snapshot.lines.map((line) => ({
          ...line,
          client_name: clientsById.get(Number(snapshot.invoices.find((invoice) => Number(invoice.id) === Number(line.invoice_id))?.client_id))?.name
        })),
        years: snapshot.years,
        timeEntries: timeEntries.filter((entry) => !entry.deleted_at)
          .toSorted((left, right) => right.date.localeCompare(left.date) || right.id - left.id).map(withClientName)
      };
    },
    async listClients({ pageSize, offset }) {
      const clients = sortClientsByRecentActivity(snapshot.clients, snapshot.invoices);
      return {
        items: clients.slice(offset, offset + pageSize).map((client) => ({
          ...client,
          parent_name: snapshot.clients.find((item) => item.id === client.parent_id)?.name || null
        })),
        total: clients.length
      };
    },
    async listInvoices({ pageSize, offset, filter, status }) {
      const today = businessDate();
      const cutoff = new Date(`${today}T00:00:00Z`);
      cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1);
      const cutoffDate = cutoff.toISOString().slice(0, 10);
      const isPaid = (invoice) => Boolean(invoice.paid) || invoice.status === 'paid';
      const statusOf = (invoice) => (isPaid(invoice) ? 'paid' : invoice.status);
      // Drafts and sent invoices first by invoice date, then paid invoices by paid date, newest first.
      const sortDate = (invoice) => String((isPaid(invoice) ? invoice.paiddate || invoice.date : invoice.date) || '');
      const invoices = snapshot.invoices.filter((invoice) => {
        const date = invoice.date || '';
        if (status && statusOf(invoice) !== status) return false;
        if (filter === 'future') return date > today;
        if (filter === 'inactive') return date && date <= today;
        if (filter === 'recent') return date && date <= today && (date >= cutoffDate || !isPaid(invoice));
        return true;
      }).sort((left, right) => filter === 'future'
        ? String(left.date).localeCompare(String(right.date)) || Number(left.id) - Number(right.id)
        : Number(isPaid(left)) - Number(isPaid(right)) || sortDate(right).localeCompare(sortDate(left)) || Number(right.id) - Number(left.id));
      return { items: invoices.slice(offset, offset + pageSize), total: invoices.length };
    },
    async listExpenses({ pageSize, offset, filter, vendorId }) {
      const today = businessDate();
      const filtered = snapshot.expenses.filter((expense) => {
        if (vendorId && Number(expense.vendor_id) !== vendorId) return false;
        if (filter === 'all') return true;
        if (filter === 'future') return expense.date > today;
        if (filter === 'inactive') return expense.date <= today && !expense.is_planned;
        const cutoff = new Date(`${today}T00:00:00Z`);
        cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1);
        return !expense.is_planned && expense.date >= cutoff.toISOString().slice(0, 10) && expense.date <= today;
      });
      filtered.sort((left, right) => (filter === 'future' ? 1 : -1) *
        (String(left.date || '').localeCompare(String(right.date || '')) || Number(left.id) - Number(right.id)));
      return {
        items: filtered.slice(offset, offset + pageSize).map((expense) => ({
          ...expense,
          vendor_name: snapshot.vendors.find((vendor) => Number(vendor.id) === Number(expense.vendor_id))?.name
        })),
        total: filtered.length
      };
    },
    async listVendors({ pageSize, offset }) {
      const sortableName = (name) => String(name || '').replace(/^(the|a|an)\s+/i, '');
      const vendors = snapshot.vendors.map((vendor) => {
        const expenses = snapshot.expenses.filter((expense) =>
          Number(expense.vendor_id) === Number(vendor.id) && !expense.is_planned &&
          expense.date <= businessDate());
        return {
          ...vendor,
          expense_count: expenses.length,
          expense_total: expenses.reduce((total, expense) => total + Number(expense.cost || 0), 0)
        };
      }).sort((left, right) => sortableName(left.name).localeCompare(sortableName(right.name)));
      return { items: vendors.slice(offset, offset + pageSize), total: vendors.length };
    },
    async getClient(id, fields = true) {
      const client = snapshot.clients.find((item) => item.id === Number(id));
      return client && fields !== true ? Object.fromEntries(fields.map((field) => [field, client[field]])) : client;
    },
    async listInvoiceTemplates(clientId) {
      return invoiceTemplates
        .filter((template) => clientId == null || template.client_id == null || template.client_id === Number(clientId))
        .sort((left, right) => Number(left.client_id != null) - Number(right.client_id != null) || left.name.localeCompare(right.name));
    },
    async getInvoiceTemplate(id) {
      return invoiceTemplates.find((item) => item.id === Number(id));
    },
    async createInvoiceTemplate(input) {
      const template = { id: Math.max(0, ...invoiceTemplates.map((item) => item.id)) + 1, ...input };
      invoiceTemplates.push(template);
      return template;
    },
    async updateInvoiceTemplate(id, input) {
      const template = await this.getInvoiceTemplate(id);
      if (template) Object.assign(template, input);
      return template;
    },
    async deleteInvoiceTemplate(id) {
      return removeById(invoiceTemplates, id);
    },
    async createClient(input) {
      const client = {
        id: Math.max(0, ...snapshot.clients.map((item) => item.id)) + 1,
        parent_id: null,
        payment_terms: 'Net 15',
        people: [],
        created_at: new Date().toISOString(),
        ...input,
        email: billingEmail({ people: input.people })
      };
      snapshot.clients.push(client);
      return client;
    },
    async updateClient(id, input) {
      const client = await this.getClient(id);
      if (client) Object.assign(client, input, input.people ? { email: billingEmail({ people: input.people }) } : {});
      return client;
    },
    async deleteClient(id) {
      for (const client of snapshot.clients) {
        if (client.parent_id === Number(id)) client.parent_id = null;
      }
      for (let index = timeEntries.length - 1; index >= 0; index -= 1) {
        if (timeEntries[index].client_id === Number(id)) timeEntries.splice(index, 1);
      }
      return removeById(snapshot.clients, id);
    },
    async ensureClientAccessToken(id) {
      const client = await this.getClient(id);
      if (client && !client.access_token) client.access_token = `client-token-${client.id}`;
      return client?.access_token;
    },
    async setClientStripeCustomerId(id, customerId) {
      const client = await this.getClient(id);
      if (client) client.stripe_customer_id = customerId;
    },
    async getVendor(id) {
      return snapshot.vendors.find((item) => item.id === Number(id));
    },
    async hasVendorUsage(id) {
      return snapshot.expenses.some((expense) => Number(expense.vendor_id) === Number(id)) ||
        recurringExpenseRules.some((rule) => Number(rule.vendor_id) === Number(id));
    },
    async createVendor(input) {
      const vendor = { id: Math.max(0, ...snapshot.vendors.map((item) => item.id)) + 1, ...input };
      snapshot.vendors.push(vendor);
      return vendor;
    },
    async updateVendor(id, input) {
      const vendor = await this.getVendor(id);
      if (vendor) Object.assign(vendor, input);
      return vendor;
    },
    async deleteVendor(id) {
      return removeById(snapshot.vendors, id);
    },
    async getYear(id) {
      return snapshot.years.find((item) => item.id === Number(id));
    },
    async createYear(input) {
      const year = { id: Math.max(0, ...snapshot.years.map((item) => item.id)) + 1, ...input };
      snapshot.years.push(year);
      return year;
    },
    async updateYear(id, input) {
      const year = await this.getYear(id);
      if (year) Object.assign(year, input);
      return year;
    },
    async deleteYear(id) {
      return removeById(snapshot.years, id);
    },
    async getExpense(id) {
      return snapshot.expenses.find((item) => item.id === Number(id));
    },
    async getTimeEntry(id) {
      const entry = timeEntries.find((item) => item.id === Number(id));
      return entry && !entry.deleted_at ? withClientName(entry) : undefined;
    },
    async getTimeEntryByUuid(uuid) {
      const entry = timeEntries.find((item) => item.uuid === uuid);
      return entry && withClientName(entry);
    },
    async createTimeEntry(input) {
      const now = new Date().toISOString();
      const entry = {
        id: Math.max(0, ...timeEntries.map((item) => item.id)) + 1, uuid: randomUUID(),
        time: null, description: null, billable: true, invoice_id: null, ...pick(input, timeEntryColumns),
        deleted_at: null, updated_at: now, changed_at: now
      };
      timeEntries.push(entry);
      return withClientName(entry);
    },
    async updateTimeEntry(id, input) {
      const entry = timeEntries.find((item) => item.id === Number(id) && !item.deleted_at);
      if (entry) Object.assign(entry, pick(input, timeEntryColumns), { updated_at: new Date().toISOString(), changed_at: new Date().toISOString() });
      return this.getTimeEntry(id);
    },
    async deleteTimeEntry(id) {
      const entry = timeEntries.find((item) => item.id === Number(id) && !item.deleted_at);
      if (!entry) return false;
      Object.assign(entry, { deleted_at: new Date().toISOString(), updated_at: new Date().toISOString(), changed_at: new Date().toISOString() });
      return true;
    },
    async hasClientBilling(clientId) {
      return [snapshot.invoices, recurringInvoiceRules, invoiceTemplates]
        .some((records) => records.some((record) => Number(record.client_id) === Number(clientId)));
    },
    async hasClientTimeEntries(clientId) {
      return timeEntries.some((entry) => entry.client_id === Number(clientId) && !entry.deleted_at);
    },
    async saveSyncedTimeEntry(input) {
      let entry = timeEntries.find((item) => item.uuid === input.uuid);
      if (!entry) {
        entry = { id: Math.max(0, ...timeEntries.map((item) => item.id)) + 1, uuid: input.uuid, time: null, description: null, billable: true, invoice_id: null };
        timeEntries.push(entry);
      }
      Object.assign(entry, pick(input, [...timeEntryColumns, 'deleted_at', 'updated_at']), { changed_at: new Date().toISOString() });
      return withClientName(entry);
    },
    async listTimeEntryChanges(since) {
      // At or after the cursor: an entry stored in the same millisecond as it must not be missed.
      return timeEntries.filter((entry) => !since || entry.changed_at >= new Date(since).toISOString())
        .toSorted((left, right) => left.changed_at.localeCompare(right.changed_at) || left.id - right.id).map(withClientName);
    },
    async archiveTimeEntries(clientId, invoiceId, { through } = {}) {
      const entries = timeEntries.filter((entry) => entry.client_id === Number(clientId) && !entry.invoice_id && !entry.deleted_at &&
        (!through || entry.date <= through));
      for (const entry of entries) Object.assign(entry, { invoice_id: Number(invoiceId), updated_at: new Date().toISOString(), changed_at: new Date().toISOString() });
      return entries.length;
    },
    async releaseTimeEntries(invoiceId) {
      const entries = timeEntries.filter((entry) => entry.invoice_id === Number(invoiceId));
      for (const entry of entries) Object.assign(entry, { invoice_id: null, updated_at: new Date().toISOString(), changed_at: new Date().toISOString() });
      return entries.length;
    },
    async getTimeSummary({ clientId } = {}) {
      const live = timeEntries.filter((entry) => !entry.deleted_at && (!clientId || entry.client_id === clientId));
      const total = (entries) => entries.reduce((sum, entry) => sum + entry.minutes, 0);
      return [...new Set(live.map((entry) => entry.client_id))].map((id) => {
        const own = live.filter((entry) => entry.client_id === id);
        const open = (billable) => own.filter((entry) => entry.billable === billable && !entry.invoice_id);
        const archived = (billable) => own.filter((entry) => entry.billable === billable && entry.invoice_id);
        return {
          client_id: id, client_name: snapshot.clients.find((client) => client.id === id)?.name ?? null,
          open_billable_minutes: total(open(true)), open_billable_entries: open(true).length,
          open_unbillable_minutes: total(open(false)), open_unbillable_entries: open(false).length,
          archived_billable_minutes: total(archived(true)), archived_unbillable_minutes: total(archived(false))
        };
      }).toSorted((left, right) => String(left.client_name).localeCompare(String(right.client_name)));
    },
    async listTimeEntries({ pageSize, offset = 0, clientId, from, to, billable, archived } = {}) {
      const matches = timeEntries
        .filter((entry) => !entry.deleted_at && (!clientId || entry.client_id === clientId) && (!from || entry.date >= from) &&
          (!to || entry.date <= to) && (billable === undefined || entry.billable === billable) &&
          (archived === undefined || Boolean(entry.invoice_id) === archived))
        .toSorted((left, right) => right.date.localeCompare(left.date) || String(right.time ?? '').localeCompare(String(left.time ?? '')) || right.id - left.id);
      const page = pageSize === undefined ? matches : matches.slice(offset, offset + pageSize);
      return {
        items: page.map(withClientName),
        total: matches.length,
        total_minutes: matches.reduce((sum, entry) => sum + entry.minutes, 0)
      };
    },
    async listRecurringInvoiceRules() {
      return [...recurringInvoiceRules].sort((left, right) => Number(right.active) - Number(left.active) ||
        String(left.next_date || '').localeCompare(String(right.next_date || '')) || left.id - right.id);
    },
    async getRecurringInvoiceRule(id) {
      return recurringInvoiceRules.find((item) => item.id === Number(id));
    },
    async createRecurringInvoiceRule(input) {
      const rule = {
        id: Math.max(0, ...recurringInvoiceRules.map((item) => item.id)) + 1,
        end_date: null, last_run_date: null, last_invoice_id: null, last_error: null,
        ...structuredClone(input)
      };
      recurringInvoiceRules.push(rule);
      return rule;
    },
    async updateRecurringInvoiceRule(id, updates) {
      const rule = await this.getRecurringInvoiceRule(id);
      if (rule) Object.assign(rule, structuredClone(updates));
      return rule;
    },
    async deleteRecurringInvoiceRule(id) {
      const rule = await this.getRecurringInvoiceRule(id);
      if (rule) removeById(recurringInvoiceRules, id);
      return rule || null;
    },
    async claimDueRecurringInvoiceRuns(now = new Date()) {
      const today = businessDate(now);
      const nowTime = businessTime(now);
      const claims = [];
      for (const rule of recurringInvoiceRules) {
        if (!rule.active || !rule.next_date || rule.next_date > today) continue;
        const due = collectDueInvoiceRuns(rule, today, nowTime);
        if (!due.runs.length) continue;
        Object.assign(rule, { next_date: due.next_date, active: due.active });
        for (const runDate of due.runs) claims.push({ rule: structuredClone(rule), run_date: runDate });
      }
      return claims;
    },
    async recordRecurringInvoiceRun(id, { run_date, invoice_id = null, error = null }) {
      const rule = await this.getRecurringInvoiceRule(id);
      if (!rule) return;
      Object.assign(rule, { last_run_date: run_date, last_error: error ? String(error).slice(0, 500) : null });
      if (invoice_id) rule.last_invoice_id = invoice_id;
    },
    async listRecurringExpenseRules() {
      return [...recurringExpenseRules].sort((left, right) => Number(right.active) - Number(left.active) ||
        String(left.next_date || '').localeCompare(String(right.next_date || '')) || left.id - right.id);
    },
    async getRecurringExpenseRule(id) {
      return recurringExpenseRules.find((item) => item.id === Number(id));
    },
    async deleteRecurringExpenseRule(id) {
      const rule = await this.getRecurringExpenseRule(id);
      if (!rule) return null;
      const plannedExpenses = snapshot.expenses.filter((expense) =>
        Number(expense.recurring_rule_id) === Number(id) && expense.is_planned);
      const actualExpenses = snapshot.expenses.filter((expense) =>
        Number(expense.recurring_rule_id) === Number(id) && !expense.is_planned);
      snapshot.expenses = snapshot.expenses.filter((expense) =>
        Number(expense.recurring_rule_id) !== Number(id) || !expense.is_planned);
      for (const expense of actualExpenses) expense.recurring_rule_id = null;
      removeById(recurringExpenseRules, id);
      return { rule, plannedExpenses, preservedExpenseIds: actualExpenses.map((expense) => Number(expense.id)) };
    },
    async createRecurringExpenseRule(input) {
      const rule = {
        id: Math.max(0, ...recurringExpenseRules.map((item) => item.id)) + 1,
        ...input,
        date: input.start_date,
        next_date: input.start_date,
        next_index: 0,
        active: true
      };
      recurringExpenseRules.push(rule);
      const expense = await this.createExpense({
        name: rule.name,
        vendor_id: rule.vendor_id ?? null,
        date: rule.next_date,
        cost: rule.cost,
        notes: rule.notes ?? null,
        account: rule.account || 'Business',
        is_planned: true,
        recurring_rule_id: rule.id
      });
      return { rule, expense };
    },
    async updateRecurringExpenseRule(id, updates) {
      const rule = await this.getRecurringExpenseRule(id);
      if (!rule) return null;
      const scheduleChanged = updates.start_date !== undefined || updates.interval_unit !== undefined || updates.interval_count !== undefined;
      Object.assign(rule, updates);
      if (scheduleChanged && updates.start_date === undefined) rule.start_date = rule.next_date || rule.start_date;
      if (scheduleChanged) {
        rule.date = rule.start_date;
        rule.next_date = rule.start_date;
        rule.next_index = 0;
      }
      if (!rule.active && updates.active === true && rule.next_date) {
        let resumeIndex = Number(rule.next_index);
        let resumeDate = rule.next_date;
        const today = businessDate();
        while (resumeDate <= today && resumeIndex < 10000) {
          resumeIndex += 1;
          resumeDate = recurringDate(rule.start_date, rule.interval_unit, Number(rule.interval_count), resumeIndex);
        }
        rule.next_index = resumeIndex;
        rule.next_date = resumeDate;
      }
      if (rule.end_date && rule.next_date > rule.end_date) {
        rule.active = false;
        rule.next_date = null;
      }
      const planned = snapshot.expenses.find((expense) =>
        Number(expense.recurring_rule_id) === Number(id) && expense.is_planned);
      if (!rule.active || !rule.next_date) {
        snapshot.expenses = snapshot.expenses.filter((expense) =>
          Number(expense.recurring_rule_id) !== Number(id) || !expense.is_planned);
      } else if (planned) {
        Object.assign(planned, {
          name: rule.name,
          vendor_id: rule.vendor_id ?? null,
          date: rule.next_date,
          cost: rule.cost,
          notes: rule.notes ?? null,
          account: rule.account || 'Business'
        });
      } else {
        await this.createExpense({
          name: rule.name,
          vendor_id: rule.vendor_id ?? null,
          date: rule.next_date,
          cost: rule.cost,
          notes: rule.notes ?? null,
          account: rule.account || 'Business',
          is_planned: true,
          recurring_rule_id: rule.id
        });
      }
      return rule;
    },
    async processDueRecurringExpenses(today = businessDate()) {
      const activatedIds = new Set();
      for (const rule of recurringExpenseRules) {
        if (!rule.active || !rule.next_date || rule.next_date > today) continue;
        let occurrenceIndex = Number(rule.next_index);
        let occurrenceDate = rule.next_date;
        let catchUpCount = 0;
        while (occurrenceDate <= today && catchUpCount < 1000) {
          const planned = snapshot.expenses.find((expense) =>
            Number(expense.recurring_rule_id) === Number(rule.id) && expense.date === occurrenceDate && expense.is_planned);
          if (planned) {
            planned.is_planned = false;
            activatedIds.add(Number(planned.id));
            await this.recordHistory({
              entity_type: 'expense', entity_id: planned.id, action: 'activated',
              actor_user_id: null, actor_email: null, source: 'scheduler',
              changes: { is_planned: { from: true, to: false } }
            });
          }
          occurrenceIndex += 1;
          const nextDate = recurringDate(rule.start_date, rule.interval_unit, Number(rule.interval_count), occurrenceIndex);
          if (rule.end_date && nextDate > rule.end_date) {
            Object.assign(rule, { active: false, next_date: null, next_index: occurrenceIndex });
            break;
          }
          Object.assign(rule, { next_date: nextDate, next_index: occurrenceIndex });
          if (!snapshot.expenses.some((expense) =>
            Number(expense.recurring_rule_id) === Number(rule.id) && expense.date === nextDate)) {
            await this.createExpense({
              name: rule.name,
              vendor_id: rule.vendor_id ?? null,
              date: nextDate,
              cost: rule.cost,
              notes: rule.notes ?? null,
              account: rule.account || 'Business',
              is_planned: true,
              recurring_rule_id: rule.id
            });
          }
          occurrenceDate = nextDate;
          catchUpCount += 1;
        }
      }
      for (const expense of snapshot.expenses) {
        if (!expense.is_planned || expense.date > today) continue;
        expense.is_planned = false;
        activatedIds.add(Number(expense.id));
        await this.recordHistory({
          entity_type: 'expense', entity_id: expense.id, action: 'activated',
          actor_user_id: null, actor_email: null, source: 'scheduler',
          changes: { is_planned: { from: true, to: false } }
        });
      }
      return activatedIds.size;
    },
    async getExpensesByIds(ids) {
      return snapshot.expenses.filter((item) => ids.includes(Number(item.id)));
    },
    async createExpense(input) {
      const expense = {
        id: Math.max(0, ...snapshot.expenses.map((item) => item.id)) + 1,
        is_planned: false,
        recurring_rule_id: null,
        ...input
      };
      snapshot.expenses.push(expense);
      return expense;
    },
    async createExpenses(inputs) {
      return inputs.map((input) => {
        const expense = { id: Math.max(0, ...snapshot.expenses.map((item) => item.id)) + 1, ...input };
        snapshot.expenses.push(expense);
        return expense;
      });
    },
    async updateExpense(id, input) {
      const expense = await this.getExpense(id);
      if (expense) Object.assign(expense, input);
      return expense;
    },
    async updateExpenses(records) {
      const expenses = records.map((record) => snapshot.expenses.find((item) => item.id === Number(record.id)));
      if (expenses.some((expense) => !expense)) return null;
      return records.map((record, index) => Object.assign(expenses[index], record));
    },
    async deleteExpense(id) {
      return removeById(snapshot.expenses, id);
    },
    async createInvoice(input) {
      const paid = input.paid ?? input.status === 'paid';
      const invoice = {
        id: Math.max(0, ...snapshot.invoices.map((item) => item.id)) + 1,
        created_at: new Date().toISOString(),
        ...input,
        cost: input.cost ?? input.total ?? null,
        total: input.total ?? input.cost ?? null,
        paid,
        status: paid ? 'paid' : input.status || 'draft',
        currency: input.currency || 'USD'
      };
      snapshot.invoices.push(invoice);
      return invoice;
    },
    async createInvoiceWithLines(input, lines) {
      const invoice = await this.createInvoice(input);
      return { invoice, lines: await this.replaceInvoiceLines(invoice.id, lines) };
    },
    async getInvoice(id, fields = true) {
      const invoice = snapshot.invoices.find((item) => item.id === Number(id));
      return invoice && fields !== true ? Object.fromEntries(fields.map((field) => [field, invoice[field]])) : invoice;
    },
    async getInvoiceLines(invoiceId) {
      return snapshot.lines.filter((line) => Number(line.invoice_id) === Number(invoiceId));
    },
    async getInvoiceEmailSends(invoiceId) {
      return invoiceEmailSends
        .filter((send) => send.invoice_id === Number(invoiceId))
        .sort((first, second) => second.sent_at.localeCompare(first.sent_at) || second.id - first.id);
    },
    async recordInvoiceEmailSend(invoiceId, recipient) {
      const send = {
        id: Math.max(0, ...invoiceEmailSends.map((item) => item.id)) + 1,
        invoice_id: Number(invoiceId),
        recipient,
        sent_at: new Date().toISOString()
      };
      invoiceEmailSends.push(send);
      return send;
    },
    async replaceInvoiceLines(invoiceId, inputs) {
      if (!snapshot.invoices.some((item) => item.id === Number(invoiceId))) return null;
      snapshot.lines = snapshot.lines.filter((line) => line.invoice_id !== Number(invoiceId));
      return inputs.map((input) => {
        const total = input.total ?? input.amount ?? null;
        const line = { id: Math.max(0, ...snapshot.lines.map((item) => item.id)) + 1, invoice_id: Number(invoiceId), ...input, total, amount: total };
        snapshot.lines.push(line);
        return line;
      });
    },
    async updateInvoice(id, updates, fields = true) {
      const invoice = snapshot.invoices.find((item) => item.id === Number(id));
      if (invoice) {
        Object.assign(invoice, updates);
        if (updates.status !== undefined && updates.status !== 'draft') {
          Object.assign(invoice, { scheduled_date: null, scheduled_time: null });
        }
      }
      return this.getInvoice(id, fields);
    },
    async deleteInvoice(id) {
      const invoiceId = Number(id);
      const removed = removeById(snapshot.invoices, invoiceId);
      if (removed) {
        snapshot.lines = snapshot.lines.filter((line) => line.invoice_id !== invoiceId);
        const sendIndexes = invoiceEmailSends.filter((send) => send.invoice_id === invoiceId);
        for (const send of sendIndexes) invoiceEmailSends.splice(invoiceEmailSends.indexOf(send), 1);
      }
      return removed;
    },
    async ensureInvoiceAccessToken(id) {
      const invoice = await this.getInvoice(id);
      if (invoice && !invoice.access_token) invoice.access_token = `invoice-token-${invoice.id}`;
      return invoice?.access_token;
    },
    async setInvoiceStripeSession(id, sessionId) {
      const invoice = await this.getInvoice(id);
      if (invoice) invoice.stripe_session_id = sessionId;
    },
    async markInvoicePaid(id, { paiddate, paymenttype }) {
      const invoice = await this.getInvoice(id);
      if (!invoice || invoice.paid) return false;
      const before = structuredClone(invoice);
      Object.assign(invoice, { paid: true, status: 'paid', paiddate, paymenttype });
      await this.recordHistory({
        entity_type: 'invoice',
        entity_id: invoice.id,
        action: 'payment_received',
        actor_user_id: null,
        actor_email: null,
        source: 'stripe',
        changes: {
          paid: { from: Boolean(before.paid), to: true },
          status: { from: before.status, to: 'paid' },
          paiddate: { from: before.paiddate ?? null, to: paiddate },
          paymenttype: { from: before.paymenttype ?? null, to: paymenttype }
        }
      });
      return true;
    },
    async getInvoicePayments(invoiceId) {
      return invoicePayments.filter((payment) => payment.invoice_id === Number(invoiceId)).reverse();
    },
    async recordInvoicePayment(payment) {
      let existing = invoicePayments.find((item) => item.stripe_checkout_session_id === payment.stripe_checkout_session_id);
      let changed = true;
      if (!existing) {
        existing = { id: invoicePayments.length + 1, submitted_at: new Date().toISOString(), ...payment };
        invoicePayments.push(existing);
      } else if (!['succeeded', 'failed'].includes(existing.status) && existing.status !== payment.status) {
        Object.assign(existing, payment);
      } else {
        changed = false;
      }
      const invoice = await this.getInvoice(payment.invoice_id);
      if (invoice) invoice.payment_status = invoicePayments.filter((item) => item.invoice_id === invoice.id).at(-1).status;
      return changed;
    }
  };
}

const timeEntryColumns = ['client_id', 'date', 'time', 'minutes', 'description', 'billable'];

function pick(input, fields) {
  return Object.fromEntries(fields.filter((field) => Object.hasOwn(input, field)).map((field) => [field, input[field]]));
}

function removeById(records, id) {
  const index = records.findIndex((item) => item.id === Number(id));
  if (index === -1) return false;
  records.splice(index, 1);
  return true;
}

function sortClientsByRecentActivity(clients, invoices) {
  const latestInvoiceByClientId = new Map();
  for (const invoice of invoices) {
    const clientId = Number(invoice.client_id);
    if (!clientId || !invoice.created_at) continue;
    const current = latestInvoiceByClientId.get(clientId);
    if (!current || String(invoice.created_at) > current) {
      latestInvoiceByClientId.set(clientId, String(invoice.created_at));
    }
  }

  return [...clients].sort((left, right) => {
    const leftActivity = [left.created_at, latestInvoiceByClientId.get(Number(left.id))]
      .filter(Boolean)
      .sort()
      .at(-1) || '';
    const rightActivity = [right.created_at, latestInvoiceByClientId.get(Number(right.id))]
      .filter(Boolean)
      .sort()
      .at(-1) || '';
    return rightActivity.localeCompare(leftActivity) || Number(right.id) - Number(left.id);
  });
}
