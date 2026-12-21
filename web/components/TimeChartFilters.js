'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Check, ChevronsUpDown, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { rangePresets } from '../lib/time-chart-data.js';
import { Button } from '@seferdesign/ui';
import { ButtonGroup } from './ui/button-group.js';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from './ui/command.js';
import { DatePicker } from './ui/date-picker.js';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover.js';

const billingChoices = [{ value: '', label: 'All' }, { value: 'billable', label: 'Billable' }, { value: 'unbillable', label: 'Unbillable' }];

function ClientPicker({ clients, selected, onChange }) {
  const [open, setOpen] = useState(false);
  const names = clients.filter((client) => selected.includes(client.id)).map((client) => client.name);
  const label = names.length === 0 ? 'All clients' : names.length === 1 ? names[0] : `${names.length} clients`;
  const toggle = (id) => onChange(selected.includes(id) ? selected.filter((value) => value !== id) : [...selected, id]);

  return (
    <div className="flex items-center gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" size="sm" role="combobox" aria-label="Clients" aria-expanded={open} className="min-w-44 justify-between font-normal">
            <span className="truncate">{label}</span>
            <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-0">
          <Command>
            <CommandInput placeholder="Search clients..." />
            <CommandList>
              <CommandEmpty>No clients match.</CommandEmpty>
              <CommandGroup>
                {clients.map((client) => (
                  <CommandItem key={client.id} value={`${client.name} ${client.id}`} onSelect={() => toggle(client.id)}>
                    <Check className={cn('mr-2 size-4', selected.includes(client.id) ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
                    {client.name}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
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
