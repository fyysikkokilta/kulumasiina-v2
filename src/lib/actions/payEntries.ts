'use server'

import { z } from 'zod'

import { isAuthorizedMiddleware } from './isAuthorized'
import { changeEntry, forEachEntry, localeSchema } from './nocfoAction'
import { actionClient, ActionError } from './safeActionClient'

const PayEntriesSchema = z.object({
  ids: z.array(z.uuid()),
  date: z.date(),
  locale: localeSchema
})

export const payEntriesAction = actionClient
  .inputSchema(PayEntriesSchema)
  .use(isAuthorizedMiddleware)
  .action(async ({ parsedInput }) => {
    const paidDate = new Date(parsedInput.date)

    await forEachEntry(parsedInput.ids, parsedInput.locale, async (e, voucherId, t) => {
      // An entry with a voucher turns paid when its payment is linked in NoCFO
      if (voucherId !== null) {
        throw new ActionError(t('paid_in_nocfo', { title: e.title }))
      }
      await changeEntry(e, ['approved'], { status: 'paid', paidDate }, t)
    })

    return { success: true }
  })
