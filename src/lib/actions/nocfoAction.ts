import { and, eq, inArray, sql } from 'drizzle-orm'
import { getTranslations } from 'next-intl/server'
import { updateTag } from 'next/cache'
import { z } from 'zod'

import { db } from '@/db'
import { entry } from '@/db/schema'
import type { EntryWithItemsAndMileages } from '@/db/types'
import { routing } from '@/i18n/routing'
import { getVoucher, nocfoEnabled, NocfoError } from '@/lib/nocfo'
import {
  MissingAccountError,
  NoPayablesAccountError,
  NothingToPayError,
  UnconfirmedVoucherError,
  UnknownAccountError,
  UnknownRateError,
  VoucherPaidError
} from '@/lib/nocfo-send'
import { AttachmentStorageError } from '@/utils/pdf-utils'
import { ActionError } from './safeActionClient'

export const localeSchema = z.enum(routing.locales)
type Locale = z.infer<typeof localeSchema>
export type Translate = Awaited<ReturnType<typeof getTranslations<'Nocfo'>>>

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
  if (
    error instanceof NocfoError ||
    error instanceof UnconfirmedVoucherError ||
    error instanceof UnknownRateError
  ) {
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

type Status = EntryWithItemsAndMileages['status']

/** Refuses a step on an entry that is archived or not in one of the `from` statuses */
export function requireStatus(e: EntryWithItemsAndMileages, from: Array<Status>, t: Translate) {
  if (e.archived || !from.includes(e.status)) {
    throw new ActionError(t('status_changed', { title: e.title }))
  }
}

/**
 * Changes an entry only if it still is in one of the `from` statuses and not archived.
 * The admin's table may be out of date, so the database decides, not the buttons shown.
 */
export async function changeEntry(
  e: EntryWithItemsAndMileages,
  from: Array<Status>,
  set: Partial<typeof entry.$inferInsert>,
  t: Translate
): Promise<void> {
  const changed = await db
    .update(entry)
    .set(set)
    .where(and(eq(entry.id, e.id), eq(entry.archived, false), inArray(entry.status, from)))
    .returning({ id: entry.id })
  if (changed.length === 0) {
    throw new ActionError(t('status_changed', { title: e.title }))
  }
}

/**
 * Refuses an edit of an archived entry, and of one whose paid voucher is settled in the
 * books. NoCFO is asked, because the payment may not have been synced yet.
 */
export async function requireEditable(
  e: EntryWithItemsAndMileages,
  voucherId: number | null,
  t: Translate
): Promise<void> {
  if (e.archived) {
    throw new ActionError(t('status_changed', { title: e.title }))
  }
  if (voucherId !== null && (e.status === 'paid' || (await getVoucher(voucherId))?.paid)) {
    throw new ActionError(t('locked_paid'))
  }
}

/**
 * Runs one step at a time per entry, across admins and server processes: a step takes
 * several NoCFO requests, and two at once could each book a voucher.
 */
async function withEntryLock(entryId: string, run: () => Promise<void>): Promise<void> {
  // ponytail: holds a database connection while NoCFO answers; ten admins acting at the
  // same moment would use up the pool. Use a lock column if that ever happens.
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${entryId}, 0))`)
    await run()
  })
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
    for (const id of ids) {
      await withEntryLock(id, async () => {
        // Read once the lock is held, so the step sees what the one before it did
        const e = await db.query.entry.findFirst({
          where: { id },
          with: { items: { with: { attachments: true } }, mileages: true }
        })
        if (e) {
          await step(e, nocfoEnabled() ? e.nocfoVoucherId : null, t)
        }
      })
    }
  })
}
