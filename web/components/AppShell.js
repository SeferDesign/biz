'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Fragment, useState } from 'react';
import { getBreadcrumbItems } from '../lib/breadcrumbs.js';
import { BreadcrumbProvider, useBreadcrumbLabel } from './BreadcrumbLabel.js';
import { apiRequest } from '../lib/api-client.js';
import {
  Building2,
  CalendarDays,
  Clock,
  CreditCard,
  HardDrive,
  FileText,
  House,
  Receipt,
  Award,
  Users,
  ChevronDown,
  LogOut,
  History,
  Settings
} from 'lucide-react';
import BizIcon from './BizIcon.js';
import { BrandLockup } from './Brand.js';
import OmniSearch from './OmniSearch.js';
import { Avatar, AvatarFallback, AvatarImage } from './ui/avatar.js';
import {
  CommandPaletteTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroups,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarRail,
  SidebarSection,
  SidebarTrigger,
  ContentSheet,
  useSidebar
} from '@seferdesign/ui';
import { companyInfo } from '@seferbiz/company';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator
} from './ui/breadcrumb.js';

const overviewNavigation = [
	{ href: '/', label: 'Overview', icon: House },
  { href: '/clients', label: 'Clients', icon: Users },
  {
    href: '/invoices',
    label: 'Invoices',
    icon: FileText,
    children: [{ href: '/invoices/recurring', label: 'Recurring' }, { href: '/settings/templates', label: 'Templates' }]
  },
  {
    href: '/time',
    label: 'Time',
    icon: Clock,
    children: [{ href: '/time/charts', label: 'Charts' }]
  },
  { href: '/vendors', label: 'Vendors', icon: Building2 },
  {
    href: '/expenses',
    label: 'Expenses',
    icon: Receipt,
    children: [{ href: '/expenses/recurring', label: 'Recurring' }]
  },
  { href: '/years', label: 'Years', icon: CalendarDays }
];

const insightsNavigation = [
  { href: '/best', label: 'Best Performances', icon: Award },
  { href: '/payments', label: 'Payment Options', icon: CreditCard },
  { href: '/history', label: 'Change History', icon: History },
  { href: '/settings/backups', label: 'Backup Status', icon: HardDrive }
];

function NavItem({ pathname, item }) {
  const { setOpenMobile } = useSidebar();
  const isRouteActive = (href) => href === '/'
    ? pathname === '/'
    : pathname === href || pathname.startsWith(`${href}/`);
  const activeChild = item.children?.some((child) => isRouteActive(child.href)) || false;
  const active = !activeChild && isRouteActive(item.href);
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={active} tooltip={item.label}>
        <Link href={item.href} aria-current={!activeChild && isRouteActive(item.href) ? 'page' : undefined} onClick={() => setOpenMobile(false)}>
          <item.icon className={active ? 'text-foreground' : 'text-muted-foreground'} />
          <span>{item.label}</span>
        </Link>
      </SidebarMenuButton>
      {item.children?.length > 0 && (
        <SidebarMenuSub>
          {item.children.map((child) => {
            const childActive = isRouteActive(child.href);
            return (
              <SidebarMenuSubItem key={child.href}>
                <SidebarMenuSubButton asChild isActive={childActive} className="text-[13px] text-muted-foreground data-[active=true]:text-foreground">
                  <Link href={child.href} aria-current={childActive ? 'page' : undefined} onClick={() => setOpenMobile(false)}>
                    <span>{child.label}</span>
                  </Link>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            );
          })}
        </SidebarMenuSub>
      )}
    </SidebarMenuItem>
  );
}

function TeamSwitcher() {
  const { state } = useSidebar();

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton
          asChild
          size="lg"
          aria-label={companyInfo.name}
          className="group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:p-0!"
        >
          <Link href={companyInfo.website} className="flex h-full w-full items-center overflow-hidden rounded-md px-2 py-2 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
            {state === 'collapsed' ? (
              <BizIcon />
            ) : (
              <span className="flex items-center gap-2.5">
                <BrandLockup size="lg" />
              </span>
            )}
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

// The trail above a page's title, on the pages it says more than the title does: those under another page. Overview is the sidebar's.
function Breadcrumbs({ pathname }) {
  const trail = getBreadcrumbItems(pathname, useBreadcrumbLabel(pathname));
  if (trail.length < 3) return null;
  const items = trail.slice(1);
  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap overflow-hidden">
        {items.map((item, index) => (
          <Fragment key={`${item.label}-${index}`}>
            {index > 0 && <BreadcrumbSeparator className={index < items.length - 2 ? 'hidden md:block' : undefined} />}
            <BreadcrumbItem className={index < items.length - 2 ? 'hidden md:inline-flex' : 'min-w-0'}>
              {index === items.length - 1 ? (
                <BreadcrumbPage className="truncate">{item.label}</BreadcrumbPage>
              ) : (
                <BreadcrumbLink asChild>
                  <Link href={item.href} className="truncate">{item.label}</Link>
                </BreadcrumbLink>
              )}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

export default function AppShell({ children, user, avatarUrl, version, sidebarOpen = true }) {
  const pathname = usePathname();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);
  const accountHref = '/settings/account/profile';
  // The payment pages have no search.
  const searchable = !['/payment', '/payments'].includes(pathname);
  const accountActive = pathname.startsWith('/settings/account');
  const fullName = [user?.first_name, user?.last_name]
    .map((value) => (typeof value === 'string' ? value.trim() : ''))
    .filter(Boolean)
    .join(' ');
  const avatarInitials = [user.first_name, user.last_name]
    .map((value) => (typeof value === 'string' ? value.trim().charAt(0) : ''))
    .join('')
    .toUpperCase() || user.email.trim().charAt(0).toUpperCase() || '?';

  async function signOut() {
    setSigningOut(true);
    // Session cleanup is handled by the API; continue to the login screen either way.
    await apiRequest('/auth/logout', { method: 'POST' }).catch(() => {});
    router.replace('/login');
  }

  return (
    <BreadcrumbProvider>
    <SidebarProvider defaultOpen={sidebarOpen} style={{ '--sidebar-width': '15.25rem' }}>
      <OmniSearch disabled={!searchable}>
      <Sidebar collapsible="icon" variant="chrome">
        <SidebarHeader>
          <TeamSwitcher />
          {searchable && <CommandPaletteTrigger />}
        </SidebarHeader>
        <SidebarContent>
          <nav aria-label="Main navigation">
            <SidebarSection label="Workspace">
              {overviewNavigation.map((item) => <NavItem key={item.href} pathname={pathname} item={item} />)}
            </SidebarSection>
            <SidebarSection label="Insights">
              {insightsNavigation.map((item) => <NavItem key={item.href} pathname={pathname} item={item} />)}
            </SidebarSection>
          </nav>
        </SidebarContent>
        <SidebarFooter>
          <SidebarMenu>
            <SidebarMenuItem>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <SidebarMenuButton
                    size="lg"
                    isActive={accountActive}
                    className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
                  >
                    <Avatar className="size-8 rounded-md">
                      <AvatarImage src={avatarUrl} alt={fullName || user.email} />
                      <AvatarFallback className="rounded-md">{avatarInitials}</AvatarFallback>
                    </Avatar>
                    <span className="grid min-w-0 flex-1 text-left text-sm leading-tight">
                      <span className="truncate font-medium">{fullName || 'Account'}</span>
                      <span className="truncate text-xs">{user.email}</span>
                    </span>
                    <ChevronDown className="ml-auto" />
                  </SidebarMenuButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  side="right"
                  align="end"
                >
                  <DropdownMenuGroups groups={[
                    [
                      <DropdownMenuItem key="account" asChild>
                        <Link
                          href={accountHref}
                          aria-current={accountActive ? 'page' : undefined}
                        >
                          <Settings />
                          Account settings
                        </Link>
                      </DropdownMenuItem>
                    ],
                    [
                      <DropdownMenuItem
                        key="sign-out"
                        disabled={signingOut}
                        onSelect={(event) => {
                          event.preventDefault();
                          signOut();
                        }}
                      >
                        <LogOut />
                        {signingOut ? 'Signing out...' : 'Sign out'}
                      </DropdownMenuItem>
                    ],
                    [version ? <div key="version" className="px-2 py-1.5 text-xs text-muted-foreground">Version {version}</div> : null]
                  ]} />
                </DropdownMenuContent>
              </DropdownMenu>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>
      <SidebarInset className="bg-chrome">
        {/* A phone opens the sidebar from here; wide, only one shrunk to icons needs the button (⌘B does the same). */}
        <header className="flex h-12 shrink-0 items-center gap-2 bg-background px-4 md:hidden md:bg-chrome md:px-2 md:group-has-data-[collapsible=icon]/sidebar-wrapper:flex md:group-has-data-[collapsible=icon]/sidebar-wrapper:h-10">
          <SidebarTrigger />
        </header>
        <ContentSheet data-calm className="min-w-0 gap-6 p-4 md:p-6">
          <Breadcrumbs pathname={pathname} />
          {children}
        </ContentSheet>
      </SidebarInset>
      </OmniSearch>
    </SidebarProvider>
    </BreadcrumbProvider>
  );
}
