import test from 'node:test';
import assert from 'node:assert/strict';
import { getSmtpTransporter, smtpTimeouts } from '../src/email/transport.js';

test('SMTP delivery names what is not configured when SMTP_HOST is missing', () => {
  const saved = process.env.SMTP_HOST;
  delete process.env.SMTP_HOST;
  try {
    assert.throws(() => getSmtpTransporter('Invoice email delivery'), /Invoice email delivery is not configured \(SMTP_HOST is required\)/);
  } finally {
    if (saved !== undefined) process.env.SMTP_HOST = saved;
  }
});

test('the shared SMTP transporter has connection timeouts and is reused', () => {
  const saved = process.env.SMTP_HOST;
  process.env.SMTP_HOST = '127.0.0.1';
  try {
    const transporter = getSmtpTransporter('Test email');
    assert.equal(transporter.options.connectionTimeout, smtpTimeouts.connectionTimeout);
    assert.equal(transporter.options.greetingTimeout, smtpTimeouts.greetingTimeout);
    assert.equal(transporter.options.socketTimeout, smtpTimeouts.socketTimeout);
    assert.ok(smtpTimeouts.connectionTimeout <= 15_000);
    assert.equal(getSmtpTransporter('Other email'), transporter);
  } finally {
    if (saved === undefined) delete process.env.SMTP_HOST;
    else process.env.SMTP_HOST = saved;
  }
});
