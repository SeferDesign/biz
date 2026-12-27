const nonAlphanumericPattern = /[^0-9A-Za-z]/g;

export const companyInfo = {
  legalEntity: 'Sefer Design Company LLC',
  name: 'Sefer Design Co.',
  acronym: 'SDC',
  website: 'https://seferdesign.com',
  emailContact: 'info@seferdesign.com',
  address: {
    address1: '205 S Hawthorne Ave.',
    address2: null,
    city: 'Elmhurst',
    state: 'IL',
    zipcode: '60126'
  },
  personMain: {
    first_name: 'Robert',
    last_name: 'Sefer',
    email: 'rob@seferdesign.com'
  },
  logoPath: '/images/sdc.svg',
  logo: {
    pathPublic: '/images/sdc.svg'
  }
};

// Stored values ("Transporation" included): the Schedule C lines depend on them.
export const expenseCategories = [
  'Software', 'Transporation', 'Web Service', 'Supplies', 'Business Service',
  'Travel', 'Contractor', 'Meals and Entertainment', 'Education', 'Charity', 'Advertising', 'Insurance',
  'Legal and Professional', 'Office', 'Utilities', 'Taxes and Licenses', 'Rent', 'Other'
];

export const companyEmailFrom = `${companyInfo.name} <${companyInfo.emailContact}>`;

export function formatMailingAddress({ address1, address2, city, state, zipcode } = {}) {
  const clean = (value) => (value == null ? '' : String(value).trim());
  const streetLine = [clean(address1), clean(address2)].filter(Boolean).join(' ');
  const locality = [clean(city), clean(state)].filter(Boolean).join(', ');
  const localityLine = [locality, clean(zipcode)].filter(Boolean).join(' ');
  return [streetLine, localityLine].filter(Boolean).join('\n');
}

export function displayIdNumber(id) {
  return (100000 + Number(id)).toString();
}

export function displayId(clientName, id) {
  const normalizedClient = String(clientName || '')
    .toLowerCase()
    .replace(nonAlphanumericPattern, '')
    .slice(0, 21);
  return `${normalizedClient}-${displayIdNumber(id)}`;
}

export function withInvoiceDisplayIds(invoice, clientName) {
  if (!invoice) return invoice;
  return {
    ...invoice,
    display_id_number: displayIdNumber(invoice.id),
    display_id: displayId(clientName, invoice.id)
  };
}

// What the next invoice from a recurring rule will total, in dollars and cents. A line with no total bills its hours at
// the line's rate, or the client's current rate when the line has none.
export function estimateRuleAmount(rule, client) {
  const total = (rule.line_items || []).reduce((sum, line) => {
    if (line.total != null) return sum + Number(line.total);
    const rate = line.rate ?? client?.currentrate;
    return line.hours != null && rate != null ? sum + Number(line.hours) * Number(rate) : sum;
  }, 0);
  return Math.round(total * 100) / 100;
}
