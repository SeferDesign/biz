// End-to-end smoke tests that drive the real UI in Chrome against the running, seeded local stack.
// Usage: npm start && npm run local -- seed   (once), then   npm run test:e2e
// The tests rely on the demo data: Alpha Holdings (client 1) is the sample retainer client, whose time is unbillable.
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
    // Alpha Holdings has no open billable time, so its first line is empty. A client with open billable time starts with an
    // Hourly Work line whose amount is computed (hours times rate) and read-only.
    const { context, page } = await openSignedIn('/invoices/new?client_id=1');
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

describe('time tracking', () => {
  test('time can be logged for a retainer client, starting unbillable, then opened and removed', async () => {
    // Alpha Holdings (client 1) is the demo retainer client, so its time is unbillable unless you say otherwise.
    const { context, page } = await openSignedIn('/time/new?client_id=1');
    const description = `E2E time ${Date.now()}`;
    let entryUrl;
    try {
      assert.equal(await page.locator('input[name="billable"]').isChecked(), false, 'a retainer client starts unbillable');
      await page.locator('input[name="minutes"]').fill('1h30m');
      await page.locator('textarea[name="description"]').fill(description);
      const created = page.waitForResponse((response) => response.request().method() === 'POST' && /\/v1\/time-entries$/.test(new URL(response.url()).pathname));
      await page.locator('form').getByRole('button', { name: 'Log time' }).click();
      const response = await created;
      assert.equal(response.status(), 201);
      const entry = await response.json();
      entryUrl = `${response.url()}/${entry.id}`;
      assert.deepEqual([entry.minutes, entry.billable, entry.client_id], [90, false, 1]);
      assert.match(entry.time, /^\d\d:\d\d$/, 'it is stamped with the time of day');

      await page.waitForURL((url) => url.pathname === '/time', { timeout: 15000 });
      await page.goto(`${baseUrl}/time/${entry.id}`, { waitUntil: 'networkidle', timeout: 60000 });
      assert.equal(await page.locator(errorAlerts).count(), 0);
      assert.ok(await page.getByText('1.50 hours (1h 30m)').first().isVisible(), 'the duration is shown as hours and as typed');
      assert.ok(await page.getByText('Unbillable').first().isVisible());
      assert.ok(await page.getByText(description).first().isVisible());
    } finally {
      // Leave the local database as it was found.
      if (entryUrl) await page.evaluate((url) => fetch(url, { method: 'DELETE', credentials: 'include' }), entryUrl);
      await context.close();
    }
  });

  test('the Time page lists entries with its filters', async () => {
    const { context, page } = await openSignedIn('/time');
    try {
      assert.equal(await page.locator(errorAlerts).count(), 0);
      for (const name of ['All', 'Open', 'Archived', 'Billable', 'Unbillable']) {
        assert.ok(await page.getByRole('link', { name, exact: true }).first().isVisible(), `the ${name} filter is shown`);
      }
      assert.ok(await page.getByRole('columnheader', { name: 'Time', exact: true }).isVisible(), 'entries show a time of day');
      await page.goto(`${baseUrl}/time?status=open&billing=unbillable&client_id=1`, { waitUntil: 'networkidle', timeout: 60000 });
      assert.equal(await page.locator(errorAlerts).count(), 0);
      assert.ok(await page.getByText(/Showing .* only/).isVisible(), 'the client filter is explained');
    } finally {
      await context.close();
    }
  });

  test('the client page groups its details and shows open and archived time', async () => {
    const { context, page } = await openSignedIn('/clients/1');
    try {
      assert.equal(await page.locator(errorAlerts).count(), 0);
      for (const heading of ['Main info', 'Payment terms', 'Time options']) {
        assert.ok(await page.getByRole('heading', { name: heading }).isVisible(), `${heading} is a section`);
      }
      for (const label of ['Open billable time', 'Open unbillable time', 'Archived time', 'Time is billable', 'Archive time on invoices']) {
        assert.ok(await page.getByText(label, { exact: true }).isVisible(), `${label} is shown`);
      }
    } finally {
      await context.close();
    }
  });

  test('the client form has the time defaults and one field for the accounting emails', async () => {
    const { context, page } = await openSignedIn('/clients/1/edit');
    try {
      assert.equal(await page.locator(errorAlerts).count(), 0);
      assert.equal(await page.locator('input[name="time_billable"]').isChecked(), false, 'the retainer client is not billable');
      assert.equal(await page.locator('input[name="archive_time_on_invoice"]').isChecked(), true);
      assert.equal(await page.locator('input[name="accounting_emails"]').count(), 1);
      assert.equal(await page.locator('input[name="email_accounting_2"]').count(), 0);
    } finally {
      await context.close();
    }
  });

  test('a new invoice and a new recurring invoice offer to archive the client\'s open time', async () => {
    const { context, page } = await openSignedIn('/invoices/new?client_id=1');
    try {
      assert.equal(await page.locator(errorAlerts).count(), 0);
      assert.equal(await page.locator('input[name="archive_time"]').isChecked(), true);
      assert.ok(await page.getByText(/Archive [\d.]+ h billable and [\d.]+ h unbillable time for Alpha Holdings/).isVisible());
      await page.goto(`${baseUrl}/invoices/recurring/new`, { waitUntil: 'networkidle', timeout: 60000 });
      assert.equal(await page.locator(errorAlerts).count(), 0);
      assert.equal(await page.locator('input[name="archive_time"]').count(), 1);
    } finally {
      await context.close();
    }
  });

  test('the command palette offers time actions and time shortcuts for a client', async () => {
    const { context, page } = await openSignedIn('/');
    try {
      await page.keyboard.press('ControlOrMeta+K');
      for (const name of ['Log time', 'All time', 'Open billable time', 'Open unbillable time', 'Archived time']) {
        assert.ok(await page.getByRole('option', { name: new RegExp(`^${name}`) }).first().isVisible(), `${name} is offered`);
      }
      await page.keyboard.type('alpha');
      await page.getByRole('option', { name: /Log time for Alpha Holdings/ }).waitFor({ timeout: 15000 });
      assert.ok(await page.getByRole('option', { name: /New invoice for Alpha Holdings/ }).isVisible());
    } finally {
      await context.close();
    }
  });
});
