'use server'

import { and, eq, inArray } from 'drizzle-orm'
import { getTranslations } from 'next-intl/server'
import { updateTag } from 'next/cache'
import { z } from 'zod'

import { db } from '@/db'
import { entry } from '@/db/schema'
import type { EntryWithItemsAndMileages } from '@/db/types'
import { routing } from '@/i18n/routing'
import { findAccountId, NocfoError } from '@/lib/nocfo'
import {
  accountNumbersOf,
  ClaimLinesError,
  entriesMissingAccounts,
  mileageRate
} from '@/lib/nocfo-claims'
import {
  MileageRateError,
  PayeeMismatchError,
  sendEntryToNocfo,
  TotalMismatchError,
  withPayeeProfileLock
} from '@/lib/nocfo-send'
import { AttachmentStorageError } from '@/utils/pdf-utils'
import { isAuthorizedMiddleware } from './isAuthorized'
import { actionClient, ActionError } from './safeActionClient'

const PayEntriesSchema = z.object({
  ids: z.array(z.uuid()),
  date: z.date(),
  sendToNocfo: z.boolean(),
  locale: z.enum(routing.locales)
})

type Translate = Awaited<ReturnType<typeof getTranslations<'PayModal'>>>
type PayFailure = { entryIds: Array<string>; reason: string }
type Entries = Array<EntryWithItemsAndMileages>

const titlesOf = (entries: Entries) => [...new Set(entries.map((e) => e.title))].join(', ')

async function resolveAccountIds(numbers: Array<string>): Promise<Map<string, number | null>> {
  const unique = [...new Set(numbers)]
  const ids = await Promise.all(unique.map((n) => findAccountId(n)))
  return new Map(unique.map((n, i) => [n, ids[i]]))
}

function failureReason(error: unknown, t: Translate): string {
  if (error instanceof MileageRateError) {
    return t('failed_mileage_rate', {
      nocfo: String(error.rate),
      expected: String(mileageRate())
    })
  }
  if (error instanceof TotalMismatchError) {
    return t('failed_total')
  }
  if (error instanceof PayeeMismatchError) {
    return t('failed_payee')
  }
  if (error instanceof ClaimLinesError) {
    return t('failed_lines')
  }
  if (error instanceof AttachmentStorageError) {
    return t('failed_attachment')
  }
  if (error instanceof NocfoError) {
    return t('failed_nocfo')
  }
  return t('failed_unexpected')
}

async function saveClaimId(entryId: string, claimId: number) {
  await db.update(entry).set({ nocfoClaimId: claimId }).where(eq(entry.id, entryId))
}

async function markPaid(entryId: string, paidDate: Date, claimId: number) {
  const updated = await db
    .update(entry)
    .set({ status: 'paid', paidDate, nocfoClaimId: claimId })
    .where(and(eq(entry.id, entryId), eq(entry.status, 'approved')))
    .returning({ id: entry.id })
  if (updated.length === 0) {
    console.error('Entry sent to NoCFO was not marked paid', { claimId, entryId })
  }
}

async function sendEntry(
  e: EntryWithItemsAndMileages,
  paidDate: Date,
  accountIds: Map<string, number | null>,
  t: Translate
): Promise<PayFailure | null> {
  const fail = (reason: string): PayFailure => ({
    entryIds: [e.id],
    reason: `${e.title}: ${reason}`
  })
  const numbers = [...new Set(accountNumbersOf(e))]
  if (numbers.length === 0) {
    return fail(t('failed_no_lines'))
  }
  const unknown = numbers.filter((n) => !accountIds.get(n))
  if (unknown.length > 0) {
    return fail(t('failed_unknown_account', { accounts: unknown.join(', ') }))
  }
  const known = new Map([...accountIds].flatMap(([n, id]) => (id === null ? [] : [[n, id]])))

  try {
    const claimId = await sendEntryToNocfo(e, paidDate, known, (id) => saveClaimId(e.id, id))
    await markPaid(e.id, paidDate, claimId)
    return null
  } catch (error) {
    const detail = error instanceof NocfoError ? { status: error.status, body: error.body } : error
    console.error('Failed to send entry to NoCFO', e.id, detail)
    return fail(failureReason(error, t))
  }
}

async function payViaNocfo(
  entries: Entries,
  paidDate: Date,
  t: Translate
): Promise<Array<PayFailure>> {
  const missing = new Set(entriesMissingAccounts(entries))
  if (missing.size > 0) {
    const titles = titlesOf(entries.filter((e) => missing.has(e.id)))
    throw new ActionError(t('error_missing_accounts', { titles }))
  }

  let accountIds: Map<string, number | null>
  try {
    accountIds = await resolveAccountIds(entries.flatMap(accountNumbersOf))
  } catch (error) {
    console.error(
      'Failed to resolve NoCFO accounts',
      error instanceof NocfoError ? error.body : error
    )
    return entries.map((e) => ({
      entryIds: [e.id],
      reason: `${e.title}: ${failureReason(error, t)}`
    }))
  }

  // One at a time: every claim borrows the same NoCFO payee profile
  const failed: Array<PayFailure> = []
  for (const e of entries) {
    const failure = await sendEntry(e, paidDate, accountIds, t)
    if (failure) {
      failed.push(failure)
    }
  }
  return failed
}

/**
 * Runs inside the payee profile lock, and reads the entries there: a second Pay of
 * the same entry waits for the first, then sees it paid instead of sending a second
 * claim from a stale read.
 */
async function payApprovedEntries(
  ids: Array<string>,
  paidDate: Date,
  t: Translate
): Promise<Array<PayFailure>> {
  const entries = await db.query.entry.findMany({
    where: { id: { in: ids } },
    with: { items: { with: { attachments: true } }, mileages: true }
  })
  const foundIds = new Set(entries.map((e) => e.id))
  const notPayable = [
    ...entries.filter((e) => e.status !== 'approved').map((e) => e.title),
    ...ids.filter((id) => !foundIds.has(id))
  ]
  if (notPayable.length > 0) {
    throw new ActionError(t('error_not_approved', { titles: notPayable.join(', ') }))
  }
  return payViaNocfo(entries, paidDate, t)
}

export const payEntriesAction = actionClient
  .inputSchema(PayEntriesSchema)
  .use(isAuthorizedMiddleware)
  .action(async ({ parsedInput }) => {
    const paidDate = new Date(parsedInput.date)

    if (!parsedInput.sendToNocfo) {
      await db
        .update(entry)
        .set({ status: 'paid', paidDate })
        .where(and(inArray(entry.id, parsedInput.ids), eq(entry.status, 'approved')))
      updateTag('admin-entries')
      return { success: true as const, failed: [] as Array<PayFailure> }
    }

    const t = await getTranslations({ locale: parsedInput.locale, namespace: 'PayModal' })
    const failed = await withPayeeProfileLock(() =>
      payApprovedEntries(parsedInput.ids, paidDate, t)
    )
    updateTag('admin-entries')
    return { success: true as const, failed }
  })
