'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { X } from 'lucide-react';
import { rangePresets } from '../lib/time-chart-data.js';
import { Button, RichSelect } from '@seferdesign/ui';
import { ButtonGroup } from './ui/button-group.js';
import { DatePicker } from './ui/date-picker.js';

const billingChoices = [{ value: '', label: 'All' }, { value: 'billable', label: 'Billable' }, { value: 'unbillable', label: 'Unbillable' }];

function ClientPicker({ clients, selected, onChange }) {
  return (
    <div className="flex items-center gap-1">
      <RichSelect
        searchable
        multiple
        aria-label="Clients"
        className="w-auto min-w-44"
        value={selected}
        onValueChange={onChange}
        placeholder="All clients"
        summary={(chosen) => `${chosen.length} clients`}
        searchPlaceholder="Search clients..."
        emptyMessage="No clients match."
        options={clients.map((client) => ({ value: client.id, label: client.name }))}
      />
      {selected.length > 0 && (
        <Button type="button" variant="ghost" size="icon" className="size-9" aria-label="Show all clients" onClick={() => onChange([])}>
          <X aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}

// Every change is written to the URL, so a filtered chart can be bookmarked and the page itself stays a server component.
export default function TimeChartFilters({ clients, range, from, to, selectedClients, billing, view, group }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function go(changes) {
    const next = { range, from, to, clients: selectedClients, billing, view, group, ...changes };
    const params = new URLSearchParams();
    if (next.from || next.to) {
      if (next.from) params.set('from', next.from);
      if (next.to) params.set('to', next.to);
    } else if (next.range) {
      params.set('range', next.range);
    }
    if (next.clients.length) params.set('clients', next.clients.join(','));
    if (next.billing) params.set('billing', next.billing);
    if (next.view) params.set('view', next.view);
    if (next.group) params.set('group', next.group);
    startTransition(() => router.push(`/time/charts?${params}`, { scroll: false }));
  }

  return (
    <div className="grid gap-3" aria-busy={pending}>
      <div className="filter-row">
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className="text-sm text-muted-foreground">Period</span>
          <ButtonGroup aria-label="Period" className="flex-wrap">
            {rangePresets.map((preset) => (
              <Button
                key={preset.value}
                type="button"
                size="sm"
                variant={range === preset.value ? 'default' : 'outline'}
                aria-pressed={range === preset.value}
                onClick={() => go({ range: preset.value, from: '', to: '' })}
              >
                {preset.label}
              </Button>
            ))}
          </ButtonGroup>
        </div>
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className="text-sm text-muted-foreground">Billing</span>
          <ButtonGroup aria-label="Billing filter">
            {billingChoices.map((choice) => (
              <Button key={choice.label} type="button" size="sm" variant={billing === choice.value ? 'default' : 'outline'} aria-pressed={billing === choice.value} onClick={() => go({ billing: choice.value })}>
                {choice.label}
              </Button>
            ))}
          </ButtonGroup>
        </div>
      </div>
      <div className="filter-row">
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className="text-sm text-muted-foreground">Clients</span>
          <ClientPicker clients={clients} selected={selectedClients} onChange={(ids) => go({ clients: ids })} />
        </div>
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className="text-sm text-muted-foreground">From</span>
          <DatePicker label="From date" value={from || ''} max={to || undefined} onChange={(value) => value !== (from || '') && go({ from: value, to: to || '' })} className="w-52" inputClassName="h-9 text-sm" />
        </div>
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className="text-sm text-muted-foreground">To</span>
          <DatePicker label="To date" value={to || ''} min={from || undefined} onChange={(value) => value !== (to || '') && go({ from: from || '', to: value })} className="w-52" inputClassName="h-9 text-sm" />
        </div>
      </div>
    </div>
  );
}
