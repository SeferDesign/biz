import { getSmtpTransporter } from './transport.js';
import { companyEmailFrom, companyInfo } from '@seferbiz/company';


function getTransporter() {
  return getSmtpTransporter('Password reset email delivery');
}

export async function sendPasswordResetEmail({ email, token, expiresInHours }, transport) {
  const appUrl = process.env.PUBLIC_APP_URL;
  if (!appUrl) throw new Error('PUBLIC_APP_URL is required to create a password reset link');
  const resetUrl = new URL('/reset-password', appUrl);
  resetUrl.searchParams.set('token', token);

  await (transport || getTransporter()).sendMail({
    from: process.env.SMTP_FROM || companyEmailFrom,
    to: email,
    subject: `${process.env.NODE_ENV === 'development' ? 'DEV - ' : ''}Reset your ${companyInfo.name} password`,
    text: [
      `A password reset was requested for your ${companyInfo.legalEntity} account.`,
      '',
      `Reset your password: ${resetUrl}`,
      '',
      `This link expires in ${expiresInHours} hours and can only be used once.`,
      'If you did not request this change, you can ignore this email.'
    ].join('\n')
  });
}
