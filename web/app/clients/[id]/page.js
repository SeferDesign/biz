import Link from 'next/link';
import { notFound } from 'next/navigation';
import { formatMailingAddress } from '@seferbiz/company';
import { DetailGrid, ResourcePage, StatusBadge } from '../../../components/ResourcePage.js';
import NewButton from '../../../components/NewButton.js';
import ResourceActions from '../../../components/ResourceActions.js';
import ClientPortalLinkPanel from '../../../components/ClientPortalLinkPanel.js';
import Notice from '../../../components/Notice.js';
import { emptyValue, browserApiBaseUrl, formatHours, formatMoney, formatTableDate, newestInvoicesFirst, paidInvoicesByYear, parsePage, invoiceDisplayStatus } from '../../../lib/api.js';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '../../../components/ui/table.js';
import { getApiData } from '../../../lib/api-server.js';
import { settingOn } from '../../../lib/time-settings.js';
import BreadcrumbLabel from '../../../components/BreadcrumbLabel.js';

export const metadata = { title: 'Client Details' };

export default async function ClientDetailPage({ params, searchParams }) {
  const { id } = await params;
  const query = await searchParams;
  const accessToken = typeof query?.access_token === 'string' ? query.access_token : '';
  const accessTokenQuery = accessToken ? `?access_token=${encodeURIComponent(accessToken)}` : '';
  const [clientResult, invoiceResult, clientsResult, timeResult] = await Promise.all([
    getApiData(`/clients/${encodeURIComponent(id)}${accessTokenQuery}`),
    getApiData(accessToken ? `/clients/${encodeURIComponent(id)}/invoices${accessTokenQuery}` : '/invoices'),
    accessToken ? Promise.resolve({ data: [] }) : getApiData('/clients'),
    // Logged time is internal: it is never part of the shareable client link.
    accessToken ? Promise.resolve({ data: [] }) : getApiData(`/time-entries/summary?client_id=${encodeURIComponent(id)}`)
  ]);
  if (clientResult.status === 404) notFound();
  if (clientResult.error) {
    return <Notice title="Client unavailable">{clientResult.error}</Notice>;
  }

  const client = clientResult.data;
  const clients = Array.isArray(clientsResult.data) ? clientsResult.data : [];
  const parent = client.parent_id ? clients.find((item) => Number(item.id) === Number(client.parent_id)) : null;
  const childClients = accessToken ? [] : clients.filter((item) => Number(item.parent_id) === Number(client.id));
  const groupedClientIds = new Set([Number(client.id), ...childClients.map((item) => Number(item.id))]);
  const invoices = (invoiceResult.data || [])
    .filter((invoice) => accessToken || groupedClientIds.has(Number(invoice.client_id)))
    .sort(newestInvoicesFirst);
  const outstandingByCurrency = new Map();
  for (const invoice of invoices) {
    if (invoice.status === 'draft' || invoice.paid || invoice.status === 'paid') continue;
    const currency = invoice.currency || 'USD';
    outstandingByCurrency.set(currency, (outstandingByCurrency.get(currency) || 0) + Number(invoice.cost ?? invoice.total ?? 0));
  }
  const outstandingBalance = [...outstandingByCurrency]
    .map(([currency, amount]) => formatMoney(amount, currency))
    .join(' · ') || formatMoney(0);
  const paidByYear = paidInvoicesByYear(invoices);
  const formatAmounts = (amounts) => amounts.map(([currency, amount]) => formatMoney(amount, currency)).join(' · ');
  const time = Array.isArray(timeResult.data) ? timeResult.data[0] : null;
  const openBillable = time?.open_billable_minutes ?? 0;
  const openUnbillable = time?.open_unbillable_minutes ?? 0;
  const rate = Number(client.currentrate) || 0;
  // Convert to hours once, after adding up the minutes, so the value matches what the invoice will say.
  const openBillableHours = Number(formatHours(openBillable));
  const timeLink = (filters) => `/time?client_id=${client.id}&${filters}`;
  const timeItems = accessToken || timeResult.error ? [] : [
    ['Open billable time', <div key="open-billable">
      <Link className="table-link" href={timeLink('status=open&billing=billable')}>{formatHours(openBillable)} h</Link>
      {rate > 0 && openBillable > 0 && <div className="italic">{formatMoney(openBillableHours * rate)} at {formatMoney(rate)}/h</div>}
    </div>],
    ['Open unbillable time', <Link className="table-link" href={timeLink('status=open&billing=unbillable')} key="open-unbillable">{formatHours(openUnbillable)} h</Link>],
    ['Archived time', <Link className="table-link" href={timeLink('status=archived')} key="archived">
      {formatHours(time?.archived_billable_minutes ?? 0)} h billable · {formatHours(time?.archived_unbillable_minutes ?? 0)} h unbillable
    </Link>],
    ['Time is billable', settingOn(client.time_billable) ? 'Yes' : 'No'],
    ['Archive time on invoices', settingOn(client.archive_time_on_invoice) ? 'Yes' : 'No']
  ];
  const address = formatMailingAddress(client);
  // The client portal shows the billing addresses; people (its contacts) are internal.
  const accountingEmails = [client.email_accounting, client.email_accounting_2, client.email_accounting_3, client.email]
    .filter((value, index, all) => value && all.indexOf(value) === index);
  const accountingEmailsDisplay = accountingEmails.length ? accountingEmails.map((email, index) => (
    <div key={email}>{email}{index === 0 && accountingEmails.length > 1 && <span className="font-normal text-muted-foreground"> · billing</span>}</div>
  )) : null;
  const internal = (items) => (accessToken ? [] : items);
  // People are internal: the client portal never gets them. Each person's email, and whether invoice emails go to them
  // (the first included person is the recipient, the others are copied).
  const peopleList = Array.isArray(client.people) ? client.people : [];
  const firstIncluded = peopleList.findIndex((person) => person.include_on_invoices && person.email);
  const people = peopleList.map((person, index) => [
    person.name,
    <div key={index}>
      {person.email ? <a href={`mailto:${person.email}`}>{person.email}</a> : <span className="text-muted-foreground">No email</span>}
      {person.include_on_invoices && person.email && <span className="font-normal text-muted-foreground"> · {index === firstIncluded ? 'invoice recipient' : 'copied on invoices'}</span>}
    </div>
  ]);
  // The same groups as the edit form.
  const sections = [
    { title: 'Main info', items: [
      ...(parent ? [['Parent', <Link className="table-link" href={`/clients/${parent.id}`}>{parent.name}</Link>]] : []),
      ...(childClients.length ? [['Child Organizations', childClients.map((child, index) => (
        <span key={child.id}>{index > 0 ? ', ' : null}<Link className="table-link" href={`/clients/${child.id}`}>{child.name}</Link></span>
      ))]] : []),
      ...(accessToken ? [['Accounting emails', accountingEmailsDisplay]] : []),
      ['Website', client.site_url ? <a href={client.site_url} rel="noreferrer" target="_blank">{client.site_url}</a> : emptyValue],
      ...internal([['Federal EIN', client.federalein]]),
      ['Address', address ? <address className="whitespace-pre-line not-italic">{address}</address> : null],
      ...internal(client.international ? [['International client', 'Yes']] : []),
      ...internal(client.intinfo ? [['International billing information', client.intinfo]] : [])
    ] },
    ...(people.length ? [{ title: 'People', items: people }] : []),
    { title: accessToken ? 'Balance' : 'Payment terms', items: [
      ...internal([
        ['Hourly rate', client.currentrate ? formatMoney(client.currentrate) : emptyValue],
        ['Payment terms', client.payment_terms || 'Net 15'],
        ['Preferred payment method', client.preferred_paymenttype]
      ]),
      ['Outstanding balance', outstandingBalance]
    ] },
    { title: 'Time options', items: timeItems }
  ];

  return (
    <>
      <BreadcrumbLabel label={client.name} />
      <div className="page-heading">
        <div><h1>{client.name || 'Unnamed client'}</h1></div>
        {!accessToken && (
          <div className="heading-actions">
            <NewButton href={`/time/new?client_id=${encodeURIComponent(client.id)}`} label="Log Time" className="bg-cyan-700 text-white hover:bg-cyan-800 dark:bg-cyan-600 dark:hover:bg-cyan-700" />
            <NewButton href={`/invoices/new?client_id=${encodeURIComponent(client.id)}`} label="New Invoice" />
            <ResourceActions editHref={`/clients/${client.id}/edit`} deleteEndpoint={`${browserApiBaseUrl}/clients/${client.id}`} returnTo="/clients" label="client" />
          </div>
        )}
      </div>
      <DetailGrid hideHeading={Boolean(accessToken)} sections={sections} />
      {!accessToken && <ClientPortalLinkPanel clientId={client.id} initialAccessToken={client.access_token} />}
      {!accessToken && !invoiceResult.error && paidByYear.rows.length > 0 && (
        <section className="detail-section">
          <div className="section-heading"><h2>By year</h2></div>
          <div className="table-wrap">
            <Table className="data-table">
              <TableHeader>
                <TableRow>
                  <TableHead>Year paid</TableHead>
                  <TableHead className="numeric-cell">Invoices</TableHead>
                  <TableHead className="numeric-cell">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paidByYear.rows.map((row) => (
                  <TableRow key={row.year}>
                    <TableCell className="primary-cell">{row.year}</TableCell>
                    <TableCell className="numeric-cell">{row.count}</TableCell>
                    <TableCell className="numeric-cell">{formatAmounts(row.amounts)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="primary-cell">Total</TableCell>
                  <TableCell className="numeric-cell">{paidByYear.total.count}</TableCell>
                  <TableCell className="numeric-cell">{formatAmounts(paidByYear.total.amounts)}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        </section>
      )}
      <section className="detail-section">
        <div className="section-heading"><h2>Invoices</h2></div>
        {invoiceResult.error ? <Notice>{invoiceResult.error}</Notice> : (
          <ResourcePage
            hideHeading
            data={invoices}
            scrollToTop={false}
            pageHref={`/clients/${client.id}${accessTokenQuery}`}
            page={parsePage(query?.page)}
            columns={[
              { key: 'id', label: 'Invoice', render: (invoice) => <Link className="table-link" href={`/invoices/${invoice.id}${accessTokenQuery}`}>{invoice.display_id || invoice.display_id_number || invoice.id}</Link> },
              { key: 'date', label: 'Date', className: 'date-cell', render: (invoice) => formatTableDate(invoice.date) },
              { key: 'description', label: 'Description' },
              { key: 'status', label: 'Status', render: (invoice) => <StatusBadge status={invoiceDisplayStatus(invoice)} /> },
              { key: 'cost', label: 'Amount', className: 'numeric-cell', render: (invoice) => formatMoney(invoice.cost ?? invoice.total, invoice.currency) }
            ]}
          />
        )}
      </section>
    </>
  );
}
