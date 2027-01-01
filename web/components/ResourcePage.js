import Link from 'next/link';
import { emptyValue, recordsPerPage } from '../lib/api.js';
import NewButton from './NewButton.js';
import {
  MetaText,
  Alert,
  AlertDescription,
  AlertTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Empty,
  EmptyHeader,
  EmptyTitle,
  PageHeading,
  ListSection,
  Properties,
  Property,
  Pagination
} from '@seferdesign/ui';
const whitespacePattern = /\s+/;

export function ResourcePage({ title, description, data, error, columns, renderRecords, total, hideHeading = false, filters, actionHref, actionLabel, pageHref, page = 1, pageParam = 'page', scrollToTop = true }) {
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
        <PageHeading title={title} description={description}>
          {actionHref && <NewButton href={actionHref} label={actionLabel || 'New record'} />}
        </PageHeading>
      )}
      {filters}
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Data unavailable</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : records.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No records yet</EmptyTitle>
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
        <Pagination
          Link={Link}
          label="Record pagination"
          currentPage={currentPage}
          pageCount={pageCount}
          linkProps={(page) => ({ href: hrefForPage(page), scroll: scrollToTop })}
        />
      )}
    </>
  );
}

// A status is quiet text; red is for what is late or failed.
export function StatusBadge({ status }) {
  const value = String(status || 'draft').toLowerCase();
  return <MetaText danger={value === 'overdue' || value === 'failed'}>{value}</MetaText>;
}

// A record's facts as label and value pairs, no card. sections ({ title, items }) groups them under headings, like the sections of the
// edit form; a section with no items is left out. `aside` stacks them one to a line, for a side column.
export function DetailGrid({ items, sections, children, aside = false }) {
  const list = (entries) => (
    <Properties className={aside ? undefined : 'sm:grid-cols-[repeat(2,auto_minmax(0,1fr))] xl:grid-cols-[repeat(3,auto_minmax(0,1fr))]'}>
      {entries.map(([label, value]) => <Property key={label} label={label}>{value == null || value === '' ? emptyValue : value}</Property>)}
    </Properties>
  );
  return (
    <div className="grid min-w-0 content-start gap-6">
      {sections ? sections.filter((section) => section.items.length > 0).map((section) => (
        <ListSection title={section.title} aria-label={section.title} key={section.title} className="[&>div]:px-0 [&>div]:pb-2">{list(section.items)}</ListSection>
      )) : list(items)}
      {children}
    </div>
  );
}

// A page about one record: the work at the left, what the record is at the right (above the work where there is no room beside it).
export function DetailColumns({ side, children }) {
  return (
    <div className="grid min-w-0 gap-8 lg:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="order-first min-w-0 lg:order-last">{side}</div>
      <div className="min-w-0 [&>:first-child]:mt-0">{children}</div>
    </div>
  );
}
