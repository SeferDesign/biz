// The client form shows the three accounting email columns as one field. The first address is the billing email, the
// second and third are the additional accounting emails.

export const accountingEmailColumns = ['email_accounting', 'email_accounting_2', 'email_accounting_3'];

const separatorPattern = /[,;\s]+/;
const emailPattern = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

// "a@x.com, b@x.com" -> { emails: ['a@x.com', 'b@x.com'], error: null }. Commas, semicolons, spaces and new lines all
// separate. Repeats are dropped, keeping the first. At most `limit` addresses, each one well formed.
export function parseEmails(text, limit = accountingEmailColumns.length) {
  const seen = new Set();
  const emails = [];
  for (const candidate of String(text ?? '').split(separatorPattern).filter(Boolean)) {
    if (!emailPattern.test(candidate)) return { emails: [], error: `"${candidate}" is not a valid email address.` };
    if (!seen.has(candidate.toLowerCase())) {
      seen.add(candidate.toLowerCase());
      emails.push(candidate);
    }
  }
  if (emails.length > limit) return { emails: [], error: `Enter up to ${limit} email addresses.` };
  return { emails, error: null };
}

// The stored columns, in order, as the text shown in the field. Blank columns are skipped.
export function formatEmails(values) {
  return values.map((value) => String(value ?? '').trim()).filter(Boolean).join(', ');
}
