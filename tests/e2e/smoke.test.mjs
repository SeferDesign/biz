// End-to-end smoke tests that drive the real UI in Chrome against the running, seeded local stack.
// Usage: npm start && npm run local -- seed   (once), then   npm run test:e2e
// The tests rely on the demo data: Alpha Holdings (client 1) is the sample retainer client, whose time is unbillable.
// Needs Chrome installed. Not part of `npm test` or CI, because it needs the Docker stack.
// Environment: see support.mjs. The record edit and delete flows, and the public payment pages, are in records.test.mjs.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { describe, test } from 'node:test';
import { apiUrl, errorAlerts, goTo, isApiResponse, newContext, openLogin, openSignedIn, password, submitLogin, useBrowser } from './support.mjs';

const year = new Intl.DateTimeFormat('en-US', { timeZone: process.env.TZ || 'America/Chicago', year: 'numeric' }).format(new Date());

useBrowser();

describe('authentication', () => {
  test('signed-out visitors are sent to the login page', async () => {
    const context = await newContext();
    const page = await context.newPage();
    await goTo(page, `/invoices`);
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
      // The form archives the client's open time by default, and deleting the invoice afterwards would not bring it back.
      await page.locator('input[name="archive_time"]').uncheck();
      const created = page.waitForResponse((response) => response.request().method() === 'POST' && /\/v1\/invoices$/.test(new URL(response.url()).pathname));
      await page.getByRole('button', { name: 'Create as draft' }).click();
      const response = await created;
      assert.equal(response.status(), 201);
      const invoiceId = (await response.json()).id;
      assert.ok(invoiceId, 'the API returned the new invoice id');
      invoiceUrl = `${response.url()}/${invoiceId}`;

      await page.waitForURL((url) => url.pathname === '/invoices', { timeout: 15000 });
      await goTo(page, `/invoices/${invoiceUrl.split('/').pop()}`);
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
      await goTo(page, `/time/${entry.id}`);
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
      await goTo(page, `/time?status=open&billing=unbillable&client_id=1`);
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

  test('the client form has the time defaults and the client\'s people, not the old contact and accounting emails', async () => {
    const { context, page } = await openSignedIn('/clients/1/edit');
    try {
      assert.equal(await page.locator(errorAlerts).count(), 0);
      assert.equal(await page.locator('input[name="time_billable"]').isChecked(), false, 'the retainer client is not billable');
      assert.equal(await page.locator('input[name="archive_time_on_invoice"]').isChecked(), true);
      assert.equal(await page.locator('input[name="accounting_emails"], input[name="contact"], input[name="email_accounting_2"]').count(), 0);
      assert.ok(await page.getByRole('heading', { name: 'People' }).isVisible());
      assert.equal(await page.locator('.person-row input[type="email"]').first().inputValue(), 'accounting@alpha-holdings.example');
      assert.equal(await page.locator('.person-row input').first().inputValue(), 'Jordan Example');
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
      await goTo(page, `/invoices/recurring/new`);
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

describe('OAuth for MCP clients', () => {
  test('the API keys page lists the MCP URL, and an app can be approved with read-only access then disconnected', async () => {
    const { context, page } = await openSignedIn('/settings/account/api-keys');
    try {
      assert.match(await page.getByLabel('MCP server URL').inputValue(), /\/v1\/mcp$/);

      const redirect = 'http://127.0.0.1:8765/callback';
      // Like a real client, register and exchange codes without cookies; these endpoints allow any origin.
      const registered = await page.evaluate(async ({ url, redirectUri }) => {
        const response = await fetch(`${url}/oauth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ client_name: 'E2E client', redirect_uris: [redirectUri] })
        });
        return { status: response.status, body: await response.json() };
      }, { url: apiUrl, redirectUri: redirect });
      assert.equal(registered.status, 201);
      const verifier = randomBytes(32).toString('base64url');
      const request = new URLSearchParams({
        response_type: 'code', client_id: registered.body.client_id, redirect_uri: redirect, state: 's1', scope: 'read',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256'
      });

      await page.route(/^http:\/\/127\.0\.0\.1:8765\//, (route) => route.fulfill({ status: 200, body: 'ok' }));
      await goTo(page, `/oauth/authorize?${request}`);
      assert.ok(await page.getByText('Connect E2E client?').isVisible());
      assert.equal(await page.locator('input[name="write"]').count(), 0, 'write is not offered when only read was requested');
      const callback = page.waitForRequest((candidate) => candidate.url().startsWith(redirect));
      await page.getByRole('button', { name: 'Allow' }).click();
      const returned = new URL((await callback).url());
      assert.equal(returned.searchParams.get('state'), 's1');

      // The browser has left for the app's address; come back to exchange the code the way the app's server would.
      await goTo(page, '/settings/account/api-keys');
      const exchange = await page.evaluate(async ({ url, clientId, code, redirectUri, codeVerifier }) => {
        const response = await fetch(`${url}/oauth/token`, {
          method: 'POST',
          body: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, code, redirect_uri: redirectUri, code_verifier: codeVerifier })
        });
        return { status: response.status, body: await response.json() };
      }, { url: apiUrl, clientId: registered.body.client_id, code: returned.searchParams.get('code'), redirectUri: redirect, codeVerifier: verifier });
      assert.equal(exchange.status, 200);
      assert.equal(exchange.body.scope, 'read');

      await goTo(page, '/settings/account/api-keys');
      const row = page.getByRole('row').filter({ hasText: 'E2E client' });
      assert.ok(await row.getByText('Read only').isVisible());
      const removed = page.waitForResponse(isApiResponse('DELETE', /\/auth\/oauth\/grants\/\d+$/));
      await row.getByRole('button', { name: 'Disconnect' }).click();
      assert.equal((await removed).status(), 204);
      const rejected = await page.evaluate(async ({ url, token }) => (await fetch(`${url}/clients`, { headers: { Authorization: `Bearer ${token}` } })).status,
        { url: apiUrl, token: exchange.body.access_token });
      assert.equal(rejected, 401);
    } finally {
      await context.close();
    }
  });
});

describe('device code sign-in', () => {
  test('a code from a program with no browser can be entered, checked, and approved on the web', async () => {
    const { context, page } = await openSignedIn('/oauth/device');
    try {
      const started = await page.evaluate(async (url) => {
        const registered = await (await fetch(`${url}/oauth/register`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ client_name: 'E2E terminal', redirect_uris: ['http://127.0.0.1/callback'] })
        })).json();
        const device = await (await fetch(`${url}/oauth/device_authorization`, { method: 'POST', body: new URLSearchParams({ client_id: registered.client_id, scope: 'read write' }) })).json();
        return { clientId: registered.client_id, device };
      }, apiUrl);

      await page.getByLabel('Code').fill(started.device.user_code.toLowerCase());
      await page.getByRole('button', { name: 'Continue' }).click();
      await page.getByText('Connect E2E terminal?').waitFor();
      assert.ok(await page.getByText(started.device.user_code).first().isVisible(), 'the code is shown back for checking');
      await page.locator('input[name="write"]').uncheck();
      await page.getByRole('button', { name: 'Allow' }).click();
      await page.getByText('E2E terminal is connected').waitFor();

      const issued = await page.evaluate(async ({ url, clientId, deviceCode }) => {
        const response = await fetch(`${url}/oauth/token`, {
          method: 'POST',
          body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:device_code', client_id: clientId, device_code: deviceCode })
        });
        return { status: response.status, body: await response.json() };
      }, { url: apiUrl, clientId: started.clientId, deviceCode: started.device.device_code });
      assert.equal(issued.status, 200);
      assert.equal(issued.body.scope, 'read');

      await goTo(page, '/oauth/device?user_code=BBBB-BBBB');
      assert.ok(await page.getByText("This code can't be used").isVisible());
      await goTo(page, '/settings/account/api-keys');
      const removed = page.waitForResponse(isApiResponse('DELETE', /\/auth\/oauth\/grants\/\d+$/));
      await page.getByRole('row').filter({ hasText: 'E2E terminal' }).getByRole('button', { name: 'Disconnect' }).click();
      assert.equal((await removed).status(), 204);
    } finally {
      await context.close();
    }
  });
});

describe('API key scopes', () => {
  test('a read-only key can be created, can read, cannot write, and can be deleted', async () => {
    const { context, page } = await openSignedIn('/settings/account/api-keys');
    try {
      const key = `e2e_${randomBytes(12).toString('hex')}`;
      await page.getByLabel('Label', { exact: true }).fill('E2E read-only key');
      await page.getByLabel('Key', { exact: true }).fill(key);
      await page.locator('select[name="scope"]').selectOption('read');
      const created = page.waitForResponse(isApiResponse('POST', /\/auth\/api-keys$/));
      await page.getByRole('button', { name: 'Create key' }).click();
      const response = await created;
      assert.equal(response.status(), 201);
      assert.equal((await response.json()).scope, 'read');

      const statuses = await page.evaluate(async ({ url, token }) => {
        const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
        const read = await fetch(`${url}/clients`, { headers });
        const write = await fetch(`${url}/clients`, { method: 'POST', headers, body: JSON.stringify({ name: 'Should not exist' }) });
        return { read: read.status, write: write.status, code: (await write.json()).code };
      }, { url: apiUrl, token: key });
      assert.deepEqual(statuses, { read: 200, write: 403, code: 'insufficient_scope' });

      const row = page.getByRole('row').filter({ has: page.locator('input[value="E2E read-only key"]') });
      assert.equal(await row.getByLabel(/^Access for API key/).inputValue(), 'read');
      const removed = page.waitForResponse(isApiResponse('DELETE', /\/auth\/api-keys\/\d+$/));
      await row.getByRole('button', { name: 'Delete' }).click();
      assert.equal((await removed).status(), 204);
    } finally {
      await context.close();
    }
  });
});
