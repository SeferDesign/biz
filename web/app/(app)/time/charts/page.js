import Link from 'next/link';
import { Clock } from 'lucide-react';
import ColumnChart from '../../../../components/charts/ColumnChart.js';
import DonutChart from '../../../../components/charts/DonutChart.js';
import { chartColors, chartPalette } from '../../../../components/charts/theme.js';
import Notice from '../../../../components/Notice.js';
import TimeCalendar from '../../../../components/TimeCalendar.js';
import TimeChartFilters from '../../../../components/TimeChartFilters.js';
import { Button } from '../../../../components/ui/button.js';
import { ButtonGroup } from '../../../../components/ui/button-group.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../../components/ui/card.js';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../../../../components/ui/empty.js';
import { businessTimeZone, formatHours } from '../../../../lib/api.js';
import { getApiData } from '../../../../lib/api-server.js';
import {
  calendarYears, clientSeries, dailyTotals, defaultGrouping, formatLongDay, otherKey, rangeLabel, resolveRange, summarize, timelineRows,
  todayIn, weekdayRows
} from '../../../../lib/time-chart-data.js';

export const metadata = { title: 'Time charts' };

const views = [
  { value: 'calendar', label: 'Calendar' },
  { value: 'timeline', label: 'Timeline' },
  { value: 'clients', label: 'Clients' },
  { value: 'weekdays', label: 'Weekdays' }
];
const groupings = [{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }];

function first(value) {
  return Array.isArray(value) ? value[0] : value;
}

function Stat({ label, value, detail }) {
  return (
    <Card className="min-w-0">
      <CardHeader className="p-4 pb-1">
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl font-semibold tabular-nums">{value}</CardTitle>
      </CardHeader>
      <CardContent className="px-4 pb-4 text-xs text-muted-foreground">{detail}</CardContent>
    </Card>
  );
}

export default async function TimeChartsPage({ searchParams }) {
  const params = await searchParams;
  const today = todayIn(businessTimeZone);
  const range = resolveRange({ range: first(params?.range), from: first(params?.from), to: first(params?.to) }, today);
  const billing = ['billable', 'unbillable'].includes(first(params?.billing)) ? first(params.billing) : '';
  const view = views.some((item) => item.value === first(params?.view)) ? first(params.view) : 'calendar';
  const chosenClients = [...new Set(String(first(params?.clients) || '').split(',').map(Number).filter((id) => Number.isInteger(id) && id > 0))];

  const query = [range.from && `from=${range.from}`, `to=${range.to}`, billing && `billable=${billing === 'billable'}`].filter(Boolean).join('&');
  const [entriesResult, clientsResult] = await Promise.all([getApiData(`/time-entries?${query}`), getApiData('/clients')]);
  const error = entriesResult.error || clientsResult.error;
  const allEntries = Array.isArray(entriesResult.data) ? entriesResult.data : [];
  const clients = (Array.isArray(clientsResult.data) ? clientsResult.data : [])
    .map((client) => ({ id: client.id, name: client.name }))
    .sort((left, right) => left.name.localeCompare(right.name));
  const entries = chosenClients.length ? allEntries.filter((entry) => chosenClients.includes(entry.client_id)) : allEntries;

  // "All time" starts at the first entry rather than at the beginning of time.
  const from = range.from || entries.reduce((earliest, entry) => (!earliest || entry.date < earliest ? entry.date : earliest), null);
  const to = range.to;
  const summary = summarize(entries, from, to);
  const series = clientSeries(entries);
  const seriesColor = (item, index) => (item.key === otherKey ? chartColors.goal : chartPalette[index % chartPalette.length]);
  const bars = series.map((item, index) => ({ key: item.key, label: item.name, color: seriesColor(item, index) }));
  const requestedGrouping = first(params?.group);
  const grouping = groupings.some((item) => item.value === requestedGrouping) ? requestedGrouping : defaultGrouping(from, to);

  const link = (changes) => {
    const next = new URLSearchParams();
    if (params?.from || params?.to) {
      if (params.from) next.set('from', first(params.from));
      if (params.to) next.set('to', first(params.to));
    } else if (params?.range) {
      next.set('range', first(params.range));
    }
    if (chosenClients.length) next.set('clients', chosenClients.join(','));
    if (billing) next.set('billing', billing);
    for (const [key, value] of Object.entries({ view, ...(params?.group ? { group: grouping } : {}), ...changes })) {
      if (value) next.set(key, value); else next.delete(key);
    }
    return `/time/charts?${next}`;
  };
  const choice = (key, current, item) => (
    <Button asChild size="sm" variant={current === item.value ? 'default' : 'outline'} key={item.value}>
      <Link href={link({ [key]: item.value })} aria-current={current === item.value ? 'page' : undefined} scroll={false}>{item.label}</Link>
    </Button>
  );

  const clientLabel = chosenClients.length === 0 ? 'all clients'
    : chosenClients.length === 1 ? (clients.find((client) => client.id === chosenClients[0])?.name || 'one client')
      : `${chosenClients.length} clients`;
  const ranked = series.length ? [...series] : [];
  const rankedTotal = summary.total || 1;
  const clientDetails = new Map();
  for (const entry of entries) {
    const row = clientDetails.get(entry.client_id) || { billable: 0, days: new Set() };
    if (entry.billable) row.billable += Number(entry.minutes || 0);
    row.days.add(entry.date);
    clientDetails.set(entry.client_id, row);
  }
  // The ranked list names every client, not just the ones that get their own chart color.
  const everyClient = [...entries.reduce((map, entry) => {
    const row = map.get(entry.client_id) || { id: entry.client_id, name: entry.client_name || `Client ${entry.client_id}`, minutes: 0 };
    row.minutes += Number(entry.minutes || 0);
    return map.set(entry.client_id, row);
  }, new Map()).values()].sort((left, right) => right.minutes - left.minutes || left.name.localeCompare(right.name));
  const colorByClient = new Map(ranked.map((item, index) => [item.id, seriesColor(item, index)]));

  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Time charts</h1>
          <p className="page-description">{rangeLabel(from, to)} · {clientLabel}{billing ? ` · ${billing}` : ''}</p>
        </div>
        <div className="heading-actions">
          <Button asChild variant="outline"><Link href="/time"><Clock aria-hidden="true" />Time entries</Link></Button>
        </div>
      </div>

      <TimeChartFilters
        clients={clients}
        range={range.preset === 'custom' ? '' : range.preset}
        from={range.preset === 'custom' ? range.from || '' : ''}
        to={range.preset === 'custom' ? range.to || '' : ''}
        selectedClients={chosenClients}
        billing={billing}
        view={view}
        group={first(params?.group) ? grouping : ''}
      />

      {error && <Notice title="Some data is unavailable">{error}</Notice>}

      <section aria-label="Totals" className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <Stat label="Total hours" value={formatHours(summary.total)} detail={`${formatHours(summary.billable)} billable · ${formatHours(summary.unbillable)} unbillable`} />
        <Stat label="Days with time" value={summary.activeDays} detail={`of ${summary.spanDays} days · ${summary.entries} ${summary.entries === 1 ? 'entry' : 'entries'}`} />
        <Stat label="Average per active day" value={`${formatHours(summary.averagePerActiveDay)} h`} detail={`${formatHours(summary.total / Math.max(summary.spanDays, 1))} h per calendar day`} />
        <Stat label="Busiest day" value={summary.busiest ? `${formatHours(summary.busiest.minutes)} h` : '—'} detail={summary.busiest ? formatLongDay(summary.busiest.date) : 'No time in this period'} />
      </section>

      <nav className="filter-row" aria-label="Chart type">
        <ButtonGroup aria-label="Chart type" className="flex-wrap">{views.map((item) => choice('view', view, item))}</ButtonGroup>
        {view === 'timeline' && (
          <div className="flex items-center gap-2">
            <span aria-hidden="true" className="text-sm text-muted-foreground">Group by</span>
            <ButtonGroup aria-label="Group by">{groupings.map((item) => choice('group', grouping, item))}</ButtonGroup>
          </div>
        )}
      </nav>

      {summary.entries === 0 && !error ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No time in this period</EmptyTitle>
            <EmptyDescription>Try a longer period or clear the client and billing filters.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>{views.find((item) => item.value === view).label}</CardTitle>
            <CardDescription>
              {{
                calendar: 'Hours logged each day. Darker days had more time.',
                timeline: `Hours per ${grouping}, split by client.`,
                clients: 'Where the time went.',
                weekdays: 'Hours logged on each day of the week across the period.'
              }[view]}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {view === 'calendar' && <TimeCalendar years={calendarYears(dailyTotals(entries), from, to)} />}
            {view === 'timeline' && (
              <ColumnChart
                label="Hours over time by client"
                data={timelineRows(entries, series, from, to, grouping)}
                bars={bars}
                stacked
                format="hours"
                height={360}
              />
            )}
            {view === 'clients' && (
              <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                <DonutChart
                  label="Hours by client"
                  data={series.map((item) => ({ name: item.name, value: Number((item.minutes / 60).toFixed(2)) }))}
                  colors={series.map(seriesColor)}
                  format="hours"
                  height={340}
                />
                <ol className="grid gap-3">
                  {everyClient.map((client) => {
                    const detail = clientDetails.get(client.id);
                    const share = Math.round((client.minutes / rankedTotal) * 100);
                    return (
                      <li key={client.id} className="grid gap-1">
                        <div className="flex items-baseline justify-between gap-3 text-sm">
                          <Link className="table-link truncate" href={link({ clients: String(client.id), view: 'calendar' })}>{client.name}</Link>
                          <span className="shrink-0 tabular-nums">{formatHours(client.minutes)} h <span className="text-muted-foreground">· {share}%</span></span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-muted" role="presentation">
                          <div className="h-full rounded-full" style={{ width: `${Math.max(share, 1)}%`, backgroundColor: colorByClient.get(client.id) || chartColors.goal }} />
                        </div>
                        <span className="text-xs text-muted-foreground">{formatHours(detail?.billable)} h billable · {detail?.days.size} {detail?.days.size === 1 ? 'day' : 'days'}</span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}
            {view === 'weekdays' && (
              <ColumnChart
                label="Hours by weekday"
                data={weekdayRows(entries)}
                bars={[{ key: 'hours', label: 'Hours', color: chartPalette[1] }]}
                format="hours"
                height={340}
              />
            )}
          </CardContent>
        </Card>
      )}
    </>
  );
}
