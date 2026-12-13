import { createHash } from 'node:crypto';
import { cookies } from 'next/headers';
import AppShell from '../../components/AppShell.js';
import Brand from '../../components/Brand.js';
import { getSessionUser } from '../../lib/session.js';

export default async function AppLayout({ children }) {
  const user = await getSessionUser();

  // Visitors without a session only reach public pages and access-token record links.
  if (!user?.email) {
    return (
      <div className="min-h-svh bg-background">
        <header className="border-b border-border bg-background">
          <div className="mx-auto flex h-16 w-full max-w-7xl items-center px-4 md:px-6 [&_img]:h-8 [&_img]:w-auto">
            <Brand classes="inline-flex items-center" />
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl space-y-6 px-4 pb-8 pt-6 md:px-6 md:pt-8">{children}</main>
      </div>
    );
  }

  const email = user.email.trim().toLowerCase();
  const avatarUrl = `https://www.gravatar.com/avatar/${createHash('sha256').update(email).digest('hex')}?d=404&s=80`;
  // The sidebar remembers whether it was collapsed, so it is drawn that way from the first paint.
  const sidebarOpen = (await cookies()).get('sidebar_state')?.value !== 'false';
  return (
    <AppShell user={user} avatarUrl={avatarUrl} version={process.env.APP_VERSION || 'dev'} sidebarOpen={sidebarOpen}>
      {children}
    </AppShell>
  );
}
