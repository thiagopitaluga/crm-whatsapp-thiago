"use client"

import Link from 'next/link'
import { UserPlus, Kanban, Radio, Zap } from 'lucide-react'
import type { ComponentType } from 'react'

import { useTranslations } from 'next-intl'

// Quick-action shortcuts. Each navigates to the page that owns the
// relevant "create" flow. We deliberately don't try to auto-open any
// modal on the target page — that'd require touching those pages,
// which is out of scope here.
interface Action {
  labelKey?: string
  navigationKey?: string
  href: string
  icon: ComponentType<{ className?: string }>
  tint: string
}

const ACTIONS: Action[] = [
  { navigationKey: 'pipelines', href: '/pipelines', icon: Kanban, tint: 'text-emerald-700 dark:text-emerald-300' },
  { labelKey: 'newContact', href: '/contacts', icon: UserPlus, tint: 'text-brand-ink' },
  { labelKey: 'newBroadcast', href: '/broadcasts/new', icon: Radio, tint: 'text-amber-700 dark:text-amber-300' },
  { labelKey: 'newAutomation', href: '/automations/new', icon: Zap, tint: 'text-brand-ink' },
]

export function QuickActions() {
  const t = useTranslations('Dashboard.quickActions')
  const nav = useTranslations('Sidebar')
  
  return (
    <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
      {ACTIONS.map((a) => {
        const Icon = a.icon
        return (
          <Link
            key={a.href}
            href={a.href}
            className="group flex min-w-0 items-center gap-2 sm:gap-3 rounded-xl border border-border bg-card px-2.5 py-3 sm:px-4 transition-colors hover:border-primary/40 hover:bg-muted/60"
          >
            <div className={`flex size-8 shrink-0 sm:size-9 items-center justify-center rounded-lg bg-muted ${a.tint}`}>
              <Icon className="h-4 w-4" />
            </div>
            <span className="text-sm font-medium text-foreground">{a.navigationKey ? nav(a.navigationKey) : t(a.labelKey as string)}</span>
          </Link>
        )
      })}
    </div>
  )
}
