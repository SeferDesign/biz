'use client';

import { useRouter } from 'next/navigation';
import { Building2, CalendarDays, Clock, FileText, ListTree, Receipt, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiRequest } from '../lib/api-client.js';
import { iconColors } from '../lib/icon-colors.js';
import { CommandPalette } from '@seferdesign/ui';

const resultGroups = [
  { type: 'Client', label: 'Clients', Icon: Users, iconColor: iconColors.clients },
  { type: 'Vendor', label: 'Vendors', Icon: Building2, iconColor: iconColors.vendors },
  { type: 'Invoice', label: 'Invoices', Icon: FileText, iconColor: iconColors.invoices },
  { type: 'Expense', label: 'Expenses', Icon: Receipt, iconColor: iconColors.expenses },
  { type: 'Time entry', label: 'Time', Icon: Clock, iconColor: iconColors.time },
  { type: 'Line item', label: 'Line items', Icon: ListTree, iconColor: iconColors.invoices },
  { type: 'Year', label: 'Years', Icon: CalendarDays, iconColor: iconColors.years }
];

const invoiceIcon = { Icon: FileText, iconColor: iconColors.invoices };
const timeIcon = { Icon: Clock, iconColor: iconColors.time };
const expenseIcon = { Icon: Receipt, iconColor: iconColors.expenses };

// What the dialog offers before anything is typed.
const startGroups = [
  { heading: 'Create', items: [
    { label: 'New invoice', detail: 'Create a client invoice', href: '/invoices/new', ...invoiceIcon },
    { label: 'Log time', detail: 'Record time for a client', href: '/time/new', ...timeIcon },
    { label: 'New expense', detail: 'Record a business expense', href: '/expenses/new', ...expenseIcon },
    { label: 'New client', detail: 'Add a client', href: '/clients/new', Icon: Users, iconColor: iconColors.clients },
    { label: 'New vendor', detail: 'Add a vendor', href: '/vendors/new', Icon: Building2, iconColor: iconColors.vendors },
    { label: 'New financial year', detail: 'Set goals and tax rate', href: '/years/new', Icon: CalendarDays, iconColor: iconColors.years },
    { label: 'New invoice template', detail: 'Create a reusable invoice description', href: '/settings/templates/new', ...invoiceIcon }
  ] },
  // Quick views of logged time. Open time is not yet archived on an invoice.
  { heading: 'Time', items: [
    { label: 'All time', detail: 'Every logged entry', href: '/time' },
    { label: 'Time charts', detail: 'Calendar, timeline, and client breakdowns', href: '/time/charts' },
    { label: 'Open billable time', detail: 'Ready to invoice', href: '/time?status=open&billing=billable' },
    { label: 'Open unbillable time', detail: 'Not yet archived', href: '/time?status=open&billing=unbillable' },
    { label: 'Archived time', detail: 'Already on an invoice', href: '/time?status=archived' }
  ].map((item) => ({ ...item, ...timeIcon })) }
];

// Shortcuts offered right under a matching client or vendor.
const shortcutsFor = {
  Client: (id, title) => [
    { label: `New invoice for ${title}`, href: `/invoices/new?client_id=${id}`, ...invoiceIcon },
    { label: `Log time for ${title}`, href: `/time/new?client_id=${id}`, ...timeIcon }
  ],
  Vendor: (id, title) => [{ label: `New expense for ${title}`, href: `/expenses/new?vendor_id=${id}`, ...expenseIcon }]
};

const action = ({ label, detail, href, Icon, iconColor }, key = href) => ({ key, label, detail, href, icon: Icon, iconClassName: iconColor });

/** ⌘K search and create. It wraps the shell; the box that opens it is the sidebar's (`CommandPaletteTrigger`). */
export default function OmniSearch({ children, disabled = false }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  // The latest answer, and the term it answers; an answer for an older term is ignored rather than cleared.
  const [answer, setAnswer] = useState({ term: '', results: [], failed: false });
  const term = query.trim();
  const canSearch = term.length >= 2;
  const loading = canSearch && answer.term !== term;

  useEffect(() => {
    if (!canSearch) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const body = await apiRequest(`/search?q=${encodeURIComponent(term)}`, { signal: controller.signal, failure: 'Search failed' });
        setAnswer({ term, results: body.results || [], failed: false });
      } catch (cause) {
        if (cause.name !== 'AbortError') setAnswer({ term, results: [], failed: true });
      }
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [canSearch, term]);

  let groups = [];
  if (!term) {
    groups = startGroups.map(({ heading, items }) => ({ heading, items: items.map((item) => action(item)) }));
  } else if (canSearch && !loading) {
    groups = resultGroups.map(({ type, label, Icon, iconColor }) => ({
      heading: label,
      items: answer.results.filter((item) => item.type === type).flatMap((item) => [
        { key: `${item.type}-${item.href}-${item.title}`, label: item.title, description: item.detail, href: item.href, icon: Icon, iconClassName: iconColor },
        ...(shortcutsFor[item.type]?.(encodeURIComponent(item.href.split('/').at(-1)), item.title) ?? []).map((shortcut) => action(shortcut))
      ])
    }));
  }

  return (
    <CommandPalette
      open={open && !disabled}
      onOpenChange={(value) => setOpen(value && !disabled)}
      query={query}
      onQueryChange={setQuery}
      groups={groups}
      onSelect={(item) => router.push(item.href)}
      loading={loading}
      error={canSearch && answer.failed && !loading ? 'Search is temporarily unavailable.' : undefined}
      emptyMessage={canSearch ? 'No matching records.' : 'Type at least two characters to search.'}
      placeholder="Search clients, invoices, expenses..."
      description="Search clients, invoices, expenses, vendors, time entries, line items, and years."
    >
      {children}
    </CommandPalette>
  );
}
