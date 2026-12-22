'use server'

import { z } from 'zod'

import { nocfoEnabled } from '@/lib/nocfo'
import { removeLostVouchers, removeVoucher } from '@/lib/nocfo-send'
import { isAuthorizedMiddleware } from './isAuthorized'
import { changeEntry, forEachEntry, localeSchema, requireStatus } from './nocfoAction'
import { actionClient } from './safeActionClient'

const ChangeStatusSchema = z.object({
  ids: z.array(z.uuid()),
  locale: localeSchema
})

const RESETTABLE = ['approved' as const, 'paid' as const, 'denied' as const]

export const resetEntriesAction = actionClient
  .inputSchema(ChangeStatusSchema)
  .use(isAuthorizedMiddleware)
  .action(async ({ parsedInput }) => {
    await forEachEntry(parsedInput.ids, parsedInput.locale, async (e, voucherId, t) => {
      // Checked before the voucher is removed, and again by the change itself
      requireStatus(e, RESETTABLE, t)
      // Only an approved entry has a voucher. A paid one must have its payment unlinked in NoCFO first.
      if (voucherId !== null) {
        await removeVoucher(voucherId)
      }
      // After a failed send there may be one the entry does not know of
      if (nocfoEnabled() && e.nocfoSyncError !== null) {
        await removeLostVouchers(e.id)
      }
      await changeEntry(
        e,
        RESETTABLE,
        {
          status: 'submitted',
          approvalDate: null,
          approvalNote: null,
          paidDate: null,
          rejectionDate: null,
          rejectionNote: null,
          nocfoVoucherId: null,
          nocfoSyncError: null
        },
        t
      )
    })

    return { success: true }
  })
