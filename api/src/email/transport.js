import nodemailer from 'nodemailer';

// Short timeouts so a stalled mail server fails a send in seconds. Nodemailer's defaults wait two minutes to connect and
// ten for a silent socket, which would hold up the background workers (and any request waiting on a send) that long.
export const smtpTimeouts = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 30_000 };

let transporter;

// One shared SMTP transporter for every mailer. `purpose` names what is not configured when SMTP_HOST is missing.
export function getSmtpTransporter(purpose) {
  if (!process.env.SMTP_HOST) {
    throw new Error(`${purpose} is not configured (SMTP_HOST is required)`);
  }
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT || 587);
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE === 'true' || port === 465,
      ...smtpTimeouts,
      ...(process.env.SMTP_USER ? {
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD || '' }
      } : {})
    });
  }
  return transporter;
}
