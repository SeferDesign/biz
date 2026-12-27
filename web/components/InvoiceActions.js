'use client';

import { useOptimistic, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { CircleCheck, Copy, Mail } from 'lucide-react';
import { invoiceStatus, todayInBusinessZone } from '../lib/api.js';
import { apiRequest } from '../lib/api-client.js';
import { StatusBadge } from './ResourcePage.js';
import SendInvoiceDialog from './SendInvoiceDialog.js';
import { Button, Spinner } from '@seferdesign/ui';
import { ButtonGroup } from './ui/button-group.js';
import { toast } from 'sonner';

export default function InvoiceActions({ invoice, lines, linesAvailable = true, compact = false }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [action, setAction] = useState('');
  const [error, setError] = useState('');
  const [duplicated, setDuplicated] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // Marking an invoice paid shows at once; sending waits for the email, which is a real side effect.
  const [status, setStatus] = useOptimistic(invoiceStatus(invoice));
  const busy = pending ? action : '';
  const invoiceLabel = invoice.display_id || invoice.display_id_number || invoice.id;
  const endpoint = `/invoices/${invoice.id}`;

  function run(name, task) {
    setAction(name);
    setError('');
    startTransition(async () => {
      try {
        await task();
      } catch (cause) {
        setError(cause.message);
      }
    });
  }

  const markPaid = () => run('paid', async () => {
    setStatus('paid');
    await apiRequest(endpoint, { method: 'PATCH', body: { status: 'paid', paiddate: todayInBusinessZone() } });
    toast.success(`Invoice ${invoiceLabel} marked as paid`);
    router.refresh();
  });

  const send = () => run('sent', async () => {
    // The email call also marks the draft sent, so a failed send leaves it a draft.
    await apiRequest(`${endpoint}/email`, { method: 'POST' });
    toast.success(`Invoice ${invoiceLabel} sent`);
    router.refresh();
  });

  const duplicate = () => run('duplicate', async () => {
    const sourceLines = lines ?? await apiRequest(`${endpoint}/lines`);
    // One request: the copy is saved together with its lines, so there is never a half-copied invoice.
    const copy = await apiRequest('/invoices', {
      method: 'POST',
      body: {
        client_id: invoice.client_id,
        date: todayInBusinessZone(),
        cost: invoice.cost ?? invoice.total,
        currency: invoice.currency,
        paymenttype: invoice.paymenttype,
        description: invoice.description,
        status: 'draft',
        line_items: sourceLines.map((line) => ({
          description: line.description,
          hours: line.hours,
          rate: line.rate,
          total: line.total ?? line.amount,
          hourly: line.hourly,
          discount: line.discount
        }))
      }
    });
    setDuplicated(true);
    toast.success(`Invoice ${invoiceLabel} duplicated`);
    router.push(`/invoices/${copy.id}/edit`);
  });

  const confirmSend = <SendInvoiceDialog invoice={invoice} open={confirming} onOpenChange={setConfirming} onConfirm={send} />;

  if (compact) return <div className="invoice-row-actions">
    {status === 'draft' && <Button size="icon" title="Send invoice" aria-label={`Send invoice ${invoiceLabel}`} aria-busy={busy === 'sent'} variant="ghost" disabled={pending || duplicated} onClick={() => setConfirming(true)}>{busy === 'sent' ? <Spinner /> : <Mail size={17} aria-hidden="true" />}</Button>}
    {status !== 'paid' && <Button size="icon" title="Mark as paid" aria-label={`Mark invoice ${invoiceLabel} as paid`} aria-busy={busy === 'paid'} variant="ghost" disabled={pending || duplicated} onClick={markPaid}>{busy === 'paid' ? <Spinner /> : <CircleCheck size={17} aria-hidden="true" />}</Button>}
    <Button size="icon" title="Duplicate invoice" aria-label={`Duplicate invoice ${invoiceLabel}`} aria-busy={busy === 'duplicate'} variant="ghost" disabled={pending || duplicated} onClick={duplicate}>{busy === 'duplicate' ? <Spinner /> : <Copy size={17} aria-hidden="true" />}</Button>
    {error && <span className="action-error" role="alert">{error}</span>}
    {confirmSend}
  </div>;

  return <>
    <StatusBadge status={status} />
    <ButtonGroup aria-label="Invoice actions">
      {status === 'draft' && <Button aria-busy={busy === 'sent'} type="button" disabled={pending || duplicated} onClick={() => setConfirming(true)}>{busy === 'sent' ? <Spinner /> : <Mail className="size-4" aria-hidden="true" />}{busy === 'sent' ? 'Sending...' : 'Send'}</Button>}
      {status !== 'paid' && <Button aria-busy={busy === 'paid'} variant="outline" type="button" disabled={pending || duplicated} onClick={markPaid}>{busy === 'paid' ? <Spinner /> : <CircleCheck className="size-4" aria-hidden="true" />}{busy === 'paid' ? 'Updating...' : 'Mark as paid'}</Button>}
      <Button aria-busy={busy === 'duplicate'} variant="outline" type="button" disabled={pending || duplicated || !linesAvailable} onClick={duplicate}>{busy === 'duplicate' ? <Spinner /> : <Copy className="size-4" aria-hidden="true" />}{busy === 'duplicate' ? 'Duplicating...' : 'Duplicate'}</Button>
    </ButtonGroup>
    {error && <span className="action-error" role="alert">{error}</span>}
    {confirmSend}
  </>;
}
