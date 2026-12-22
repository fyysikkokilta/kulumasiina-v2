'use server'

import { eq } from 'drizzle-orm'
import { z } from 'zod'

import { db } from '@/db'
import { mileage } from '@/db/schema'
import { nocfoEnabled } from '@/lib/nocfo'
import { pushEntry } from '@/lib/nocfo-send'
import { isAuthorizedMiddleware } from './isAuthorized'
import { forEachEntry, localeSchema, requireEditable } from './nocfoAction'
import { actionClient } from './safeActionClient'

const MileageUpdateSchema = z.object({
  id: z.uuid(),
  locale: localeSchema,
  description: z.string().min(1).max(500),
  date: z.date(),
  route: z.string().min(1).max(500),
  distance: z.number().refine((val) => val > 0),
  plateNo: z
    .string()
    .min(1)
    .max(12)
    .regex(/^[A-Za-zÅÄÖåäö0-9-]*$/, 'Invalid plate number format')
    .transform((val) => val.toUpperCase()),
  account: z
    .string()
    .max(4)
    .regex(/^[0-9]{0,4}$/, 'Account must be 0-4 digits')
    .nullish()
})

export const updateMileageAction = actionClient
  .inputSchema(MileageUpdateSchema)
  .use(isAuthorizedMiddleware)
  .action(async ({ parsedInput }) => {
    const { id, description, date, route, distance, plateNo, account } = parsedInput
    const [row] = await db
      .select({ entryId: mileage.entryId })
      .from(mileage)
      .where(eq(mileage.id, id))

    await forEachEntry(row ? [row.entryId] : [], parsedInput.locale, async (e, voucherId, t) => {
      await requireEditable(e, voucherId, t)
      await db
        .update(mileage)
        .set({ description, date, route, distance, plateNo, account })
        .where(eq(mileage.id, id))
      if (nocfoEnabled()) {
        await pushEntry(e.id)
      }
    })

    return { success: true }
  })
