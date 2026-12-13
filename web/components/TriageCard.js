import Link from 'next/link';
import { CalendarClock, CircleCheck, FilePen, ListChecks, TriangleAlert } from 'lucide-react';
import { Badge } from './ui/badge.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card.js';
import { emptyValue, formatMoney, formatTableDate } from '../lib/api.js';
import { DismissButton, RestoreDismissed } from './TriageDismiss.js';

const maxRows = 5;

function Section({ icon: Icon, iconClass, title, count, total, href, linkLabel, children }) {
  if (count === 0) return null;
  return (
    <section className="min-w-0 space-y-3" aria-label={title}>
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-sm font-medium">
          <Icon className={`size-4 ${iconClass}`} aria-hidden="true" />{title}
        </h4>
        <Badge variant="secondary">{count}</Badge>
      </div>
      {total != null && <p className="text-xs text-muted-foreground">{formatMoney(total)} total</p>}
      <ul className="space-y-2 text-sm">{children}</ul>
      {count > maxRows && <Link className="inline-link text-xs" href={href}>{linkLabel || `View all ${count}`}</Link>}
    </section>
  );
}

function Row({ href, primary, secondary, amount, dismissKey }) {
  return (
    <li className="flex items-center justify-between gap-2 has-[[data-dismissed]]:hidden">
      <div className="min-w-0">
        <Link className="table-link block truncate" href={href}>{primary}</Link>
        <span className="block truncate text-xs text-muted-foreground">{secondary}</span>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <span className="font-mono text-xs tabular-nums">{amount}</span>
        <DismissButton itemKey={dismissKey} label={primary} />
      </div>
    </li>
  );
}

export default function TriageCard({ triage }) {
  if (!triage) return null;
  const { drafts, overdue, scheduled = [], scheduled_count: scheduledCount = 0, failed_rules: failedRules = [], dismissed_count: dismissedCount = 0 } = triage;
  const visibleSections = [drafts.count, overdue.count, scheduledCount].filter((count) => count > 0).length;
  const hasContent = visibleSections > 0 || failedRules.length > 0 || dismissedCount > 0;
  const attention = drafts.count + overdue.count + failedRules.length;
  const invoiceLabel = (invoice) => `${invoice.client_name || `Client ${invoice.client_id || emptyValue}`}`;

  return (
    <Card className="min-w-0" aria-labelledby="triage-heading">
      <CardHeader className="relative p-4 pb-3">
        <CardDescription className="flex items-center gap-2"><ListChecks className="size-4 text-info" aria-hidden="true" />Triage</CardDescription>
        <CardTitle id="triage-heading" className="text-base font-semibold">
          {attention > 0 ? `${attention} ${attention === 1 ? 'item needs' : 'items need'} attention` : 'Nothing needs attention'}
        </CardTitle>
        {attention === 0 && <CircleCheck className="absolute right-4 top-4 size-5 text-success" aria-hidden="true" />}
      </CardHeader>
      {hasContent && <CardContent className="space-y-5 p-4 pt-0">
        {failedRules.length > 0 && (
          <ul className="space-y-1 rounded-md border border-danger/20 bg-danger-soft p-3 text-sm text-danger" role="alert">
            {failedRules.map((rule) => (
              <li className="flex items-start gap-2 has-[[data-dismissed]]:hidden" key={rule.id}>
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <Link className="font-medium underline" href={`/invoices/recurring/${rule.id}/edit`}>{rule.name}</Link>
                  {': '}{rule.last_error}
                </span>
                <DismissButton itemKey={rule.dismiss_key} label={`${rule.name} error`} />
              </li>
            ))}
          </ul>
        )}
        {visibleSections > 0 && <div className={`grid grid-cols-1 gap-6 ${{ 1: 'md:grid-cols-1', 2: 'md:grid-cols-2', 3: 'md:grid-cols-3' }[visibleSections]}`}>
          <Section icon={FilePen} iconClass="text-warning" title="Drafts to send" count={drafts.count} total={drafts.total} href="/invoices">
            {drafts.items.slice(0, maxRows).map((invoice) => (
              <Row key={invoice.id} href={`/invoices/${invoice.id}`} primary={invoiceLabel(invoice)}
                secondary={`${invoice.display_id_number || invoice.id} · ${formatTableDate(invoice.date)}`}
                amount={formatMoney(invoice.cost ?? invoice.total, invoice.currency)} dismissKey={invoice.dismiss_key} />
            ))}
          </Section>
          <Section icon={TriangleAlert} iconClass="text-danger" title={`Unpaid after ${triage.overdue_after_days} days`} count={overdue.count} total={overdue.total} href="/invoices">
            {overdue.items.slice(0, maxRows).map((invoice) => (
              <Row key={invoice.id} href={`/invoices/${invoice.id}`} primary={invoiceLabel(invoice)}
                secondary={`${invoice.display_id_number || invoice.id} · ${invoice.days_old} days old`}
                amount={formatMoney(invoice.cost ?? invoice.total, invoice.currency)} dismissKey={invoice.dismiss_key} />
            ))}
          </Section>
          <Section icon={CalendarClock} iconClass="text-info" title="Upcoming" count={scheduledCount} href="/invoices?future=true" linkLabel={`View all ${scheduledCount} upcoming`}>
            {scheduled.map((item) => (
              <Row key={`${item.kind}:${item.id}`} href={item.kind === 'invoice' ? `/invoices/${item.id}` : `/invoices/recurring/${item.id}/edit`}
                primary={item.client_name || item.name}
                secondary={`${formatTableDate(item.date)}${item.time ? ` ${item.time}` : ''} · ${item.delivery === 'send' ? 'sends automatically' : 'draft'}`}
                amount={formatMoney(item.amount, item.currency)} dismissKey={item.dismiss_key} />
            ))}
          </Section>
        </div>}
        {dismissedCount > 0 && <RestoreDismissed count={dismissedCount} />}
      </CardContent>}
    </Card>
  );
}
