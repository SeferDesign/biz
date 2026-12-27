'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Mail } from 'lucide-react';
import { toast } from 'sonner';
import { formatDateTime } from '../lib/api.js';
import { apiRequest } from '../lib/api-client.js';
import SendInvoiceDialog from './SendInvoiceDialog.js';
import { Button, Alert, AlertDescription, Spinner, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@seferdesign/ui';

export default function InvoiceEmailPanel({ invoice, initialSends = [], historyError = '' }) {
  const router = useRouter();
  const [sends, setSends] = useState(initialSends);
  const [error, setError] = useState(historyError);
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);

  async function sendEmail() {
    setSending(true);
    setError('');
    try {
      const body = await apiRequest(`/invoices/${invoice.id}/email`, { method: 'POST', failure: 'Could not send invoice email' });
      if (body?.email_send) setSends((current) => [body.email_send, ...current]);
      toast.success('Invoice email sent.');
      router.refresh();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="detail-section invoice-email-panel">
      <div className="section-heading">
        <h2>Email history</h2>
        <Button variant="outline" type="button" disabled={sending} aria-busy={sending} onClick={() => setConfirming(true)}>
          {sending ? <Spinner /> : <Mail className="size-4" aria-hidden="true" />}
          {sending ? 'Sending...' : sends.length ? 'Resend invoice email' : 'Send invoice email'}
        </Button>
      </div>
      <SendInvoiceDialog invoice={invoice} resend={sends.length > 0} open={confirming} onOpenChange={setConfirming} onConfirm={sendEmail} />
      {error && <Alert className="mt-2" variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {sends.length ? (
        <div className="table-wrap">
          <Table className="data-table" aria-label="Invoice email history">
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="date-cell">Sent</TableHead>
                <TableHead scope="col">Recipient</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sends.map((send, index) => (
                <TableRow key={send.id ?? `${send.sent_at}-${index}`}>
                  <TableCell className="date-cell"><time dateTime={send.sent_at}>{formatDateTime(send.sent_at)}</time></TableCell>
                  <TableCell className="break-all">{send.recipient}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : !error ? <p className="section-note">No invoice emails sent.</p> : null}
    </section>
  );
}
