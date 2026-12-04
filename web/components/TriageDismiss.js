'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Undo2, X } from 'lucide-react';
import { browserApiBaseUrl } from '../lib/api.js';
import { Button } from './ui/button.js';

async function request(method, body) {
  const response = await fetch(`${browserApiBaseUrl}/triage/dismissals`, {
    method,
    credentials: 'include',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || `Request failed (${response.status})`);
  }
}

export function DismissButton({ itemKey, label }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function dismiss() {
    setBusy(true);
    setError('');
    try {
      await request('POST', { item_key: itemKey });
      router.refresh();
    } catch (cause) {
      setError(cause.message);
      setBusy(false);
    }
  }

  return (
    <>
      <Button type="button" variant="ghost" size="icon" className="size-6 shrink-0 text-muted-foreground"
        disabled={busy} onClick={dismiss} aria-label={`Dismiss ${label}`} title="Dismiss">
        <X className="size-3.5" aria-hidden="true" />
      </Button>
      {error && <span className="sr-only" role="alert">{error}</span>}
    </>
  );
}

export function RestoreDismissed({ count }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function restore() {
    setBusy(true);
    setError('');
    try {
      await request('DELETE');
      router.refresh();
    } catch (cause) {
      setError(cause.message);
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" disabled={busy} onClick={restore}>
        <Undo2 className="size-3" aria-hidden="true" />Restore {count} dismissed {count === 1 ? 'item' : 'items'}
      </Button>
      {error && <span className="text-destructive" role="alert">{error}</span>}
    </div>
  );
}
