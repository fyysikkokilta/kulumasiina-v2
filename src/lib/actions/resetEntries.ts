'use server'

import { eq } from 'drizzle-orm'
import { z } from 'zod'

import { db } from '@/db'
import { entry } from '@/db/schema'
import { removeVoucher } from '@/lib/nocfo-send'
import { isAuthorizedMiddleware } from './isAuthorized'
import { forEachEntry, localeSchema } from './nocfoAction'
import { actionClient } from './safeActionClient'

const ChangeStatusSchema = z.object({
  ids: z.array(z.uuid()),
  locale: localeSchema
})

export const resetEntriesAction = actionClient
  .inputSchema(ChangeStatusSchema)
  .use(isAuthorizedMiddleware)
  .action(async ({ parsedInput }) => {
    await forEachEntry(parsedInput.ids, parsedInput.locale, async (e, voucherId) => {
      // Only an approved entry has a voucher. A paid one must have its payment unlinked in NoCFO first.
      if (voucherId !== null) {
        await removeVoucher(voucherId)
      }
      await db
        .update(entry)
        .set({
          status: 'submitted',
          approvalDate: null,
          approvalNote: null,
          paidDate: null,
          rejectionDate: null,
          nocfoVoucherId: null,
          nocfoSyncError: null
        })
        .where(eq(entry.id, e.id))
    })

    return { success: true }
  })
