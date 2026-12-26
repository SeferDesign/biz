import test from 'node:test';
import assert from 'node:assert/strict';
import { getBreadcrumbItems } from '../lib/breadcrumbs.js';

const trail = (path, label) => getBreadcrumbItems(path, label).map((item) => item.label).join(' > ');

test('every trail starts at Overview, and only the current page is not a link', () => {
  assert.equal(trail('/'), 'Overview');
  for (const path of ['/clients', '/clients/7', '/clients/7/edit', '/invoices/new', '/best', '/history', '/settings/backups',
    '/settings/templates/new', '/settings/account/profile', '/expenses/bulk', '/invoices/recurring/3/edit']) {
    const items = getBreadcrumbItems(path);
    assert.equal(items[0].label, 'Overview', path);
    assert.ok(items.slice(0, -1).every((item) => item.href), `${path} has an unlinked parent`);
    assert.equal(items.at(-1).href, undefined, path);
  }
});

test('record pages use the record name when the page supplies one', () => {
  assert.equal(trail('/clients/7'), 'Overview > Clients > Client #7');
  assert.equal(trail('/clients/7', 'Acme Inc.'), 'Overview > Clients > Acme Inc.');
  assert.equal(trail('/vendors/2/edit', 'Hosting Co'), 'Overview > Vendors > Hosting Co > Edit');
  assert.equal(trail('/years/2025'), 'Overview > Years > 2025');
  assert.equal(trail('/years/2025/schedule-c'), 'Overview > Years > 2025 > Schedule C');
  assert.equal(trail('/clients/7', 'Acme Inc.').includes('Workspace'), false);
});

test('new, bulk and nested pages get proper crumbs', () => {
  assert.equal(trail('/invoices/new'), 'Overview > Invoices > New');
  assert.equal(trail('/expenses/bulk'), 'Overview > Expenses > Bulk Add');
  assert.equal(trail('/invoices/recurring/new'), 'Overview > Invoices > Recurring > New');
  assert.equal(trail('/settings/templates'), 'Overview > Invoices > Templates');
  assert.equal(trail('/settings/templates/new'), 'Overview > Invoices > Templates > New');
});

test('records that are edited directly have no separate Edit crumb', () => {
  assert.equal(trail('/invoices/recurring/3/edit', 'Retainer'), 'Overview > Invoices > Recurring > Retainer');
  assert.equal(trail('/settings/templates/4/edit', 'Hourly'), 'Overview > Invoices > Templates > Hourly');
  assert.equal(getBreadcrumbItems('/expenses/recurring/3/edit').at(-1).label, 'Rule #3');
  assert.equal(getBreadcrumbItems('/invoices/recurring/3/edit').at(-2).label, 'Recurring');
});

test('account pages sit under Account', () => {
  assert.equal(trail('/settings/account/api-keys'), 'Overview > Account > API Keys');
});

test('time entries get a section, record, and edit trail', () => {
  assert.equal(trail('/time'), 'Overview > Time');
  assert.equal(trail('/time/new'), 'Overview > Time > New');
  assert.equal(trail('/time/charts'), 'Overview > Time > Charts');
  assert.equal(trail('/time/5'), 'Overview > Time > Time entry #5');
  assert.equal(trail('/time/5/edit', 'Acme · 2025-04-01'), 'Overview > Time > Acme · 2025-04-01 > Edit');
});
