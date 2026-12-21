'use server'

import { getTranslations } from 'next-intl/server'
import { z } from 'zod'

import { getSettings } from '@/data/getSettings'
import { db } from '@/db'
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
    return {
      files: [...byDay].map(([day, reports]) => ({
        filename: `tulorekisteri-${day}.xml`,
        xml: wageReportsXml(payer, day, reports, now)
      }))
    }
  })
