// A client's time settings (time_billable, archive_time_on_invoice) are on unless explicitly off. MySQL sends 1 and 0.
export const settingOn = (value) => !(value === false || value === 0 || value === '0');
