'use client';

import { useOptimistic, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Undo2, X } from 'lucide-react';
import { apiRequest } from '../lib/api-client.js';
import { Button } from '@seferdesign/ui';

// Dismissing hides the row at once (its <li> has `has-[[data-dismissed]]:hidden`) and puts it back with a message if the
// API refuses.
export function DismissButton({ itemKey, label }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [dismissed, setDismissed] = useOptimistic(false);

  function dismiss() {
    startTransition(async () => {
      setDismissed(true);
      try {
        await apiRequest('/triage/dismissals', { method: 'POST', body: { item_key: itemKey } });
        router.refresh();
      } catch (cause) {
        toast.error(`Could not dismiss ${label}: ${cause.message}`);
      }
    });
  }

  return (
    <Button type="button" variant="ghost" size="icon" className="size-6 shrink-0 text-muted-foreground"
      data-dismissed={dismissed || undefined} onClick={dismiss} aria-label={`Dismiss ${label}`} title="Dismiss">
      <X className="size-3.5" aria-hidden="true" />
    </Button>
  );
}

export function RestoreDismissed({ count }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState('');

  function restore() {
    setError('');
    startTransition(async () => {
      try {
        await apiRequest('/triage/dismissals', { method: 'DELETE' });
        router.refresh();
      } catch (cause) {
        setError(cause.message);
      }
    });
  }

  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" disabled={pending} onClick={restore}>
        <Undo2 className="size-3" aria-hidden="true" />Restore {count} dismissed {count === 1 ? 'item' : 'items'}
      </Button>
      {error && <span className="text-destructive" role="alert">{error}</span>}
    </div>
  );
}
