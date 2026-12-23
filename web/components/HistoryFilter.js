'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Building2, CalendarDays, Clock, FileText, ListFilter, Receipt, Users } from 'lucide-react';
import { FilterBar, RichSelect } from '@seferdesign/ui';

const options = [
  { value: '', label: 'All records', icon: <ListFilter aria-hidden="true" /> },
  { value: 'client', label: 'Clients', icon: <Users aria-hidden="true" /> },
  { value: 'invoice', label: 'Invoices', icon: <FileText aria-hidden="true" /> },
  { value: 'expense', label: 'Expenses', icon: <Receipt aria-hidden="true" /> },
  { value: 'time_entry', label: 'Time entries', icon: <Clock aria-hidden="true" /> },
  { value: 'vendor', label: 'Vendors', icon: <Building2 aria-hidden="true" /> },
  { value: 'year', label: 'Years', icon: <CalendarDays aria-hidden="true" /> }
];

export default function HistoryFilter({ value = '' }) {
  const [entityType, setEntityType] = useState(value);

  useEffect(() => setEntityType(value), [value]);

  return (
    <FilterBar action="/history" active={Boolean(value)} Link={Link}>
      <RichSelect value={entityType} onValueChange={setEntityType} options={options} compactValue="" aria-label="Record type" className="sm:w-48" />
      <input type="hidden" name="entity_type" value={entityType} />
    </FilterBar>
  );
}
