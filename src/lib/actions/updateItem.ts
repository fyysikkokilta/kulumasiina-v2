'use server'

import { eq } from 'drizzle-orm'
import { z } from 'zod'

import { db } from '@/db'
import { attachment, item } from '@/db/schema'
import { nocfoEnabled } from '@/lib/nocfo'
import { pushEntry } from '@/lib/nocfo-send'
import { isAuthorizedMiddleware } from './isAuthorized'
import { forEachEntry, localeSchema } from './nocfoAction'
import { actionClient, ActionError } from './safeActionClient'

const ItemUpdateSchema = z.object({
  id: z.uuid(),
  locale: localeSchema,
  description: z.string().min(1).max(500),
  date: z.date(),
  account: z
    .string()
    .max(4)
    .regex(/^[0-9]{0,4}$/, 'Account must be 0-4 digits')
    .nullish(),
  attachments: z
    .array(
      z.object({
        fileId: z.uuid(),
        filename: z.string().min(1).max(255),
        value: z
          .number()
          .nullish()
          .refine((val) => !val || val > 0),
        isNotReceipt: z.boolean()
      })
    )
    .max(20, 'Maximum 20 attachments per item')
})

export const updateItemAction = actionClient
  .inputSchema(ItemUpdateSchema)
  .use(isAuthorizedMiddleware)
  .action(async ({ parsedInput }) => {
    const { id, description, date, account, attachments: attachmentUpdates } = parsedInput
    const [row] = await db.select({ entryId: item.entryId }).from(item).where(eq(item.id, id))
    const save = () =>
      db.transaction(async (tx) => {
        await tx.update(item).set({ description, date, account }).where(eq(item.id, id))
        await tx.delete(attachment).where(eq(attachment.itemId, id))
        await tx.insert(attachment).values(
          attachmentUpdates.map(({ fileId, filename, value, isNotReceipt }) => ({
            itemId: id,
            fileId,
            filename,
            value,
            isNotReceipt
          }))
        )
      })

    await forEachEntry(row ? [row.entryId] : [], parsedInput.locale, async (e, voucherId, t) => {
      // A paid voucher is settled in the books, so the entry may not drift away from it
      if (voucherId !== null && e.status === 'paid') {
        throw new ActionError(t('locked_paid'))
      }
      await save()
      if (nocfoEnabled()) {
        await pushEntry(e.id)
      }
    })

    return { success: true }
  })
