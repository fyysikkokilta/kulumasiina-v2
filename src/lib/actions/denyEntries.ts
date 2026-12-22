'use server'

import { z } from 'zod'

import { isAuthorizedMiddleware } from './isAuthorized'
import { changeEntry, forEachEntry, localeSchema } from './nocfoAction'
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

    await forEachEntry(parsedInput.ids, parsedInput.locale, (e, _voucherId, t) =>
      changeEntry(e, ['submitted'], { status: 'denied', rejectionDate: now }, t)
    )

    return { success: true }
  })
