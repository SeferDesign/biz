import AccountTabs from '../../../../components/AccountTabs.js';
import { PageHeading } from '@seferdesign/ui';

export default function AccountLayout({ children }) {
  return (
    <section className="account-layout grid gap-6">
      <PageHeading title="Account" description="Manage sign-in and account security." />
      <AccountTabs>{children}</AccountTabs>
    </section>
  );
}
