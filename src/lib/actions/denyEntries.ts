'use server'

import { z } from 'zod'

import { nocfoEnabled } from '@/lib/nocfo'
import { removeLostVouchers } from '@/lib/nocfo-send'
import { isAuthorizedMiddleware } from './isAuthorized'
import { changeEntry, forEachEntry, localeSchema, requireStatus } from './nocfoAction'
import { actionClient } from './safeActionClient'

const ChangeStatusSchema = z.object({
  ids: z.array(z.uuid()),
  locale: localeSchema
})

export const denyEntriesAction = actionClient
  .inputSchema(ChangeStatusSchema)
  .use(isAuthorizedMiddleware)
  .action(async ({ parsedInput }) => {
    const now = new Date()

    await forEachEntry(parsedInput.ids, parsedInput.locale, async (e, _voucherId, t) => {
      requireStatus(e, ['submitted'], t)
      // An approval that failed midway may have left a voucher behind
      if (nocfoEnabled() && e.nocfoSyncError !== null) {
        await removeLostVouchers(e.id)
      }
      await changeEntry(
        e,
        ['submitted'],
        { status: 'denied', rejectionDate: now, nocfoSyncError: null },
        t
      )
    })

    return { success: true }
  })
