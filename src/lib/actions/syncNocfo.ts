'use server'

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
