'use server'

import { and, eq } from 'drizzle-orm'
import { z } from 'zod'

import { db } from '@/db'
import { entry } from '@/db/schema'
import { isAuthorizedMiddleware } from './isAuthorized'
import { forEachEntry, localeSchema } from './nocfoAction'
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
      await db
        .update(entry)
        .set({ status: 'paid', paidDate })
        .where(and(eq(entry.id, e.id), eq(entry.status, 'approved')))
    })

    return { success: true }
  })
