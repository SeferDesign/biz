'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useRouter } from 'next/navigation';
import { Building2, CalendarDays, Clock, FileText, ListTree, Receipt, Search, Users } from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api-client.js';
import { iconColors } from '../lib/icon-colors.js';
import { Command, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from './ui/command.js';
import { Kbd } from './ui/kbd.js';
import { Skeleton } from './ui/skeleton.js';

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

function LinkItem({ label, detail, href, Icon, iconColor, onSelect }) {
  return (
    <CommandItem value={`${label} ${detail ?? ''}`} onSelect={() => onSelect(href)}>
      <Icon className={`size-4 shrink-0 ${iconColor}`} aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {detail && <span className="truncate text-xs text-muted-foreground">{detail}</span>}
    </CommandItem>
  );
}

// The search box and its results. It exists only while the dialog is open, so closing the dialog forgets the query.
function SearchPanel({ onSelect }) {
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

  const groupedResults = resultGroups
    .map((group) => ({ ...group, items: answer.results.filter((item) => item.type === group.type) }))
    .filter((group) => group.items.length > 0);

  return (
    <Command className="rounded-none border-0 p-0 shadow-none" shouldFilter={false} loop>
      <CommandInput
        aria-label="Search"
        aria-keyshortcuts="Meta+K Control+K"
        placeholder="Search clients, invoices, expenses..."
        value={query}
        onValueChange={setQuery}
      />
      <CommandList aria-label="Search results" className="max-h-[min(60vh,26rem)] p-1">
        {!term && startGroups.map(({ heading, items }, index) => (
          <Fragment key={heading}>
            {index > 0 && <CommandSeparator />}
            <CommandGroup heading={heading}>
              {items.map((item) => <LinkItem key={item.href} {...item} onSelect={onSelect} />)}
            </CommandGroup>
          </Fragment>
        ))}
        {canSearch && <CommandSeparator />}
        {loading ? (
          <div className="space-y-2 p-3" role="status" aria-label="Searching records">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-4/5" />
            <Skeleton className="h-10 w-3/5" />
            <span className="sr-only">Searching records...</span>
          </div>
        ) : canSearch && answer.failed ? (
          <div className="py-8 text-center text-sm text-muted-foreground" role="status">Search is temporarily unavailable.</div>
        ) : canSearch ? (
          <>
            {groupedResults.map(({ type, label, Icon, iconColor, items }, index) => (
              <Fragment key={type}>
                {index > 0 && <CommandSeparator />}
                <CommandGroup heading={label}>
                  {items.map((item) => (
                    <Fragment key={`${item.type}-${item.href}-${item.title}`}>
                      <CommandItem value={`${item.type}-${item.href}-${item.title}`} onSelect={() => onSelect(item.href)}>
                        <Icon className={`size-4 shrink-0 ${iconColor}`} aria-hidden="true" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{item.title}</span>
                          {item.detail && <span className="block truncate text-xs text-muted-foreground">{item.detail}</span>}
                        </span>
                      </CommandItem>
                      {shortcutsFor[item.type]?.(encodeURIComponent(item.href.split('/').at(-1)), item.title).map((shortcut) => (
                        <LinkItem key={shortcut.href} {...shortcut} onSelect={onSelect} />
                      ))}
                    </Fragment>
                  ))}
                </CommandGroup>
              </Fragment>
            ))}
            {!groupedResults.length && (
              <div className="px-4 py-6 text-center text-sm text-muted-foreground" role="status">No matching records.</div>
            )}
          </>
        ) : (
          <div className="px-4 py-8 text-center text-sm text-muted-foreground">
            {term ? 'Type at least two characters to search.' : 'Choose an action or type at least two characters to search.'}
          </div>
        )}
      </CommandList>
    </Command>
  );
}

export default function OmniSearch({ compact = false }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function toggleShortcut(event) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      setOpen((current) => !current);
    }
    document.addEventListener('keydown', toggleShortcut);
    return () => document.removeEventListener('keydown', toggleShortcut);
  }, []);

  function navigateTo(href) {
    setOpen(false);
    router.push(href);
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Trigger asChild>
        <button
          type="button"
          aria-label="Search"
          title={compact ? 'Search' : undefined}
          className={compact
            ? 'flex size-8 shrink-0 items-center justify-center rounded-md text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
            : 'flex h-10 w-full min-w-0 max-w-lg items-center gap-2 rounded-md border border-border bg-background px-3 text-left text-sm text-muted-foreground shadow-sm hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'}
        >
          <Search className="size-4 shrink-0" aria-hidden="true" />
          {compact ? <span className="sr-only">Search</span> : <>
            <span className="min-w-0 flex-1 truncate">Search...</span>
            <Kbd aria-hidden="true">⌘K</Kbd>
          </>}
        </button>
      </DialogPrimitive.Trigger>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] data-[state=closed]:animate-out data-[state=open]:animate-in" />
        <DialogPrimitive.Content className="fixed left-1/2 top-[12vh] z-50 w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-2xl outline-none">
          <DialogPrimitive.Title className="sr-only">Search</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">Search clients, invoices, expenses, vendors, time entries, line items, and years.</DialogPrimitive.Description>
          <SearchPanel onSelect={navigateTo} />
          <div data-keyboard-hint="" className="flex items-center justify-between border-t px-3 py-2 text-xs text-muted-foreground">
            <span>Use arrows to navigate and Enter to open</span>
            <span className="flex items-center gap-1"><Kbd aria-hidden="true">Esc</Kbd><span>to close</span></span>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
