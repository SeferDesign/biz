'use client';

import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';

const BreadcrumbContext = createContext({ labelFor: () => undefined, setLabel: () => {} });

export function BreadcrumbProvider({ children }) {
  const [current, setCurrent] = useState(null);
  const value = useMemo(() => ({
    labelFor: (pathname) => (current?.pathname === pathname ? current.label : undefined),
    setLabel: setCurrent
  }), [current]);
  return <BreadcrumbContext.Provider value={value}>{children}</BreadcrumbContext.Provider>;
}

export function useBreadcrumbLabel(pathname) {
  return useContext(BreadcrumbContext).labelFor(pathname);
}

// Renders nothing; lets a record page name itself in the breadcrumb (e.g. a client's name).
export default function BreadcrumbLabel({ label }) {
  const pathname = usePathname();
  const { setLabel } = useContext(BreadcrumbContext);
  useEffect(() => {
    if (!label) return undefined;
    setLabel({ pathname, label: String(label) });
    return () => setLabel(null);
  }, [pathname, label, setLabel]);
  return null;
}
