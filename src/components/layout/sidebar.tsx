'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/use-auth';
import { useTotalUnread } from '@/hooks/use-total-unread';
import { useUnreadNotifications } from '@/hooks/use-unread-notifications';
import { OrganiZAPLogo } from '@/components/brand/organizap-logo';
import {
  Smartphone,
  Bot,
  ChartNoAxesCombined,
  CalendarDays,
  Kanban,
  LayoutDashboard,
  MessageSquare,
  Radio,
  Settings,
  UsersRound,
  Users,
  X,
  Zap,
  ChevronsLeft,
  ChevronsRight,
  Plug,
  Camera,
  Sparkles,
} from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';

interface NavItem {
  href: string;
  labelKey: string;
  icon: typeof LayoutDashboard;
}

const navItems: NavItem[] = [
  { href: '/dashboard', labelKey: 'dashboard', icon: LayoutDashboard },
  { href: '/pipelines', labelKey: 'pipelines', icon: Kanban },
  { href: '/inbox', labelKey: 'inbox', icon: MessageSquare },
  { href: '/contacts', labelKey: 'contacts', icon: Users },
  { href: '/tasks', labelKey: 'tasks', icon: CalendarDays },
  { href: '/groups', labelKey: 'groups', icon: UsersRound },
  { href: '/meta-ads', labelKey: 'metaAds', icon: ChartNoAxesCombined },
  { href: '/instagram', labelKey: 'instagram', icon: Camera },
  { href: '/broadcasts', labelKey: 'broadcasts', icon: Radio },
  { href: '/automations', labelKey: 'automations', icon: Zap },
  { href: '/notifications', labelKey: 'notifications', icon: Smartphone },
  { href: '/agents', labelKey: 'aiAgents', icon: Bot },
  { href: '/assistant', labelKey: 'aiAssistant', icon: Sparkles },
  { href: '/connections', labelKey: 'connections', icon: Plug },
];

const bottomNavItems = [
  { href: '/settings', labelKey: 'settings', icon: Settings },
];

interface SidebarProps {
  /** Controlled on mobile by the Header's hamburger button. Ignored on lg+. */
  open?: boolean;
  onClose?: () => void;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}

import { useTranslations } from 'next-intl';

export function Sidebar({
  open = false,
  onClose,
  collapsed = false,
  onToggleCollapsed,
}: SidebarProps) {
  const t = useTranslations('Sidebar');
  const pathname = usePathname();
  const { account } = useAuth();
  const totalUnread = useTotalUnread();
  const unreadNotifications = useUnreadNotifications();
  // Close the drawer when route changes — users opened it to navigate,
  // so once they pick a destination the drawer should get out of the way.
  useEffect(() => {
    onClose?.();
    // Only pathname drives this — onClose identity doesn't need to re-run it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // Lock body scroll and allow Escape to close while the drawer is open on
  // mobile. No-ops on desktop because the sidebar isn't positioned there.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  return (
    <>
      {/* Backdrop — only exists on mobile and only when open. Clicking
          it closes the drawer. Hidden from lg+ since the sidebar is
          part of the main flex row there. */}
      <button
        type="button"
        aria-label={t('closeMenu')}
        onClick={onClose}
        className={cn(
          'bg-background/70 fixed inset-0 z-30 backdrop-blur-sm transition-opacity lg:hidden',
          open
            ? 'pointer-events-auto opacity-100'
            : 'invisible pointer-events-none opacity-0'
        )}
      />

      <aside
        className={cn(
          // Mobile: fixed drawer that slides in from the left.
          'border-sidebar-border bg-sidebar fixed inset-y-0 left-0 z-40 flex h-full w-64 flex-col border-r',
          'motion-safe:transition-transform duration-200 ease-out',
          open ? 'visible translate-x-0' : 'invisible -translate-x-full lg:visible',
          // Desktop: static, always visible — reset all the mobile framing.
          collapsed
            ? 'lg:relative lg:z-20 lg:w-16 lg:translate-x-0 lg:transition-[width]'
            : 'lg:relative lg:z-20 lg:w-60 lg:translate-x-0 lg:transition-[width]'
        )}
        aria-label="Principal"
      >
        {/* The active CRM account is the sidebar's primary identity.
            OrganiZAP remains subtly present in the user footer below. */}
        <div
          className={cn(
            'border-border flex h-14 shrink-0 items-center justify-between gap-2 border-b',
            collapsed ? 'px-3' : 'px-4'
          )}
        >
          <Link
            href="/settings?tab=company"
            className="flex min-w-0 items-center gap-2"
            title={collapsed ? (account?.name ?? 'OrganiZAP') : undefined}
          >
            {account?.logo_url ? (
              <Avatar className="size-7 shrink-0 rounded-md">
                <AvatarImage src={account.logo_url} alt="" />
                <AvatarFallback className="bg-primary/10 text-primary rounded-md text-xs font-semibold">
                  {account.name?.charAt(0).toUpperCase() ?? 'C'}
                </AvatarFallback>
              </Avatar>
            ) : account ? (
              <Avatar className="size-7 shrink-0 rounded-md">
                <AvatarFallback className="bg-primary/10 text-primary rounded-md text-xs font-semibold">
                  {account.name?.charAt(0).toUpperCase() ?? 'C'}
                </AvatarFallback>
              </Avatar>
            ) : (
              <OrganiZAPLogo size="sm" compact priority />
            )}
            <span
              className={cn(
                'text-foreground truncate text-sm font-semibold',
                collapsed && 'lg:hidden'
              )}
            >
              {account?.name ?? 'OrganiZAP'}
            </span>
          </Link>
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label={collapsed ? 'Expandir menu' : 'Recolher menu'}
            title={collapsed ? 'Expandir menu' : 'Recolher menu'}
            aria-expanded={!collapsed}
            className="border-background bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:outline-primary absolute top-16 -right-3 z-50 hidden size-6 items-center justify-center rounded-full border-2 shadow-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 lg:flex"
          >
            {collapsed ? (
              <ChevronsRight className="size-3.5" />
            ) : (
              <ChevronsLeft className="size-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('closeMenu')}
            className="text-muted-foreground hover:bg-muted hover:text-foreground flex h-9 w-9 items-center justify-center rounded-md lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Main navigation */}
        <nav
          className={cn(
            'flex-1 overflow-y-auto py-4',
            collapsed ? 'px-2' : 'px-3'
          )}
        >
          <ul className="flex flex-col gap-1">
            {navItems.map((item) => {
              const isActive =
                pathname === item.href ||
                (item.href !== '/dashboard' &&
                  pathname.startsWith(item.href + '/')) ||
                (item.href === '/automations' && pathname.startsWith('/flows')) ||
                (item.href === '/meta-ads' &&
                  pathname.startsWith('/google-ads'));

              const showUnreadDot =
                item.href === '/inbox' && totalUnread > 0 && !isActive;

              // Unlike the inbox dot, the notifications count stays visible
              // even while the page is active — it reflects unread state
              // (cleared by marking notifications read), not "currently
              // viewing this section".
              const showNotificationBadge =
                item.href === '/notifications' && unreadNotifications > 0;

              return (
                <li key={item.href} className={item.href === '/groups' || item.href === '/notifications' ? 'mt-2 border-t border-sidebar-border pt-2' : undefined}>
                  <Link
                    href={item.href}
                    aria-current={isActive ? 'page' : undefined}
                    title={collapsed ? t(item.labelKey) : undefined}
                    className={cn(
                      // Taller on mobile so fingers can hit the row reliably (≥44px).
                      'relative flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors lg:min-h-9',
                      collapsed && 'lg:justify-center lg:gap-0 lg:px-0',
                      isActive
                        ? 'bg-primary-soft text-brand-ink font-semibold before:absolute before:left-0 before:h-4 before:w-[3px] before:rounded-r-full before:bg-primary'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    )}
                  >
                    <item.icon className="h-4 w-4 shrink-0" />
                    <span className={cn('min-w-0 flex-1', collapsed && 'lg:sr-only')}>
                      {t(item.labelKey as string)}
                    </span>
                    {showUnreadDot && (
                      <span
                        aria-label={t('unreadConversations', {
                          count: totalUnread,
                        })}
                        className={cn("relative flex h-2 w-2", collapsed && "lg:absolute lg:right-1 lg:top-1")}
                      >
                        <span className="bg-primary absolute inline-flex h-full w-full motion-safe:animate-ping rounded-full opacity-75" />
                        <span className="bg-primary relative inline-flex h-2 w-2 rounded-full" />
                      </span>
                    )}
                    {showNotificationBadge && (
                      <span
                        aria-label={t('unreadNotifications', {
                          count: unreadNotifications,
                        })}
                        className={cn("bg-primary text-primary-foreground flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[10px] font-semibold", collapsed && "lg:absolute lg:right-0 lg:top-0 lg:h-4 lg:min-w-4")}
                      >
                        {unreadNotifications > 9 ? '9+' : unreadNotifications}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>

          <div className="border-border my-4 border-t" />

          <ul className="flex flex-col gap-1">
            {bottomNavItems.map((item) => {
              const isActive = pathname.startsWith(item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={isActive ? 'page' : undefined}
                    title={collapsed ? t(item.labelKey) : undefined}
                    className={cn(
                      'relative flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors lg:min-h-9',
                      collapsed && 'lg:justify-center lg:gap-0 lg:px-0',
                      isActive
                        ? 'bg-primary-soft text-brand-ink font-semibold before:absolute before:left-0 before:h-4 before:w-[3px] before:rounded-r-full before:bg-primary'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    )}
                  >
                    <item.icon className="h-4 w-4 shrink-0" />
                    <span className={cn(collapsed && 'lg:sr-only')}>
                      {t(item.labelKey as string)}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* Product signature. Profile and account switching stay in the
            header menu, keeping this footer deliberately brand-only. */}
        <div
          className={cn(
            'border-border shrink-0 border-t p-3',
            collapsed && 'lg:px-2'
          )}
        >
          <Link
            href="/dashboard"
            className={cn(
              'text-muted-foreground flex items-center gap-2 px-2',
              collapsed && 'lg:justify-center lg:px-0'
            )}
            title={collapsed ? 'OrganiZAP' : undefined}
          >
            <OrganiZAPLogo size="sm" compact={collapsed} />
          </Link>
        </div>
      </aside>
    </>
  );
}
