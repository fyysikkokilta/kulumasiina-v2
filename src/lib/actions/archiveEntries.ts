'use server'

import { z } from 'zod'

import { isAuthorizedMiddleware } from './isAuthorized'
import { changeEntry, forEachEntry, localeSchema } from './nocfoAction'
import { actionClient } from './safeActionClient'

const ArchiveEntriesSchema = z.object({
  ids: z.array(z.uuid()),
  locale: localeSchema
})

export const archiveEntriesAction = actionClient
  .inputSchema(ArchiveEntriesSchema)
  .use(isAuthorizedMiddleware)
  .action(async ({ parsedInput }) => {
    await forEachEntry(parsedInput.ids, parsedInput.locale, (e, _voucherId, t) =>
      changeEntry(e, ['paid', 'denied'], { archived: true }, t)
    )

    return { success: true }
  })
