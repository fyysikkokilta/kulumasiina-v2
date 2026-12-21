'use server'

import { eq } from 'drizzle-orm'
import { z } from 'zod'

import { db } from '@/db'
import { entry } from '@/db/schema'
import { nocfoEnabled } from '@/lib/nocfo'
import { sendVoucher } from '@/lib/nocfo-send'
import { isAuthorizedMiddleware } from './isAuthorized'
import { forEachEntry, localeSchema } from './nocfoAction'
import { actionClient } from './safeActionClient'

const ApproveEntriesSchema = z.object({
  ids: z.array(z.uuid()),
  date: z.date(),
  approvalNote: z.string().min(1).max(100),
  locale: localeSchema
})

export const approveEntriesAction = actionClient
  .inputSchema(ApproveEntriesSchema)
  .use(isAuthorizedMiddleware)
  .action(async ({ parsedInput }) => {
    const { ids, date, approvalNote, locale } = parsedInput
    await forEachEntry(ids, locale, async (e) => {
      const approved = { ...e, status: 'approved' as const, approvalDate: date, approvalNote }
      // An approved entry is booked in NoCFO as a purchase on credit, owed to the claimant
      const nocfoVoucherId = nocfoEnabled() ? await sendVoucher(approved) : e.nocfoVoucherId
      await db
        .update(entry)
        .set({
          status: 'approved',
          approvalDate: date,
          approvalNote,
          nocfoVoucherId,
          nocfoSyncError: null
        })
        .where(eq(entry.id, e.id))
    })

    return { success: true }
  })
