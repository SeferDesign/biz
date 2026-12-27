import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'yaml';
import swaggerUi from 'swagger-ui-express';
import helmet from 'helmet';
import { createOriginProtection, createRateLimiters } from './security.js';
import { cachePolicy } from './caching.js';
import { MySqlStore } from '../db/store.js';
import clientsRouter from './clients/routes.js';
import expensesRouter from './expenses/routes.js';
import recurringExpensesRouter from './recurring-expenses/routes.js';
import recurringInvoicesRouter from './recurring-invoices/routes.js';
import invoicesRouter from './invoices/routes.js';
import invoiceTemplatesRouter from './invoice-templates/routes.js';
import backupStatusRouter from './backup-status/routes.js';
import { createAuthRouter } from './auth.js';
import searchRouter from './search/routes.js';
import dashboardRouter from './dashboard/routes.js';
import historyRouter from './history/routes.js';
import vendorsRouter from './vendors/routes.js';
import timeEntriesRouter from './time-entries/routes.js';
import yearsRouter from './years/routes.js';
import stripeRouter, { createStripeWebhookHandler } from './stripe/routes.js';
import { createHash, timingSafeEqual } from 'node:crypto';
import { hashSessionToken } from '../auth/session.js';
import { createMcpHttpHandler } from '@seferbiz/mcp/src/http.js';
import { createOAuthRouters, hashOAuthToken, isOAuthAccessToken, oauthPublicCors, scopeAllowsMethod } from './oauth/routes.js';
import { createStripeClient } from '../payments/stripe.js';
import { sendPaymentNotification as deliverPaymentNotification } from '../email/payment-notification-mailer.js';
import { appVersion } from '../version.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const bearerPattern = /^Bearer\s+(.+)$/i;
const invoiceCheckoutPattern = /^\/invoices\/\d+\/checkout$/;
const clientAccessPattern = /^\/clients\/(\d+)(?:\/invoices)?$/;
const invoiceAccessPattern = /^\/invoices\/(\d+)(?:\/(?:stripe|pdf|payment-options|checkout))?$/;
const invoiceLinesPattern = /^\/invoices\/(\d+)\/lines$/;

const allowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);

function tokenMatches(candidate, expected) {
  if (typeof candidate !== 'string' || !expected) return false;
  const candidateBuffer = Buffer.from(candidate);
  const expectedBuffer = Buffer.from(expected);
  return candidateBuffer.length === expectedBuffer.length && timingSafeEqual(candidateBuffer, expectedBuffer);
}

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (typeof header !== 'string' || !header) return null;
  for (const entry of header.split(';')) {
    const [rawName, ...rawValue] = entry.trim().split('=');
    if (rawName !== name) continue;
    const value = rawValue.join('=');
    if (!value) return null;
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return null;
}

function createAuthenticationMiddleware(store, apiAccessToken) {
  return async (req, res, next) => {
    const bearerToken = req.get('authorization')?.match(bearerPattern)?.[1];
    const cookieToken = readCookie(req, 'biz_session');
    if (tokenMatches(bearerToken, apiAccessToken)) {
      req.authSource = 'api_access_token';
      req.authRateLimitKey = 'api_access_token';
      return next();
    }
    const apiKey = typeof bearerToken === 'string' && bearerToken ? await store.touchApiKeyLastUsed?.(bearerToken) : undefined;
    if (apiKey) {
      req.authSource = 'api_key';
      req.authScopes = apiKey.scope.split(' ');
      req.authRateLimitKey = `api_key:${createHash('sha256').update(bearerToken).digest('hex')}`;
      return next();
    }
    if (isOAuthAccessToken(bearerToken)) {
      const oauthToken = await store.getOAuthAccessToken(hashOAuthToken(bearerToken));
      if (oauthToken) {
        req.authSource = 'oauth';
        req.authScopes = oauthToken.scope.split(' ');
        req.authOAuthUserId = oauthToken.user_id;
        req.authRateLimitKey = `oauth:${oauthToken.grant_id}`;
        return next();
      }
    }
    const sessionToken = bearerToken || cookieToken;
    const sessionTokenHash = hashSessionToken(sessionToken);
    if (sessionTokenHash) {
      const session = await store.getUserSessionByTokenHash(sessionTokenHash);
      if (session) {
        req.authUser = {
          id: session.id,
          email: session.email,
          first_name: session.first_name,
          last_name: session.last_name
        };
        req.authSessionId = session.session_id;
        req.authSource = 'user_session';
        return next();
      }
    }

    const isInvoiceCheckout = req.method === 'POST' && invoiceCheckoutPattern.test(req.path);
    if ((req.method === 'GET' || isInvoiceCheckout) && typeof req.query.access_token === 'string') {
      const clientMatch = req.method === 'GET' && req.path.match(clientAccessPattern);
      const invoiceMatch = req.path.match(invoiceAccessPattern);
      const invoiceLinesMatch = req.path.match(invoiceLinesPattern);
      const invoiceId = invoiceMatch?.[1] ?? invoiceLinesMatch?.[1];
      const record = clientMatch
        ? await store.getClientAccess(clientMatch[1])
        : invoiceId ? await store.getInvoiceAccess(invoiceId) : null;
      // A draft is not the client's to see or pay yet, whichever link they hold.
      if (invoiceId && record?.status === 'draft' && !record.paid) return next();
      if (record?.access_token && tokenMatches(req.query.access_token, record.access_token)) {
        req.recordAccess = { type: clientMatch ? 'client' : 'invoice', id: record.id };
        return next();
      }
      if (invoiceId && record?.client_id) {
        const client = await store.getClientAccess(record.client_id);
        if (client?.access_token && tokenMatches(req.query.access_token, client.access_token)) {
          req.recordAccess = { type: 'client', id: client.id };
          return next();
        }
      }
    }

    return next();
  };
}

export function createApp({
  store = new MySqlStore(),
  sendInvoiceEmail,
  sendResetEmail,
  apiAccessToken = process.env.API_ACCESS_TOKEN,
  otpSecretEncryptionKey = process.env.OTP_SECRET_ENCRYPTION_KEY,
  sessionCookieDomain = process.env.SESSION_COOKIE_DOMAIN,
  webAuthn,
  stripe = createStripeClient(),
  stripeWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET,
  publicAppUrl = process.env.PUBLIC_APP_URL,
  publicApiUrl = process.env.PUBLIC_API_URL,
  backupStatusFile = process.env.BACKUP_STATUS_FILE,
  backupTriggerFile = process.env.BACKUP_TRIGGER_FILE,
  sendPaymentNotification = deliverPaymentNotification,
  buildEnv = process.env.BUILD_ENV,
  trustProxy = process.env.TRUST_PROXY === '1' ? 1 :
    process.env.TRUST_PROXY ? process.env.TRUST_PROXY.split(',').map((value) => value.trim()) : false,
  corsAllowedOrigins = allowedOrigins,
  rateLimits = {},
  mcpApiUrl = `http://127.0.0.1:${process.env.PORT || 3000}/v1`
} = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy);
  app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: false,
    strictTransportSecurity: buildEnv === 'prod'
  }));
  app.use('/v1', cachePolicy);
  // Signature verification needs the raw request body.
  app.post('/v1/stripe/webhook', express.raw({ type: 'application/json' }),
    createStripeWebhookHandler(store, { stripe, webhookSecret: stripeWebhookSecret, notify: sendPaymentNotification }));

  // Discovery, registration, token and revocation endpoints are open to any origin; see oauthPublicCors.
  app.use(oauthPublicCors);

  // The web client is served from a different host than the API.
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && corsAllowedOrigins.includes(origin)) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Access-Control-Allow-Credentials', 'true');
      res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
    res.vary('Origin');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    return next();
  });

  const limiters = createRateLimiters(rateLimits);
  app.use('/v1', createOriginProtection(corsAllowedOrigins));
  app.use('/v1/auth', limiters.auth);
  app.use(['/v1/oauth/register', '/v1/oauth/device_authorization'], limiters.register);
  app.use('/v1/auth/password-reset', limiters.reset);
  app.use(express.json({ limit: '100kb' }));

  const openApiDocument = yaml.parse(
    fs.readFileSync(path.join(__dirname, '../openapi/openapi.yaml'), 'utf8')
  );
  openApiDocument.info.version = appVersion;

  if (buildEnv === 'local') {
    app.get('/v1/openapi.json', (req, res) => {
      res.json(openApiDocument);
    });

    app.use('/v1/docs', swaggerUi.serve, swaggerUi.setup(openApiDocument));
  }
  const oauth = createOAuthRouters(store, { publicApiUrl, publicAppUrl });
  app.use('/.well-known', oauth.discovery);
  app.get('/v1/health', (req, res) => res.json({ status: 'ok', service: 'api', version: appVersion }));
  const authenticationMiddleware = createAuthenticationMiddleware(store, apiAccessToken);
  app.use('/v1', (req, res, next) => {
    if (req.method === 'POST' && [
      '/auth/login', '/auth/password-reset', '/auth/password-reset/confirm',
      '/auth/passkeys/authentication/options', '/auth/passkeys/authentication/verify',
      '/oauth/register', '/oauth/token', '/oauth/revoke', '/oauth/device_authorization'
    ].includes(req.path)) return next();
    req.authenticationRequired = true;
    return authenticationMiddleware(req, res, next);
  });
  app.use('/v1', limiters.api, (req, res, next) => {
    if (req.authenticationRequired && req.authScopes) {
      // API keys and OAuth tokens are limited to their scopes. The MCP endpoint itself only relays JSON-RPC over POST; the
      // API calls it makes with the same credential are checked against the scopes in turn.
      const relaysToApi = req.path === '/mcp' || req.path.startsWith('/mcp/');
      if (!relaysToApi && !scopeAllowsMethod(req.authScopes, req.method)) {
        res.set('WWW-Authenticate', 'Bearer error="insufficient_scope", scope="write"');
        return res.status(403).json({ error: 'This credential only has read access', code: 'insufficient_scope' });
      }
    }
    if (!req.authenticationRequired || req.authSource || req.recordAccess) return next();
    const resourceMetadata = req.path === '/mcp' || req.path.startsWith('/mcp/') ? oauth.resourceMetadataUrl(req) : undefined;
    res.set('WWW-Authenticate', resourceMetadata ? `Bearer resource_metadata="${resourceMetadata}"` : 'Bearer');
    return res.status(401).json({ error: 'Unauthorized' });
  });
  // Remote MCP endpoint: reuses the authentication and rate limiting above.
  app.use('/v1/mcp', createMcpHttpHandler({ apiUrl: mcpApiUrl, resourceMetadataUrl: oauth.resourceMetadataUrl, scopesOf: (req) => req.authScopes }));
  app.use('/v1/oauth', oauth.protocol);
  app.use('/v1/auth/oauth', oauth.account);
  app.use('/v1/auth', createAuthRouter(store, {
    otpSecretEncryptionKey,
    sessionCookieDomain,
    sendResetEmail,
    publicAppUrl,
    webAuthn
  }));
  app.use('/v1', clientsRouter(store));
  app.use('/v1', invoiceTemplatesRouter(store));
  app.use('/v1', backupStatusRouter({ statusFile: backupStatusFile, triggerFile: backupTriggerFile }));
  app.use('/v1', invoicesRouter(store, { sendInvoiceEmail }));
  app.use('/v1', stripeRouter(store, { stripe, appUrl: publicAppUrl, notify: sendPaymentNotification }));
  app.use('/v1', yearsRouter(store, { stripe }));
  app.use('/v1', expensesRouter(store));
  app.use('/v1', recurringExpensesRouter(store));
  app.use('/v1', recurringInvoicesRouter(store));
  app.use('/v1', vendorsRouter(store));
  app.use('/v1', timeEntriesRouter(store));
  app.use('/v1', searchRouter(store));
  app.use('/v1', dashboardRouter(store));
  app.use('/v1', historyRouter(store));

  app.use((req, res) => {
    res.status(404).json({ error: 'Route not found', path: req.path });
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Request body is too large' });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
    console.error('API request failed:', error.message);
    return res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

export default { createApp };
