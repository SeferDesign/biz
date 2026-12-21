'use client';

import { useOptimistic, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Pause, Play } from 'lucide-react';
import { apiRequest } from '../lib/api-client.js';
import { Button } from '@seferdesign/ui';

// Pause and resume flip the button at once; the page is refreshed behind it, and the button flips back if the API refuses.
export default function RecurringRuleActions({ id, active, resource = 'recurring-expenses', noun = 'recurring expense' }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [shownActive, setShownActive] = useOptimistic(active);
  const [error, setError] = useState('');

  function toggleActive() {
    setError('');
    startTransition(async () => {
      setShownActive(!shownActive);
      try {
        await apiRequest(`/${resource}/${id}`, { method: 'PATCH', body: { active: !shownActive } });
        router.refresh();
      } catch (cause) {
        setError(cause.message);
      }
    });
  }

  return (
    <span className="inline-flex items-center gap-2">
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={toggleActive} aria-label={shownActive ? `Pause ${noun}` : `Resume ${noun}`}>
        {shownActive ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}{shownActive ? 'Pause' : 'Resume'}
      </Button>
      {error && <span className="text-xs text-destructive" role="alert">{error}</span>}
    </span>
  );
}
