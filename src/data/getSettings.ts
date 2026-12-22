import { cacheLife } from 'next/cache'

import { env } from '@/lib/env'
import { carMileageRate, listAccounts, nocfoEnabled } from '@/lib/nocfo'
import { bookkeepingAccounts } from '@/utils/bookkeeping-accounts'

export type AccountOption = { label: string; value: string }
export type Settings = {
  /** Euros per kilometre for a mileage submitted now */
  mileageRate: number
  /** False when NoCFO should have given the rate but could not be reached */
  rateIsCurrent: boolean
  /** The bookkeeping accounts an item or a mileage can be booked to */
  accounts: Array<AccountOption>
}

// Expense accounts, and accrued liabilities for costs that belong to another period
const ACCOUNT_TYPES = ['EXP', 'LIA_ACC']

const localSettings = (rateIsCurrent: boolean): Settings => ({
  rateIsCurrent,
  mileageRate: env.NEXT_PUBLIC_MILEAGE_REIMBURSEMENT_RATE,
  accounts: bookkeepingAccounts
})

async function nocfoSettings(): Promise<Settings> {
  'use cache'
  // ponytail: a change made in NoCFO shows here within the hour; tag and
  // revalidate from the webhook if that is ever too slow.
  cacheLife('hours')

  const [mileageRate, accounts] = await Promise.all([carMileageRate(), listAccounts()])
  return {
    mileageRate,
    rateIsCurrent: true,
    accounts: accounts
      .filter((account) => ACCOUNT_TYPES.some((type) => account.type.startsWith(type)))
      .map((account) => ({ label: `${account.number} ${account.name}`, value: account.number }))
      .toSorted((a, b) => a.value.localeCompare(b.value))
  }
}

const PAUSE_MS = 60_000
const SLOW_MS = 2000
// ponytail: kept per server process, so each one waits for a hanging NoCFO once a minute
let paused = false

/** After a slow failure NoCFO is left alone for a while, as every page waits for this */
async function nocfoSettingsUnlessPaused(): Promise<Settings> {
  if (paused) {
    throw new Error('NoCFO did not answer a moment ago')
  }
  let slow = false
  const timer = setTimeout(() => {
    slow = true
  }, SLOW_MS)
  try {
    return await nocfoSettings()
  } catch (error) {
    if (slow) {
      paused = true
      setTimeout(() => {
        paused = false
      }, PAUSE_MS).unref()
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The mileage rate and the account list: from NoCFO when the integration is on, so
 * they are kept in one place, else from the env and the built-in list. A NoCFO that
 * cannot be reached must not take the form down, so it falls back the same way.
 */
export async function getSettings(): Promise<Settings> {
  if (!nocfoEnabled()) {
    return localSettings(true)
  }
  try {
    return await nocfoSettingsUnlessPaused()
  } catch (error) {
    console.error('Failed to read settings from NoCFO, using the local ones', error)
    return localSettings(false)
  }
}
