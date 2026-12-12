import { getSmtpTransporter } from './transport.js';
import { companyEmailFrom, companyInfo, displayId } from '@seferbiz/company';

const trailingSlashPattern = /\/$/;

function getTransporter() {
  return getSmtpTransporter('Payment notification delivery');
}

const methodLabels = { us_bank_account: 'ACH', card: 'Card' };
const statusHeadlines = {
  processing: 'payment submitted',
  succeeded: 'payment received',
  failed: 'payment failed'
};

export async function sendPaymentNotification({ payment, invoice, client, livemode }, transport) {
  const recipient = process.env.PAYMENT_NOTIFICATION_EMAIL || companyInfo.emailContact;
  const method = methodLabels[payment.method] || 'Online';
  const invoiceNumber = displayId(client?.name, invoice.id);
  const amount = new Intl.NumberFormat('en-US', { style: 'currency', currency: payment.currency || 'USD' })
    .format(Number(payment.amount ?? invoice.cost ?? 0));
  const appUrl = process.env.PUBLIC_APP_URL?.replace(trailingSlashPattern, '');
  const dashboardUrl = payment.stripe_payment_intent_id
    ? `https://dashboard.stripe.com/${livemode ? '' : 'test/'}payments/${payment.stripe_payment_intent_id}`
    : null;

  await (transport || getTransporter()).sendMail({
    from: process.env.SMTP_FROM || companyEmailFrom,
    to: recipient,
    subject: `${process.env.NODE_ENV === 'development' ? 'DEV - ' : ''}${method} ${statusHeadlines[payment.status]}: Invoice ${invoiceNumber} (${client?.name || 'Client'}, ${amount})`,
    text: [
      `${method} ${statusHeadlines[payment.status]} for invoice ${invoiceNumber}.`,
      '',
      `Client: ${client?.name || '-'}`,
      `Amount: ${amount}`,
      `Status: ${payment.status}`,
      ...(payment.status === 'processing' ? ['ACH payments usually clear within 4 business days. You will get another email when it clears or fails.'] : []),
      ...(payment.failure_message ? [`Reason: ${payment.failure_message}`] : []),
      '',
      ...(appUrl ? [`Invoice: ${appUrl}/invoices/${invoice.id}`] : []),
      ...(dashboardUrl ? [`Stripe: ${dashboardUrl}`] : [])
    ].join('\n')
  });
  return { recipient };
}
