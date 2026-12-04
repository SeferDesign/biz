// End-to-end smoke tests that drive the real UI in Chrome against the running, seeded local stack.
// Usage: npm start && npm run local -- seed   (once), then   npm run test:e2e
// Needs Chrome installed. Not part of `npm test` or CI, because it needs the Docker stack.
// Environment: E2E_BASE_URL (default https://biz.loc:9443), SEED_USER_EMAIL, SEED_USER_PASSWORD.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { chromium } from 'playwright-core';
import { companyInfo } from '@seferbiz/company';

const baseUrl = (process.env.E2E_BASE_URL || `https://${process.env.APP_DOMAIN || 'biz.loc'}:${process.env.HTTPS_PORT || 9443}`).replace(/\/$/, '');
const email = process.env.SEED_USER_EMAIL || companyInfo.personMain.email;
const password = process.env.SEED_USER_PASSWORD || 'example123';
const year = new Intl.DateTimeFormat('en-US', { timeZone: process.env.TZ || 'America/Chicago', year: 'numeric' }).format(new Date());
const errorAlerts = '[data-slot="alert"][role="alert"]';

let browser;
let signedInState;

async function launch() {
  try {
    return await chromium.launch({ channel: 'chrome' });
  } catch {
    return chromium.launch();
  }
}

// The dev server compiles on demand, and submitting before the page has hydrated posts the form as a plain GET,
// so wait for the page to settle first.
async function openLogin(page) {
  await page.goto(`${baseUrl}/login`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForSelector('input[name="email"]', { timeout: 15000 });
  await page.waitForTimeout(500);
}

async function submitLogin(page, loginPassword) {
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', loginPassword);
  await page.click('button[type="submit"]');
}

async function newContext(options = {}) {
  return browser.newContext({ ignoreHTTPSErrors: true, reducedMotion: 'reduce', ...options });
}

async function signIn() {
  const context = await newContext();
  const page = await context.newPage();
  for (let attempt = 1; ; attempt += 1) {
    try {
      await openLogin(page);
      await submitLogin(page, password);
      await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 15000 });
      break;
    } catch (error) {
      if (attempt >= 5) throw new Error(`Could not sign in at ${baseUrl}. Is the local stack running (\`npm start\`) and seeded? (${error.message.split('\n')[0]})`);
      await page.waitForTimeout(3000);
    }
  }
  const state = await context.storageState();
  await context.close();
  return state;
}

// Opens a page as the signed-in user and returns it once the app has finished loading.
async function openSignedIn(path) {
  const context = await newContext({ storageState: signedInState });
  const page = await context.newPage();
  await page.goto(`${baseUrl}${path}`, { waitUntil: 'networkidle', timeout: 60000 });
  return { context, page };
}

before(async () => {
  browser = await launch();
  signedInState = await signIn();
});

after(async () => {
  await browser?.close();
});

describe('authentication', () => {
  test('signed-out visitors are sent to the login page', async () => {
    const context = await newContext();
    const page = await context.newPage();
    await page.goto(`${baseUrl}/invoices`, { waitUntil: 'networkidle', timeout: 60000 });
    assert.match(new URL(page.url()).pathname, /^\/login/);
    await context.close();
  });

  test('a wrong password is rejected and keeps the visitor on the login page', async () => {
    const context = await newContext();
    const page = await context.newPage();
    await openLogin(page);
    await submitLogin(page, `${password}-wrong`);
    await page.locator(errorAlerts).first().waitFor({ timeout: 15000 });
    assert.match(new URL(page.url()).pathname, /^\/login/);
    await context.close();
  });

  test('the seeded account signs in and reaches the dashboard', async () => {
    const { context, page } = await openSignedIn('/');
    assert.equal(new URL(page.url()).pathname, '/');
    assert.equal(await page.locator(errorAlerts).count(), 0);
    await context.close();
  });
});

describe('pages', () => {
  const pages = ['/', '/invoices', '/invoices/recurring', '/expenses', '/clients/1', `/years/${year}`];
  for (const path of pages) {
    test(`${path} loads without an error`, async () => {
      const { context, page } = await openSignedIn(path);
      assert.ok(!new URL(page.url()).pathname.startsWith('/login'), `${path} redirected to the login page`);
      assert.equal(await page.locator(errorAlerts).count(), 0, `${path} shows an error alert`);
      await context.close();
    });
  }
});

describe('invoices', () => {
  test('a draft invoice can be created with a line item, then opened', async () => {
    const { context, page } = await openSignedIn('/invoices/new');
    const description = `E2E smoke test ${Date.now()}`;
    let invoiceUrl;
    try {
      const lines = page.locator('.invoice-line-editor');
      await lines.getByLabel('Description').first().fill(description);
      await lines.getByLabel('Amount').first().fill('12.34');
      const created = page.waitForResponse((response) => response.request().method() === 'POST' && /\/v1\/invoices$/.test(new URL(response.url()).pathname));
      await page.getByRole('button', { name: 'Create as draft' }).click();
      const response = await created;
      assert.equal(response.status(), 201);
      const invoiceId = (await response.json()).id;
      assert.ok(invoiceId, 'the API returned the new invoice id');
      invoiceUrl = `${response.url()}/${invoiceId}`;

      await page.waitForURL((url) => url.pathname === '/invoices', { timeout: 15000 });
      await page.goto(`${baseUrl}/invoices/${invoiceUrl.split('/').pop()}`, { waitUntil: 'networkidle', timeout: 60000 });
      assert.equal(await page.locator(errorAlerts).count(), 0);
      assert.ok(await page.getByText(description).first().isVisible(), 'the line item is shown on the invoice');
    } finally {
      // Leave the local database as it was found.
      if (invoiceUrl) await page.evaluate((url) => fetch(url, { method: 'DELETE', credentials: 'include' }), invoiceUrl);
      await context.close();
    }
  });
});
