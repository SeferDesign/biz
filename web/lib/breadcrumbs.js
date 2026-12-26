// Every page gets the same trail: Overview > section > (sub-section) > record > action.
// Each crumb except the current page links to a real page.
const pageLabels = {
  '/clients': 'Clients',
  '/invoices': 'Invoices',
  '/invoices/recurring': 'Recurring',
  '/time': 'Time',
  '/time/charts': 'Charts',
  '/vendors': 'Vendors',
  '/expenses': 'Expenses',
  '/expenses/recurring': 'Recurring',
  '/expenses/bulk': 'Bulk Add',
  '/years': 'Years',
  '/best': 'Best Performances',
  '/payments': 'Payment Options',
  '/payment': 'Payment',
  '/history': 'Change History',
  '/settings/backups': 'Backup Status',
  '/settings/templates': 'Templates',
  '/settings/account/profile': 'Profile',
  '/settings/account/api-keys': 'API Keys',
  '/settings/account/password': 'Password',
  '/settings/account/security': 'Security'
};

// Pages that sit under another section in the trail rather than under Overview directly.
const parents = {
  '/settings/templates': [{ label: 'Invoices', href: '/invoices' }],
  '/settings/account': [{ label: 'Account', href: '/settings/account' }]
};

// Records without a detail page: their edit page is the record's page, so no extra "Edit" crumb.
const editOnlyParents = new Set(['/invoices/recurring', '/expenses/recurring', '/settings/templates']);

const singulars = { clients: 'Client', invoices: 'Invoice', vendors: 'Vendor', expenses: 'Expense', time: 'Time entry' };

const yearPages = { 'schedule-c': 'Schedule C', stripe: 'Stripe', checklist: 'Checklist' };

export function getBreadcrumbItems(pathname, recordLabel) {
  const home = { label: 'Overview', href: '/' };
  const segments = pathname.split('/').filter(Boolean);
  if (segments.length === 0) return [{ label: home.label }];

  const items = [home];
  const accountPage = pathname.startsWith('/settings/account');
  const templatePage = pathname.startsWith('/settings/templates');
  if (templatePage) items.push(...parents['/settings/templates']);
  if (accountPage) items.push(...parents['/settings/account']);

  let path = '';
  let parentPath = '';
  let recordParent = '';
  for (const [index, segment] of segments.entries()) {
    path += `/${segment}`;
    const isLast = index === segments.length - 1;
    if (path === '/settings' || path === '/settings/account') { parentPath = path; continue; }
    if (pageLabels[path]) {
      items.push({ label: pageLabels[path], href: path });
    } else if (segments[0] === 'years' && yearPages[segment]) {
      items.push({ label: yearPages[segment], href: path });
    } else if (segment === 'new') {
      items.push({ label: 'New', href: path });
    } else if (segment === 'edit') {
      if (!editOnlyParents.has(recordParent)) items.push({ label: 'Edit', href: path });
    } else {
      const recurring = parentPath.endsWith('/recurring');
      const fallback = parentPath === '/years' ? segment
        : recurring ? `Rule #${segment}`
        : parentPath === '/settings/templates' ? `Template #${segment}`
        : `${singulars[segments[0]] || 'Record'} #${segment}`;
      // Recurring rules and templates are only reachable through their edit page.
      const href = editOnlyParents.has(parentPath) ? `${path}/edit` : path;
      recordParent = parentPath;
      items.push({ label: (isLast || segments[index + 1] === 'edit') && recordLabel ? recordLabel : fallback, href });
    }
    parentPath = path;
  }
  // The current page is the last crumb and is not a link.
  const { href, ...current } = items.at(-1);
  return [...items.slice(0, -1), current];
}
