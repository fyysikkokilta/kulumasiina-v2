import type { EntryWithItemsAndMileages } from '@/db/types'
import { env } from '@/lib/env'
import { toCents } from '@/lib/nocfo-vouchers'
import { rateOf } from '@/utils/entry-total-utils'

// An earnings payment report file for the upload service of the Finnish Incomes Register
// (tulorekisteri). Structure from the register's WageReportsToIR schema; the code values
// are from its code lists.

const NAMESPACE = 'http://www.tulorekisteri.fi/2017/1/WageReportsToIR'
const EARNINGS_PAYMENT_REPORTS = 100
// The whole file is rejected if one report is wrong, so a file is never half in
const REJECT_WHOLE_FILE = 2
const BUSINESS_ID = 1
const PERSONAL_IDENTITY_CODE = 2
const NEW_REPORT = 1
// The tax-exempt kilometre allowance: the only income type this file reports
const TAX_EXEMPT_KM_ALLOWANCE = 311
const CENTS_IN_EURO = 100

export type IncomesRegisterPayer = {
  businessId: string
  contactName: string
  contactPhone: string
  contactEmail?: string
}

export type KmAllowanceReport = {
  /** Identifies the report among all reports of the payer */
  reportId: string
  govId: string
  kilometers: number
  amountCents: number
}

/** The payer details from the env, or null when the export is not set up */
export function incomesRegisterPayer(): IncomesRegisterPayer | null {
  const businessId = env.INCOMES_REGISTER_PAYER_ID
  const contactName = env.INCOMES_REGISTER_CONTACT_NAME
  const contactPhone = env.INCOMES_REGISTER_CONTACT_PHONE
  if (!businessId || !contactName || !contactPhone) {
    return null
  }
  return {
    businessId,
    contactName,
    contactPhone,
    contactEmail: env.INCOMES_REGISTER_CONTACT_EMAIL
  }
}

/** The mileages of an entry as one report. `currentRate` prices a mileage without a saved rate. */
export function kmAllowanceReport(
  entry: EntryWithItemsAndMileages,
  govId: string,
  currentRate: number
): KmAllowanceReport {
  return {
    // The entry id: the register refuses a second report with the same reference,
    // so an entry cannot be reported twice by accident
    reportId: entry.id,
    govId,
    kilometers: Math.round(entry.mileages.reduce((sum, m) => sum + m.distance, 0)),
    amountCents: entry.mileages.reduce(
      (sum, m) => sum + toCents(m.distance * rateOf(m, currentRate)),
      0
    )
  }
}

const escape = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

type Node = string | number | undefined
const el = (name: string, ...children: Array<Node>) =>
  `<${name}>${children.filter((child) => child !== undefined).join('')}</${name}>`
const text = (name: string, value: string | number) => el(name, escape(String(value)))
const id = (name: string, type: number, code: string) =>
  el(name, text('Type', type), text('Code', code))

function report(r: KmAllowanceReport): string {
  return el(
    'Report',
    el('ReportData', text('ActionCode', NEW_REPORT), text('ReportId', r.reportId)),
    el('IncomeEarner', el('IncomeEarnerIds', id('Id', PERSONAL_IDENTITY_CODE, r.govId))),
    el(
      'Transactions',
      el(
        'Transaction',
        el(
          'TransactionBasic',
          text('TransactionCode', TAX_EXEMPT_KM_ALLOWANCE),
          text('Amount', (r.amountCents / CENTS_IN_EURO).toFixed(2))
        ),
        el('KmAllowance', text('Kilometers', r.kilometers))
      )
    )
  )
}

/**
 * The file for payments made on one day (`YYYY-MM-DD`): a file has a single payment
 * date, so other days need files of their own.
 */
export function wageReportsXml(
  payer: IncomesRegisterPayer,
  paymentDate: string,
  reports: Array<KmAllowanceReport>,
  now: Date
): string {
  const delivery = el(
    'DeliveryData',
    text('Timestamp', now.toISOString()),
    text('Source', 'Kulumasiina'),
    text('DeliveryDataType', EARNINGS_PAYMENT_REPORTS),
    text('DeliveryId', `kulumasiina-${paymentDate}-${now.getTime()}`),
    text('FaultyControl', REJECT_WHOLE_FILE),
    text('ProductionEnvironment', 'true'),
    id('DeliveryDataOwner', BUSINESS_ID, payer.businessId),
    id('DeliveryDataCreator', BUSINESS_ID, payer.businessId),
    id('DeliveryDataSender', BUSINESS_ID, payer.businessId),
    // A one-off reimbursement has no pay period, so the period is the payment day
    el(
      'PaymentPeriod',
      text('PaymentDate', paymentDate),
      text('StartDate', paymentDate),
      text('EndDate', paymentDate)
    ),
    el(
      'ContactPersons',
      el(
        'ContactPerson',
        text('Name', payer.contactName),
        text('Telephone', payer.contactPhone),
        payer.contactEmail ? text('Email', payer.contactEmail) : undefined
      )
    ),
    el('Payer', el('PayerIds', id('Id', BUSINESS_ID, payer.businessId))),
    el('Reports', ...reports.map((r) => report(r)))
  )
  return `<?xml version="1.0" encoding="UTF-8"?>\n<wrtir:WageReportsRequestToIR xmlns:wrtir="${NAMESPACE}">${delivery}</wrtir:WageReportsRequestToIR>\n`
}
