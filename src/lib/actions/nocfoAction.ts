import { getTranslations } from 'next-intl/server'
import { updateTag } from 'next/cache'
import { z } from 'zod'

import { db } from '@/db'
import type { EntryWithItemsAndMileages } from '@/db/types'
import { routing } from '@/i18n/routing'
import { nocfoEnabled, NocfoError } from '@/lib/nocfo'
import {
  MissingAccountError,
  NoPayablesAccountError,
  NothingToPayError,
  UnknownAccountError,
  VoucherPaidError
} from '@/lib/nocfo-send'
import { AttachmentStorageError } from '@/utils/pdf-utils'
import { ActionError } from './safeActionClient'

export const localeSchema = z.enum(routing.locales)
type Locale = z.infer<typeof localeSchema>
type Translate = Awaited<ReturnType<typeof getTranslations<'Nocfo'>>>

function message(error: unknown, t: Translate): string {
  if (error instanceof VoucherPaidError) {
    return t('locked_paid')
  }
  if (error instanceof MissingAccountError) {
    return t('missing_account')
  }
  if (error instanceof UnknownAccountError) {
    return t('unknown_account', { accounts: error.accounts.join(', ') })
  }
  if (error instanceof NoPayablesAccountError) {
    return t('no_payables_account')
  }
  if (error instanceof NothingToPayError) {
    return t('nothing_to_pay')
  }
  if (error instanceof AttachmentStorageError) {
    return t('attachment')
  }
  if (error instanceof NocfoError) {
    return t('request_failed')
  }
  return t('unexpected')
}

/** Runs a step that may call NoCFO; its failures become messages for the admin */
export async function inNocfo<T>(locale: Locale, run: (t: Translate) => Promise<T>): Promise<T> {
  const t = await getTranslations({ locale, namespace: 'Nocfo' })
  try {
    return await run(t)
  } catch (error) {
    if (error instanceof ActionError) {
      throw error
    }
    const detail = error instanceof NocfoError ? { status: error.status, body: error.body } : error
    console.error('NoCFO action failed', detail)
    throw new ActionError(message(error, t))
  } finally {
    updateTag('admin-entries')
  }
}

/**
 * Runs `step` for each entry, one at a time. `voucherId` is the entry's NoCFO
 * voucher, or null when it has none or the integration is off. Each step
 * does its NoCFO call first and its database write after, so a failure midway leaves
 * both sides agreeing.
 */
export async function forEachEntry(
  ids: Array<string>,
  locale: Locale,
  step: (e: EntryWithItemsAndMileages, voucherId: number | null, t: Translate) => Promise<void>
): Promise<void> {
  await inNocfo(locale, async (t) => {
    const entries = await db.query.entry.findMany({
      where: { id: { in: ids } },
      with: { items: { with: { attachments: true } }, mileages: true }
    })
    for (const e of entries) {
      await step(e, nocfoEnabled() ? e.nocfoVoucherId : null, t)
    }
  })
}
