import { emptyValue, recordsPerPage } from '../lib/api.js';
import NewButton from './NewButton.js';
import { Badge } from './ui/badge.js';
import { Alert, AlertDescription, AlertTitle } from './ui/alert.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table.js';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from './ui/empty.js';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card.js';
import { Separator } from './ui/separator.js';
import { getPaginationItems, Pagination, PaginationContent, PaginationEllipsis, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious } from './ui/pagination.js';
const whitespacePattern = /\s+/;

export function ResourcePage({ title, description, data, error, columns, renderRecords, total, hideHeading = false, actionHref, actionLabel, pageHref, page = 1, pageParam = 'page', scrollToTop = true }) {
  const records = Array.isArray(data) ? data : [];
  const pageCount = Math.max(1, Math.ceil((total ?? records.length) / recordsPerPage));
  const currentPage = Math.min(page, pageCount);
  const visibleRecords = total !== undefined ? records : pageHref
    ? records.slice((currentPage - 1) * recordsPerPage, currentPage * recordsPerPage)
    : records;
  const hrefForPage = (nextPage) => {
    const [pathname, query = ''] = pageHref.split('?');
    const params = new URLSearchParams(query);
    params.set(pageParam, String(nextPage));
    return `${pathname}?${params.toString()}`;
  };

  return (
    <>
      {!hideHeading && (
        <div className="page-heading">
          <div>
            <h1>{title}</h1>
            <p className="page-description">{description}</p>
          </div>
          <div className="heading-actions">
            {actionHref && <NewButton href={actionHref} label={actionLabel || 'New record'} />}
          </div>
        </div>
      )}
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Data unavailable</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : records.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No records yet</EmptyTitle>
            <EmptyDescription>This list will fill in as records are added to the ledger.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : renderRecords ? renderRecords(visibleRecords) : (
        <div className="table-wrap">
          <Table className="data-table">
            <TableHeader>
              <TableRow>{columns.map((column) => <TableHead className={column.className?.split(whitespacePattern).filter((name) => ['numeric-cell', 'date-cell'].includes(name)).join(' ') || undefined} key={column.key}>{column.label}</TableHead>)}</TableRow>
            </TableHeader>
            <TableBody>
              {visibleRecords.map((record) => (
                <TableRow key={record.id}>
                  {columns.map((column, index) => (
                    <TableCell className={column.className || (index === 0 ? 'primary-cell' : '')} key={column.key}>
                      {column.render ? column.render(record) : (record[column.key] ?? emptyValue)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {pageHref && pageCount > 1 && !error && (
        <Pagination aria-label="Record pagination">
          <PaginationContent>
            <PaginationItem>
              <PaginationPrevious
                href={hrefForPage(Math.max(1, currentPage - 1))}
                scroll={scrollToTop}
                aria-disabled={currentPage === 1}
                tabIndex={currentPage === 1 ? -1 : undefined}
              />
            </PaginationItem>
            {getPaginationItems(currentPage, pageCount).map((pageItem, index) => (
              <PaginationItem key={`${pageItem}-${index}`}>
                {pageItem === 'ellipsis' ? (
                  <PaginationEllipsis />
                ) : (
                  <PaginationLink href={hrefForPage(pageItem)} scroll={scrollToTop} isActive={pageItem === currentPage}>
                    {pageItem}
                  </PaginationLink>
                )}
              </PaginationItem>
            ))}
            <PaginationItem>
              <PaginationNext
                href={hrefForPage(Math.min(pageCount, currentPage + 1))}
                scroll={scrollToTop}
                aria-disabled={currentPage === pageCount}
                tabIndex={currentPage === pageCount ? -1 : undefined}
              />
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      )}
    </>
  );
}

export function StatusBadge({ status }) {
  const value = String(status || 'draft').toLowerCase();
  const variant = {
    paid: 'success',
    actual: 'secondary',
    planned: 'warning',
    succeeded: 'success',
    sent: 'info',
    scheduled: 'info',
    due: 'warning',
    processing: 'info',
    submitted: 'info',
    overdue: 'danger',
    failed: 'danger'
  }[value] || 'secondary';
  return <Badge variant={variant}>{value}</Badge>;
}

// items is one flat grid. sections ({ title, items }) groups it under headings, like the sections of the edit form;
// a section with no items is left out.
export function DetailGrid({ items, sections, children, hideHeading = false }) {
  const grid = (list) => (
    <dl className="grid gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
      {list.map(([label, value]) => (
        <div className="min-w-0 space-y-1" key={label}>
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="break-words text-sm font-medium">{value == null || value === '' ? emptyValue : value}</dd>
        </div>
      ))}
    </dl>
  );
  return (
    <Card>
      {!hideHeading && (
        <>
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <Separator />
        </>
      )}
      <CardContent className="pt-6">
        {sections ? (
          <div className="grid gap-8">
            {sections.filter((section) => section.items.length > 0).map((section) => (
              <section aria-label={section.title} key={section.title}>
                <h3 className="mb-4 border-b border-border pb-2 text-base font-semibold leading-none">{section.title}</h3>
                {grid(section.items)}
              </section>
            ))}
          </div>
        ) : grid(items)}
      </CardContent>
      {children}
    </Card>
  );
}
