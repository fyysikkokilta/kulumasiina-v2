'use server'

import { eq } from 'drizzle-orm'
import { z } from 'zod'

import { db } from '@/db'
import { item, mileage } from '@/db/schema'
import { nocfoEnabled } from '@/lib/nocfo'
import { pushEntry } from '@/lib/nocfo-send'
import { isAuthorizedMiddleware } from './isAuthorized'
import { forEachEntry, localeSchema } from './nocfoAction'
import { actionClient, ActionError } from './safeActionClient'

const BookkeepingAccountSchema = z.object({
  id: z.uuid(),
  account: z
    .string()
    .max(4)
    .regex(/^[0-9]{0,4}$/, 'Account must be 0-4 digits'),
  isMileage: z.boolean(),
  locale: localeSchema
})

export const updateBookkeepingAccountAction = actionClient
  .inputSchema(BookkeepingAccountSchema)
  .use(isAuthorizedMiddleware)
  .action(async ({ parsedInput }) => {
    const { id, account, isMileage } = parsedInput
    const [row] = isMileage
      ? await db.select({ entryId: mileage.entryId }).from(mileage).where(eq(mileage.id, id))
      : await db.select({ entryId: item.entryId }).from(item).where(eq(item.id, id))

    await forEachEntry(row ? [row.entryId] : [], parsedInput.locale, async (e, voucherId, t) => {
      if (voucherId !== null && e.status === 'paid') {
        throw new ActionError(t('locked_paid'))
      }
      await (isMileage
        ? db.update(mileage).set({ account }).where(eq(mileage.id, id))
        : db.update(item).set({ account }).where(eq(item.id, id)))
      // The voucher books the row to this account
      if (nocfoEnabled()) {
        await pushEntry(e.id)
      }
    })

    return { success: true }
  })
