'use server'

import { updateTag } from 'next/cache'
import { z } from 'zod'

import { nocfoEnabled } from '@/lib/nocfo'
import { pushEntry } from '@/lib/nocfo-send'
import { syncFromNocfo } from '@/lib/nocfo-sync'
import { isAuthorizedMiddleware } from './isAuthorized'
import { forEachEntry, inNocfo, localeSchema } from './nocfoAction'
import { actionClient, ActionError } from './safeActionClient'

/** Fetches which vouchers are paid in NoCFO, for when a webhook was missed */
export const syncNocfoAction = actionClient
  .inputSchema(z.object({ locale: localeSchema }))
  .use(isAuthorizedMiddleware)
  .action(async ({ parsedInput }) => {
    await inNocfo(parsedInput.locale, async (t) => {
      if (!nocfoEnabled()) {
        throw new ActionError(t('not_configured'))
      }
      await syncFromNocfo()
    })
    return { success: true }
  })

/**
 * The sync that runs when the admin page opens. The table is only refreshed when an
 * entry changed, so an admin who has started working is not interrupted.
 */
export const syncNocfoOnOpenAction = actionClient.use(isAuthorizedMiddleware).action(async () => {
  if (!nocfoEnabled()) {
    return { changed: 0 }
  }
  const changed = await syncFromNocfo()
  if (changed > 0) {
    updateTag('admin-entries')
  }
  return { changed }
})

/** Sends approved entries to NoCFO again, after a failed send */
export const sendToNocfoAction = actionClient
  .inputSchema(z.object({ ids: z.array(z.uuid()), locale: localeSchema }))
  .use(isAuthorizedMiddleware)
  .action(async ({ parsedInput }) => {
    const failures: Array<string> = []
    await forEachEntry(parsedInput.ids, parsedInput.locale, async (e, _voucherId, t) => {
      if (!nocfoEnabled()) {
        throw new ActionError(t('not_configured'))
      }
      const failure = await pushEntry(e.id)
      if (failure !== null) {
        failures.push(`${e.title}: ${failure}`)
      }
    })
    if (failures.length > 0) {
      throw new ActionError(failures.join('; '))
    }
    return { success: true }
  })
