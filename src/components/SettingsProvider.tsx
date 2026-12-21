'use client'

import { createContext, use } from 'react'
import type { ReactNode } from 'react'

import type { Settings } from '@/data/getSettings'

const SettingsContext = createContext<Settings | null>(null)

export function SettingsProvider({
  settings,
  children
}: {
  settings: Settings
  children: ReactNode
}) {
  return <SettingsContext value={settings}>{children}</SettingsContext>
}

/** The mileage rate and the bookkeeping accounts, as the server read them */
export function useSettings(): Settings {
  const settings = use(SettingsContext)
  if (!settings) {
    throw new Error('useSettings needs a SettingsProvider above it')
  }
  return settings
}
