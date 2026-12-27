// End-to-end tests for the flows the smoke tests skip: editing and deleting records through the UI, marking an invoice paid,
// and the pages a client reaches without signing in (the payment options and an invoice link with its access token).
// Records the tests make are made through the UI where that is the flow under test and through the API otherwise, and are
// always deleted afterwards. Needs the running, seeded local stack; see smoke.test.mjs and support.mjs.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { apiCall, errorAlerts, goTo, isApiResponse, openSignedIn, openSignedOut, today, useBrowser } from './support.mjs';

useBrowser();

// Confirms the "Delete" dialog the detail pages open (components/DeleteButton.js) and waits for the DELETE to succeed.
async function deleteThroughDialog(page, pathPattern) {
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  const deleted = page.waitForResponse(isApiResponse('DELETE', pathPattern));
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click();
  const response = await deleted;
  assert.ok(response.ok(), `the delete was accepted (${response.status()})`);
}

async function createInvoice(page, description) {
  const { status, body } = await apiCall(page, 'POST', '/invoices', { client_id: 1, date: today(), description, cost: 12.34, status: 'draft' });
  assert.equal(status, 201, `the fixture invoice was created (${JSON.stringify(body)})`);
  return body.id;
}

describe('records can be created, edited and deleted in the UI', () => {
  test('a vendor', async () => {
    const { context, page } = await openSignedIn('/vendors/new');
    const name = `E2E vendor ${Date.now()}`;
    let id;
    try {
      await page.locator('input[name="name"]').fill(name);
      const created = page.waitForResponse(isApiResponse('POST', /\/v1\/vendors$/));
      await page.getByRole('button', { name: 'Create Vendor' }).click();
      const response = await created;
      assert.equal(response.status(), 201);
      id = (await response.json()).id;
      assert.ok(id, 'the API returned the new vendor id');

      await goTo(page, `/vendors/${id}`);
      assert.equal(await page.locator(errorAlerts).count(), 0);
      assert.ok(await page.getByText(name).first().isVisible(), 'the new vendor is shown');

      const renamed = `${name} renamed`;
      await goTo(page, `/vendors/${id}/edit`);
      assert.equal(await page.locator('input[name="name"]').inputValue(), name, 'the form starts with the saved name');
      await page.locator('input[name="name"]').fill(renamed);
      const saved = page.waitForResponse(isApiResponse('PATCH', new RegExp(`/v1/vendors/${id}$`)));
      await page.getByRole('button', { name: 'Save Changes' }).click();
      assert.equal((await saved).status(), 200);
      await page.waitForURL((url) => url.pathname === `/vendors/${id}`, { timeout: 15000 });
      await page.getByText(renamed).first().waitFor({ timeout: 15000 });

      await deleteThroughDialog(page, new RegExp(`/v1/vendors/${id}$`));
      await page.waitForURL((url) => url.pathname === '/vendors', { timeout: 15000 });
      assert.equal((await apiCall(page, 'GET', `/vendors/${id}`)).status, 404, 'the vendor is gone');
      id = undefined;
    } finally {
      if (id) await apiCall(page, 'DELETE', `/vendors/${id}`);
      await context.close();
    }
  });

  test('an expense', async () => {
    const { context, page } = await openSignedIn('/expenses');
    const name = `E2E expense ${Date.now()}`;
    let vendorId;
    let expenseId;
    try {
      const vendor = await apiCall(page, 'POST', '/vendors', { name: `E2E expense vendor ${Date.now()}` });
      assert.equal(vendor.status, 201);
      vendorId = vendor.body.id;
      const expense = await apiCall(page, 'POST', '/expenses', { name, vendor_id: vendorId, date: today(), cost: 5.5, account: 'Business' });
      assert.equal(expense.status, 201, JSON.stringify(expense.body));
      expenseId = expense.body.id;

      await goTo(page, `/expenses/${expenseId}/edit`);
      assert.equal(await page.locator('input[name="name"]').inputValue(), name);
      assert.equal(Number(await page.locator('input[name="cost"]').inputValue()), 5.5);
      const renamed = `${name} renamed`;
      await page.locator('input[name="name"]').fill(renamed);
      await page.locator('input[name="cost"]').fill('7.25');
      const saved = page.waitForResponse(isApiResponse('PATCH', new RegExp(`/v1/expenses/${expenseId}$`)));
      await page.getByRole('button', { name: 'Save Changes' }).click();
      assert.equal((await saved).status(), 200);
      await page.waitForURL((url) => url.pathname === `/expenses/${expenseId}`, { timeout: 15000 });
      await page.getByText(renamed).first().waitFor({ timeout: 15000 });
      assert.equal(Number((await apiCall(page, 'GET', `/expenses/${expenseId}`)).body.cost), 7.25, 'the new cost was saved');

      await deleteThroughDialog(page, new RegExp(`/v1/expenses/${expenseId}$`));
      await page.waitForURL((url) => url.pathname === '/expenses', { timeout: 15000 });
      assert.equal((await apiCall(page, 'GET', `/expenses/${expenseId}`)).status, 404, 'the expense is gone');
      expenseId = undefined;
    } finally {
      if (expenseId) await apiCall(page, 'DELETE', `/expenses/${expenseId}`);
      if (vendorId) await apiCall(page, 'DELETE', `/vendors/${vendorId}`);
      await context.close();
    }
  });

  test('cancelling the delete dialog keeps the record', async () => {
    const { context, page } = await openSignedIn('/vendors');
    let id;
    try {
      const vendor = await apiCall(page, 'POST', '/vendors', { name: `E2E keep vendor ${Date.now()}` });
      assert.equal(vendor.status, 201);
      id = vendor.body.id;
      await goTo(page, `/vendors/${id}`);
      await page.getByRole('button', { name: 'Delete', exact: true }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
      await page.getByRole('alertdialog').waitFor({ state: 'hidden', timeout: 15000 });
      assert.equal(new URL(page.url()).pathname, `/vendors/${id}`, 'still on the vendor');
      assert.equal((await apiCall(page, 'GET', `/vendors/${id}`)).status, 200, 'the vendor still exists');
    } finally {
      if (id) await apiCall(page, 'DELETE', `/vendors/${id}`);
      await context.close();
    }
  });
});

describe('invoices', () => {
  test('an invoice can be edited and marked paid', async () => {
    const { context, page } = await openSignedIn('/invoices');
    const description = `E2E invoice ${Date.now()}`;
    let id;
    try {
      id = await createInvoice(page, description);

      await goTo(page, `/invoices/${id}/edit`);
      assert.equal(await page.locator('textarea[name="description"]').inputValue(), description);
      const renamed = `${description} edited`;
      await page.locator('textarea[name="description"]').fill(renamed);
      const saved = page.waitForResponse(isApiResponse('PATCH', new RegExp(`/v1/invoices/${id}$`)));
      await page.getByRole('button', { name: 'Save Changes' }).click();
      assert.equal((await saved).status(), 200);
      await page.waitForURL((url) => url.pathname === `/invoices/${id}`, { timeout: 15000 });
      assert.equal((await apiCall(page, 'GET', `/invoices/${id}`)).body.description, renamed, 'the new description was saved');

      assert.equal(Boolean((await apiCall(page, 'GET', `/invoices/${id}`)).body.paid), false, 'it starts unpaid');
      const paid = page.waitForResponse(isApiResponse('PATCH', new RegExp(`/v1/invoices/${id}$`)));
      await page.getByRole('button', { name: 'Mark as paid', exact: true }).click();
      assert.equal((await paid).status(), 200);
      await page.getByRole('button', { name: 'Mark as paid', exact: true }).waitFor({ state: 'detached', timeout: 15000 });
      const invoice = (await apiCall(page, 'GET', `/invoices/${id}`)).body;
      assert.equal(Boolean(invoice.paid), true, 'the invoice is marked paid');
      assert.ok(invoice.paiddate, 'it has a paid date');
      assert.ok(await page.getByText(/paid/i).first().isVisible(), 'the page shows it as paid');
    } finally {
      if (id) await apiCall(page, 'DELETE', `/invoices/${id}`);
      await context.close();
    }
  });

  test('an invoice can be deleted from its page', async () => {
    const { context, page } = await openSignedIn('/invoices');
    let id;
    try {
      id = await createInvoice(page, `E2E delete invoice ${Date.now()}`);
      await goTo(page, `/invoices/${id}`);
      await deleteThroughDialog(page, new RegExp(`/v1/invoices/${id}$`));
      await page.waitForURL((url) => url.pathname === '/invoices', { timeout: 15000 });
      assert.equal((await apiCall(page, 'GET', `/invoices/${id}`)).status, 404, 'the invoice is gone');
      id = undefined;
    } finally {
      if (id) await apiCall(page, 'DELETE', `/invoices/${id}`);
      await context.close();
    }
  });
});

describe('pages a client reaches without signing in', () => {
  for (const path of ['/payment', '/payments']) {
    test(`${path} shows the payment options`, async () => {
      const { context, page } = await openSignedOut(path);
      try {
        assert.equal(new URL(page.url()).pathname, path, 'not sent to the login page');
        assert.ok(await page.getByRole('heading', { name: 'Payment options', exact: true }).isVisible());
        assert.ok(await page.getByRole('heading', { name: 'Zelle', exact: true }).isVisible(), 'the other ways to pay are listed');
        assert.equal(await page.locator(errorAlerts).count(), 0);
      } finally {
        await context.close();
      }
    });
  }

  test('an invoice link opens with its access token, and not without it', async () => {
    const { context, page } = await openSignedIn('/invoices');
    const description = `E2E public invoice ${Date.now()}`;
    let id;
    try {
      id = await createInvoice(page, description);
      // A draft is not visible through its link.
      await apiCall(page, 'PATCH', `/invoices/${id}`, { status: 'sent' });
      const token = (await apiCall(page, 'POST', `/invoices/${id}/access-token`)).body?.access_token;
      assert.ok(token, 'the API issued an access token');

      const shared = await openSignedOut(`/invoices/${id}?access_token=${encodeURIComponent(token)}`);
      try {
        assert.equal(new URL(shared.page.url()).pathname, `/invoices/${id}`, 'the link opens the invoice');
        assert.equal(await shared.page.locator(errorAlerts).count(), 0);
        assert.ok(await shared.page.getByText(description).first().isVisible(), 'the invoice is shown');
      } finally {
        await shared.context.close();
      }

      for (const query of ['', `?access_token=${token}wrong`]) {
        const blocked = await openSignedOut(`/invoices/${id}${query}`);
        try {
          assert.match(new URL(blocked.page.url()).pathname, /^\/login/, `${query || 'no token'} is sent to the login page`);
        } finally {
          await blocked.context.close();
        }
      }
    } finally {
      if (id) await apiCall(page, 'DELETE', `/invoices/${id}`);
      await context.close();
    }
  });
});
