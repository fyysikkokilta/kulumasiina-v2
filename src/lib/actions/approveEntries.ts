'use server'

import { and, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'

import { db } from '@/db'
import { entry } from '@/db/schema'
import type { EntryWithItemsAndMileages } from '@/db/types'
import { nocfoEnabled } from '@/lib/nocfo'
import { removeVoucher, sendVoucher, UnconfirmedVoucherError } from '@/lib/nocfo-send'
import { isAuthorizedMiddleware } from './isAuthorized'
import { changeEntry, forEachEntry, localeSchema } from './nocfoAction'
import type { Translate } from './nocfoAction'
import { actionClient } from './safeActionClient'

const ApproveEntriesSchema = z.object({
  ids: z.array(z.uuid()),
  date: z.date(),
  approvalNote: z.string().min(1).max(100),
  locale: localeSchema
})

/** Books an entry just approved in NoCFO, as a purchase on credit owed to the claimant */
async function book(e: EntryWithItemsAndMileages, t: Translate) {
  const nocfoVoucherId = await sendVoucher(e).catch(async (error: unknown) => {
    // Not booked, so not approved either. A voucher NoCFO may have kept stays noted on the entry.
    const nocfoSyncError =
      error instanceof UnconfirmedVoucherError ? error.message : e.nocfoSyncError
    await db
      .update(entry)
      .set({ status: 'submitted', approvalDate: null, approvalNote: null, nocfoSyncError })
      .where(and(eq(entry.id, e.id), eq(entry.status, 'approved'), isNull(entry.nocfoVoucherId)))
    throw error
  })
  await changeEntry(e, ['approved'], { nocfoVoucherId }, t).catch(async (error: unknown) => {
    // Reset or paid by hand while NoCFO was being asked: the voucher belongs to nothing
    await removeVoucher(nocfoVoucherId)
    throw error
  })
}

export const approveEntriesAction = actionClient
  .inputSchema(ApproveEntriesSchema)
  .use(isAuthorizedMiddleware)
  .action(async ({ parsedInput }) => {
    const { ids, date, approvalNote, locale } = parsedInput
    await forEachEntry(ids, locale, async (e, _voucherId, t) => {
      const approval = { status: 'approved' as const, approvalDate: date, approvalNote }
      // Approved first, so that of two admins approving at once only one books a voucher
      await changeEntry(e, ['submitted'], { ...approval, nocfoSyncError: null }, t)
      if (nocfoEnabled()) {
        await book({ ...e, ...approval }, t)
      }
    })

    return { success: true }
  })
