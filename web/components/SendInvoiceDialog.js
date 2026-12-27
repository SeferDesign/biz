'use client';

import { useEffect, useState } from 'react';
import { Mail } from 'lucide-react';
import { formatMoney } from '../lib/api.js';
import { apiRequest } from '../lib/api-client.js';
import { invoiceRecipients } from '../lib/people.js';
import { Alert, AlertDescription, Button, Spinner } from '@seferdesign/ui';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from './ui/alert-dialog.js';

// Asks before emailing a client, naming who gets the invoice and for how much.
export default function SendInvoiceDialog({ invoice, resend = false, open, onOpenChange, onConfirm }) {
  const [recipients, setRecipients] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    let current = true;
    setRecipients(null);
    setError('');
    apiRequest(`/clients/${invoice.client_id}`)
      .then((client) => { if (current) setRecipients(invoiceRecipients(client?.people)); })
      .catch((cause) => { if (current) setError(cause.message); });
    return () => { current = false; };
  }, [open, invoice.client_id]);

  const label = resend ? 'Resend' : 'Send';

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{label} invoice?</AlertDialogTitle>
          <AlertDialogDescription className="break-words">
            {formatMoney(invoice.cost ?? invoice.total, invoice.currency || 'USD')}
            {recipients && ` to ${recipients.join(', ') || 'no one: no billing email'}`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        <AlertDialogFooter>
          <AlertDialogCancel asChild><Button variant="outline">Cancel</Button></AlertDialogCancel>
          <Button type="button" disabled={!recipients?.length} onClick={() => { onOpenChange(false); onConfirm(); }}>
            {!recipients && !error ? <Spinner /> : <Mail className="size-4" aria-hidden="true" />}{label}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
