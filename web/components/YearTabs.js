'use client';

import { usePathname, useRouter } from 'next/navigation';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@seferdesign/ui';

const tabs = [['', 'Summary'], ['/schedule-c', 'Schedule C'], ['/stripe', 'Stripe'], ['/checklist', 'Checklist']];

export default function YearTabs({ year, children }) {
  const pathname = usePathname();
  const router = useRouter();
  const base = `/years/${year}`;
  const active = tabs.map(([path]) => `${base}${path}`).find((href) => href === pathname) || base;

  return (
    <Tabs value={active} onValueChange={(href) => router.push(href)} className="min-w-0 gap-4">
      <TabsList aria-label="Year" className="grid h-auto w-full max-w-2xl grid-cols-2 sm:grid-cols-4">
        {tabs.map(([path, label]) => <TabsTrigger className="w-full" key={label} value={`${base}${path}`}>{label}</TabsTrigger>)}
      </TabsList>
      <TabsContent value={active} className="mt-0 min-w-0 focus-visible:outline-none">{children}</TabsContent>
    </Tabs>
  );
}
