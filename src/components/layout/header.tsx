'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/hooks/use-auth';
import {
  Building2,
  LogOut,
  Menu,
  Settings as SettingsIcon,
  User,
} from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ModeToggle } from '@/components/layout/mode-toggle';
import { AiToggle } from '@/components/layout/ai-toggle';
import { LanguageToggle } from '@/components/layout/language-toggle';

const pageTitles: Record<string, string> = {
  '/dashboard': 'dashboard',
  '/inbox': 'inbox',
  '/notifications': 'notifications',
  '/contacts': 'contacts',
  '/pipelines': 'pipelines',
  '/tasks': 'tasks',
  '/broadcasts': 'broadcasts',
  '/groups': 'groups',
  '/meta-ads': 'metaAds',
  '/google-ads': 'googleAds',
  '/instagram': 'instagram',
  '/automations': 'automations',
  '/settings': 'settings',
  '/connections': 'connections',
  '/agents': 'aiAgents',
  '/assistant': 'aiAssistant',
  '/flows': 'flows',
  '/assinatura': 'subscription',
  '/thiago/assinaturas': 'subscriptions',
  '/thiago': 'administration',
};

function getPageTitleKey(pathname: string): string {
  if (pageTitles[pathname]) return pageTitles[pathname];
  const match = Object.entries(pageTitles).find(([path]) =>
    pathname.startsWith(path + '/')
  );
  return match ? match[1] : 'dashboard';
}

interface HeaderProps {
  /** Wired to the shell's drawer state. Used only on mobile — the
   *  hamburger button is hidden on lg+. */
  onOpenSidebar?: () => void;
}

import { useTranslations } from 'next-intl';

export function Header({ onOpenSidebar }: HeaderProps) {
  const t = useTranslations('Header');
  const pathname = usePathname();
  const { profile, account, accounts, switchAccount, signOut } = useAuth();
  const titleKey = getPageTitleKey(pathname);
  const Title = ['/inbox', '/pipelines', '/instagram'].includes(pathname) ? 'h1' : 'div';

  const initial =
    profile?.full_name?.charAt(0)?.toUpperCase() ??
    profile?.email?.charAt(0)?.toUpperCase() ??
    'U';

  return (
    <header className="border-border bg-card flex h-14 shrink-0 items-center justify-between gap-3 border-b px-4 lg:px-6">
      <div className="flex min-w-0 items-center gap-2">
        {/* Hamburger — mobile only. 44×44 hit target per Apple HIG. */}
        <button
          type="button"
          onClick={onOpenSidebar}
          aria-label={t('openMenu')}
          className="text-muted-foreground hover:bg-muted hover:text-foreground flex h-10 w-10 items-center justify-center rounded-md transition-colors lg:hidden"
        >
          <Menu className="h-5 w-5" />
        </button>
        <Title className="text-foreground truncate text-base font-semibold tracking-tight sm:text-lg">
          {t(titleKey as string)}
        </Title>
      </div>

      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        <AiToggle key={account?.id ?? 'loading'} />
        <ModeToggle />
        <LanguageToggle />

        <DropdownMenu>
          <DropdownMenuTrigger
            className="hover:bg-muted/70 focus:bg-muted/70 data-popup-open:bg-muted/70 flex items-center gap-2 rounded-full px-1 py-1 transition-colors focus-visible:ring-2 focus-visible:ring-ring sm:gap-3 sm:pr-3 sm:pl-1"
            aria-label={t('openAccountMenu')}
          >
            <Avatar className="size-8">
              {profile?.avatar_url ? (
                <AvatarImage
                  src={profile.avatar_url}
                  alt={profile.full_name ?? t('defaultAvatar')}
                />
              ) : null}
              <AvatarFallback className="bg-primary/10 text-primary text-sm font-medium">
                {initial}
              </AvatarFallback>
            </Avatar>
            <span className="text-foreground hidden max-w-44 truncate text-sm font-medium sm:inline">
              {profile?.full_name ?? t('defaultUser')}
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            sideOffset={6}
            className="bg-popover text-popover-foreground ring-border min-w-56"
          >
            <div className="px-2 py-1.5">
              <p className="text-foreground truncate text-sm font-medium">
                {profile?.full_name ?? t('defaultUser')}
              </p>
              <p className="text-muted-foreground truncate text-xs">
                {profile?.email ?? ''}
              </p>
            </div>
            {account ? (
              <>
                <DropdownMenuSeparator className="bg-border" />
                <div className="text-foreground flex items-center gap-2 px-2 py-2 text-sm font-medium">
                  <Building2 className="text-primary size-4" />
                  <span className="min-w-0 flex-1 truncate">
                    {account.name}
                  </span>
                </div>
                {accounts
                  .filter(
                    (availableAccount) => availableAccount.id !== account.id
                  )
                  .map((availableAccount) => (
                    <DropdownMenuItem
                      key={availableAccount.id}
                      onClick={() => void switchAccount(availableAccount.id)}
                      className="text-popover-foreground focus:bg-accent focus:text-accent-foreground gap-2"
                    >
                      <Building2 className="text-muted-foreground size-4" />
                      <span className="min-w-0 flex-1 truncate">
                        {availableAccount.name}
                      </span>
                    </DropdownMenuItem>
                  ))}
              </>
            ) : null}
            <DropdownMenuSeparator className="bg-border" />
            <DropdownMenuItem
              render={
                <Link
                  href="/settings?tab=profile"
                  className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                />
              }
            >
              <User className="size-4" />
              {t('menuProfile')}
            </DropdownMenuItem>
            <DropdownMenuItem
              render={
                <Link
                  href="/settings?tab=whatsapp"
                  className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                />
              }
            >
              <SettingsIcon className="size-4" />
              {t('menuSettings')}
            </DropdownMenuItem>
            <DropdownMenuSeparator className="bg-border" />
            <DropdownMenuItem
              onClick={signOut}
              className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
            >
              <LogOut className="size-4" />
              {t('menuSignOut')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
