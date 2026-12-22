'use server'

import { and, eq, inArray, isNull } from 'drizzle-orm'
import { getTranslations } from 'next-intl/server'
import { updateTag } from 'next/cache'
import { z } from 'zod'

import { getSettings } from '@/data/getSettings'
import { db } from '@/db'
import { entry } from '@/db/schema'
import { incomesRegisterPayer, kmAllowanceReport, wageReportsXml } from '@/lib/incomes-register'
import type { KmAllowanceReport } from '@/lib/incomes-register'
import { isoDate } from '@/lib/nocfo-vouchers'
import { isAuthorizedMiddleware } from './isAuthorized'
import { localeSchema } from './nocfoAction'
import { actionClient, ActionError } from './safeActionClient'

/**
 * Builds the Incomes Register files for the mileages of the chosen paid entries:
 * one file per payment day, for uploading in the register's e-service.
 */
export const incomesRegisterReportAction = actionClient
  .inputSchema(z.object({ ids: z.array(z.uuid()).min(1), locale: localeSchema }))
  .use(isAuthorizedMiddleware)
  .action(async ({ parsedInput }) => {
    const t = await getTranslations({ locale: parsedInput.locale, namespace: 'IncomesRegister' })
    const payer = incomesRegisterPayer()
    if (!payer) {
      throw new ActionError(t('not_configured'))
    }
    const entries = await db.query.entry.findMany({
      where: { id: { in: parsedInput.ids } },
      with: { items: { with: { attachments: true } }, mileages: true }
    })
    const { mileageRate } = await getSettings()
    const byDay = new Map<string, Array<KmAllowanceReport>>()
    for (const e of entries) {
      if (e.incomesRegisterDate) {
        throw new ActionError(t('already_reported', { title: e.title }))
      }
      if (e.status !== 'paid' || !e.paidDate) {
        throw new ActionError(t('not_paid', { title: e.title }))
      }
      if (e.mileages.length === 0) {
        throw new ActionError(t('no_mileage', { title: e.title }))
      }
      if (!e.govId) {
        throw new ActionError(t('missing_gov_id', { title: e.title }))
      }
      const day = isoDate(e.paidDate)
      byDay.set(day, [...(byDay.get(day) ?? []), kmAllowanceReport(e, e.govId, mileageRate)])
    }
    const now = new Date()
    // Marked only if still unmarked: another admin may be making the same file
    await db.transaction(async (tx) => {
      const marked = await tx
        .update(entry)
        .set({ incomesRegisterDate: now })
        .where(and(inArray(entry.id, parsedInput.ids), isNull(entry.incomesRegisterDate)))
        .returning({ id: entry.id })
      if (marked.length !== entries.length) {
        throw new ActionError(t('changed'))
      }
    })
    updateTag('admin-entries')
    return {
      files: [...byDay].map(([day, reports]) => ({
        filename: `tulorekisteri-${day}.xml`,
        xml: wageReportsXml(payer, day, reports, now)
      }))
    }
  })

/** Lets an entry be put in a file again, such as when the register refused the first one */
export const clearIncomesRegisterMarkAction = actionClient
  .inputSchema(z.object({ id: z.uuid() }))
  .use(isAuthorizedMiddleware)
  .action(async ({ parsedInput }) => {
    await db.update(entry).set({ incomesRegisterDate: null }).where(eq(entry.id, parsedInput.id))
    updateTag('admin-entries')
    return { success: true }
  })
