export const iconColors = {
  overview: 'text-muted-foreground',
  clients: 'text-chart-2',
  invoices: 'text-chart-3',
  time: 'text-info',
  vendors: 'text-chart-5',
  expenses: 'text-chart-1',
  years: 'text-chart-4',
  taxes: 'text-success',
  best: 'text-warning',
  payments: 'text-success',
  backups: 'text-info'
};

export const paymentIconColors = {
  card: iconColors.invoices,
  us_bank_account: iconColors.clients,
  zelle: iconColors.vendors,
  check: iconColors.years
};
