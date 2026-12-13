'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Pause, Play } from 'lucide-react';
import { apiRequest } from '../lib/api-client.js';
import { Button } from './ui/button.js';

export default function RecurringRuleActions({ id, active, resource = 'recurring-expenses', noun = 'recurring expense' }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const nextActive = !active;
  const label = nextActive ? `Resume ${noun}` : `Pause ${noun}`;

  async function toggleActive() {
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/${resource}/${id}`, { method: 'PATCH', body: { active: nextActive } });
      router.refresh();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={toggleActive} aria-label={label}>
        {busy ? 'Saving...' : <>{active ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}{active ? 'Pause' : 'Resume'}</>}
      </Button>
      {error && <span className="text-xs text-destructive" role="alert">{error}</span>}
    </span>
  );
}
