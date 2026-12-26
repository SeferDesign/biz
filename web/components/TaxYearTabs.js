'use client';

import { useRouter } from 'next/navigation';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@seferdesign/ui';

export default function TaxYearTabs({ years, year, children }) {
  const router = useRouter();
  return (
    <Tabs value={String(year)} onValueChange={(value) => router.push(`/taxes?year=${value}`)} className="min-w-0 gap-4">
      <TabsList className="self-start">
        {years.map((value) => <TabsTrigger key={value} value={String(value)}>{value}</TabsTrigger>)}
      </TabsList>
      <TabsContent value={String(year)}>{children}</TabsContent>
    </Tabs>
  );
}
