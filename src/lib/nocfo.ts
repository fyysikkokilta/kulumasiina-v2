import { z } from 'zod'

import { env } from '@/lib/env'

export class NocfoError extends Error {
  status: number
  body: string

  constructor(status: number, body: string) {
    super(`NoCFO request failed with status ${status}`)
    this.name = 'NocfoError'
    this.status = status
    this.body = body
  }
}

const NOT_FOUND = 404
const TIMEOUT_MS = 30_000
// Reads are quick; people wait for them
const READ_TIMEOUT_MS = 10_000
// Every page, also the public form, waits for the settings
const SETTINGS_TIMEOUT_MS = 5000
const PAGE_SIZE = 200
// VAT code 3 is "tax-free": a reimbursement is booked at the gross amount of the receipts
const VAT_CODE_TAX_FREE = 3
const CAR_RATE = 'CAR'
const CENTS_IN_EURO = 100

// Responses are parsed against a schema: NoCFO is an external API and its data is not trusted
const idSchema = z.object({ id: z.number() })
const page = <T extends z.ZodType>(row: T) =>
  z.object({ results: z.array(row), next: z.unknown().nullish() })
const accountSchema = z.object({
  id: z.number(),
  number: z.string(),
  name: z.string(),
  type: z.string(),
  is_shown: z.boolean()
})
const contactSchema = z.object({ id: z.number(), name: z.string(), type: z.string() })
const pairSchema = z.object({
  invoice_total: z.number().nullish(),
  payment_total: z.number().nullish()
})
const voucherSchema = z.object({
  id: z.number(),
  attachment_ids: z.array(z.number()).default([]),
  relations: z
    .array(z.object({ related_document_summary: z.object({ date: z.iso.date() }).nullish() }))
    .default([]),
  relation_network_signals: z.object({ ACCRUAL_PAIR: pairSchema.nullish() }).nullish()
})
const ratesSchema = z.object({
  rates: z.array(z.object({ rate_type: z.string(), applied_amount: z.coerce.number() }))
})
const businessSchema = z.object({ account_payables: z.number().nullable() })

export type NocfoAccount = z.infer<typeof accountSchema>
export type NocfoVoucher = {
  id: number
  attachmentIds: Array<number>
  /** The linked payments cover what the voucher owes */
  paid: boolean
  /** Date of the latest linked payment */
  paidDate: string | null
}
export type NewNocfoVoucher = {
  date: string
  description: string
  contactId: number
  attachmentIds: Array<number>
  /** The accounts payable account that the total is credited to */
  payablesAccountId: number
  rows: Array<{ accountId: number; description: string; amountCents: number }>
}

/** The integration is on once a token and a business are configured */
export const nocfoEnabled = () => Boolean(env.NOCFO_API_TOKEN && env.NOCFO_BUSINESS_SLUG)

/**
 * The voucher list of NoCFO's web app; `?id=` opens a voucher in it. Not in NoCFO's docs:
 * it follows how the app builds its own links.
 */
export const nocfoDocumentsUrl = () =>
  nocfoEnabled()
    ? `${new URL(env.NOCFO_API_URL).origin.replace('//api', '//app')}/${env.NOCFO_BUSINESS_SLUG}/documents`
    : null

async function send(path: string, init: RequestInit = {}, timeout = TIMEOUT_MS): Promise<Response> {
  if (!env.NOCFO_API_TOKEN || !env.NOCFO_BUSINESS_SLUG) {
    throw new Error('NoCFO is not configured')
  }
  const base = env.NOCFO_API_URL.replace(/\/+$/, '')
  const url = `${base}/v1/business/${encodeURIComponent(env.NOCFO_BUSINESS_SLUG)}/${path}`
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Token ${env.NOCFO_API_TOKEN}`)
  const res = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(timeout) })
  if (!res.ok) {
    throw new NocfoError(res.status, await res.text())
  }
  return res
}

const get = async <T extends z.ZodType>(path: string, schema: T, timeout = READ_TIMEOUT_MS) =>
  schema.parse(await (await send(path, {}, timeout)).json())

const post = async (path: string, body: object) =>
  idSchema.parse(
    await (
      await send(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
    ).json()
  ).id

const remove = async (path: string) => {
  await send(path, { method: 'DELETE' })
}

const isNotFound = (error: unknown) => error instanceof NocfoError && error.status === NOT_FOUND

/** Every account NoCFO shows in its own account pickers */
export async function listAccounts(): Promise<Array<NocfoAccount>> {
  const all: Array<NocfoAccount> = []
  for (let pageNo = 1; ; pageNo += 1) {
    const { results, next } = await get(
      `account/?is_shown=true&page_size=${PAGE_SIZE}&page=${pageNo}`,
      page(accountSchema),
      SETTINGS_TIMEOUT_MS
    )
    all.push(...results)
    if (!next || results.length === 0) {
      return all
    }
  }
}

/** The account with exactly this number, or null */
export async function findAccount(number: string): Promise<NocfoAccount | null> {
  const { results } = await get(
    `account/?number=${encodeURIComponent(number)}`,
    page(accountSchema)
  )
  return results.find((account) => account.number === number) ?? null
}

/** The account NoCFO books unpaid purchases to, or null when the business has none set */
export async function payablesAccountId(): Promise<number | null> {
  return (await get('', businessSchema)).account_payables
}

/** Euros per kilometre for a car today: the company's own rate, else the tax-free one */
export async function carMileageRate(): Promise<number> {
  const { rates } = await get('expense_claims/rates/', ratesSchema, SETTINGS_TIMEOUT_MS)
  const car = rates.find((rate) => rate.rate_type === CAR_RATE)
  if (!car) {
    throw new Error('NoCFO has no car mileage rate')
  }
  return car.applied_amount
}

/** The id of the person contact with exactly this name, created when there is none */
export async function contactIdFor(name: string): Promise<number> {
  const { results } = await get(`contacts/?search=${encodeURIComponent(name)}`, page(contactSchema))
  const existing = results.find((contact) => contact.name === name && contact.type === 'PERSON')
  return existing?.id ?? post('contacts/', { name, type: 'PERSON' })
}

export async function uploadFile(file: {
  name: string
  type: string
  data: Uint8Array
}): Promise<number> {
  return post('file_upload/', {
    name: file.name,
    type: file.type,
    file: Buffer.from(file.data).toString('base64')
  })
}

export async function deleteFile(fileId: number): Promise<void> {
  await remove(`files/${fileId}/`).catch((error: unknown) => {
    if (!isNotFound(error)) {
      throw error
    }
  })
}

/**
 * Books a purchase on credit: each row is a debit on its expense account and the total
 * is a credit on accounts payable. NoCFO then offers to link the bank payment to it.
 */
export async function createVoucher(voucher: NewNocfoVoucher): Promise<number> {
  return post('document/', {
    date: voucher.date,
    description: voucher.description,
    contact_id: voucher.contactId,
    attachment_ids: voucher.attachmentIds,
    blueprint: {
      credit_account_id: voucher.payablesAccountId,
      debet_entries: voucher.rows.map((row) => ({
        account_id: row.accountId,
        description: row.description,
        // In euros: NoCFO's API docs say cents, but its books and web app read this as euros
        amount: row.amountCents / CENTS_IN_EURO,
        vat_code: VAT_CODE_TAX_FREE,
        vat_rate: 0
      }))
    }
  })
}

export async function getVoucher(voucherId: number): Promise<NocfoVoucher | null> {
  try {
    const voucher = await get(`document/${voucherId}/`, voucherSchema)
    const pair = voucher.relation_network_signals?.ACCRUAL_PAIR
    const owed = pair?.invoice_total ?? null
    const dates = voucher.relations
      .flatMap((relation) => relation.related_document_summary?.date ?? [])
      .toSorted()
    return {
      id: voucher.id,
      attachmentIds: voucher.attachment_ids,
      paid: owed !== null && owed > 0 && (pair?.payment_total ?? 0) >= owed,
      paidDate: dates.at(-1) ?? null
    }
  } catch (error) {
    if (isNotFound(error)) {
      return null
    }
    throw error
  }
}

const suggestionsSchema = z.array(
  z.object({ related_document: z.number(), role: z.string(), type: z.string(), score: z.number() })
)

/**
 * Links the payment NoCFO suggests for the voucher, when it is sure and the only one:
 * same contact, same amount, close in date. Returns whether a link was made.
 */
export async function linkSuggestedPayment(voucherId: number): Promise<boolean> {
  // ponytail: two equal claims of one person can swap payments; both end up paid
  // once both payments exist. Match on the reference number if that ever matters.
  const suggestions = await get(`document/${voucherId}/relation/suggestions/`, suggestionsSchema)
  const [only] = suggestions
  if (suggestions.length !== 1 || only.score < 1 || only.type !== 'ACCRUAL_PAIR') {
    return false
  }
  await post(`document/${voucherId}/relation/`, {
    related_document: only.related_document,
    role: only.role,
    type: only.type
  })
  return true
}

/** Replaces the files of a voucher. NoCFO allows this on a paid voucher too. */
export async function setVoucherFiles(
  voucherId: number,
  attachmentIds: Array<number>
): Promise<void> {
  await send(`document/${voucherId}/`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ attachment_ids: attachmentIds })
  })
}

/**
 * Ids of the vouchers whose description ends with the marker. NoCFO's search is loose,
 * and the ids are used to delete vouchers, so each hit is checked here again.
 */
export async function searchVoucherIds(marker: string): Promise<Array<number>> {
  const { results } = await get(
    `document/?search=${encodeURIComponent(marker)}`,
    page(z.object({ id: z.number(), description: z.string().nullish() }))
  )
  return results
    .filter((voucher) => voucher.description?.endsWith(marker))
    .map((voucher) => voucher.id)
}

export async function deleteVoucher(voucherId: number): Promise<void> {
  await remove(`document/${voucherId}/`)
}
