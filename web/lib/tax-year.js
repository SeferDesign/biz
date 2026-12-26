// The year most likely being filed: last year until mid-April's deadline is past, this year after, or else the newest.
export function defaultTaxYear(years, today) {
  const year = Number(today.slice(0, 4));
  const wanted = today.slice(5) <= '04-30' ? year - 1 : year;
  return years.includes(wanted) ? wanted : years[0];
}
