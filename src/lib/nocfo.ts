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
const DEPARTURE_PLACEHOLDER = '-'

const idSchema = z.object({ id: z.number() })
const listOf = <T extends z.ZodType>(item: T) => z.object({ results: z.array(item) })

const claimSchema = idSchema.extend({
  status: z.enum(['DRAFT', 'AWAITING_APPROVAL', 'APPROVED', 'PAID']),
  total_amount: z.number(),
  payee_iban: z.string(),
  lines: z.array(
    idSchema.extend({
      kind: z.string(),
      amount: z.number(),
      expense_id: z.number().nullable()
    })
  )
})

export type NocfoClaim = z.infer<typeof claimSchema>
export type NocfoFile = { name: string; type: string; data: Buffer }

async function send(path: string, init: RequestInit = {}): Promise<Response> {
  const base = env.NOCFO_API_URL.replace(/\/+$/, '')
  const url = `${base}/v1/business/${encodeURIComponent(env.NOCFO_BUSINESS_SLUG)}/${path}`
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Token ${env.NOCFO_API_TOKEN}`)
  const res = await fetch(url, { ...init, headers })
  if (!res.ok) {
    throw new NocfoError(res.status, await res.text())
  }
  return res
}

// Responses are parsed against a schema: NoCFO is an external API and its data is not trusted
async function request<T extends z.ZodType>(
  path: string,
  schema: T,
  init: RequestInit = {}
): Promise<z.infer<T>> {
  const res = await send(path, init)
  return schema.parse(await res.json())
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body)
})

const claimPath = (claimId: number, rest = '') => `expense_claims/${claimId}/${rest}`

function fileForm(file: NocfoFile, fields: Record<string, string> = {}): FormData {
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(file.data)], { type: file.type }), file.name)
  for (const [key, value] of Object.entries(fields)) {
    form.append(key, value)
  }
  return form
}

export async function findAccountId(number: string): Promise<number | null> {
  const data = await request(`account/?number=${encodeURIComponent(number)}`, listOf(idSchema))
  return data.results[0]?.id ?? null
}

/**
 * NoCFO pays a claim to the API token owner's saved payee details: there is no
 * payee on the claim itself. Submitting a claim copies these details onto it.
 */
export async function savePayeeProfile(payee: { name: string; iban: string }): Promise<void> {
  // NoCFO wants the home address key but accepts it empty; Kulumasiina does not collect one
  await send(
    'expense_claims/profile/',
    json('PUT', { name: payee.name, iban: payee.iban, home_address: '' })
  )
}

/** Without a name and IBAN in the profile NoCFO refuses to submit a claim */
export async function clearPayeeProfile(): Promise<void> {
  await savePayeeProfile({ name: '', iban: '' })
}

export async function createClaim(): Promise<number> {
  const claim = await request('expense_claims/', idSchema, { method: 'POST' })
  return claim.id
}

export async function getClaim(claimId: number): Promise<NocfoClaim | null> {
  try {
    return await request(claimPath(claimId), claimSchema)
  } catch (error) {
    if (error instanceof NocfoError && error.status === NOT_FOUND) {
      return null
    }
    throw error
  }
}

export async function updateClaim(
  claimId: number,
  fields: { name: string; messageToApprover: string }
): Promise<void> {
  await send(
    claimPath(claimId),
    json('PATCH', { name: fields.name, message_to_approver: fields.messageToApprover })
  )
}

/** Only a draft can be deleted */
export async function deleteClaim(claimId: number): Promise<void> {
  await send(claimPath(claimId), { method: 'DELETE' })
}

export async function addExpense(
  claimId: number,
  expense: { merchant: string; description: string; purchaseDate: string; amountCents: number },
  receipt: NocfoFile
): Promise<number> {
  const amount = expense.amountCents / 100
  const form = fileForm(receipt, {
    merchant: expense.merchant,
    description: expense.description,
    purchase_date: expense.purchaseDate,
    amount: amount.toFixed(2),
    vat_rows: JSON.stringify([{ vat_rate: '0', gross_amount: amount }])
  })
  const created = await request(claimPath(claimId, 'expenses/'), idSchema, {
    method: 'POST',
    body: form
  })
  return created.id
}

/** NoCFO appends the file to the expense's receipt as more pages */
export async function addExpensePage(
  claimId: number,
  expenseId: number,
  page: NocfoFile
): Promise<void> {
  await send(claimPath(claimId, `expenses/${expenseId}/pages/`), {
    method: 'POST',
    body: fileForm(page)
  })
}

export async function addTrip(
  claimId: number,
  trip: { description: string; startAt: string; endAt: string }
): Promise<number> {
  const created = await request(
    claimPath(claimId, 'trips/'),
    idSchema,
    json('POST', {
      description: trip.description,
      start_at: trip.startAt,
      end_at: trip.endAt,
      // Key from expense_claims/per_diem_destinations/; no per diem is claimed
      destination: 'domestic',
      auto_per_diem: false
    })
  )
  return created.id
}

/** Returns the rate NoCFO applied: it computes the mileage amount itself */
export async function addLeg(
  claimId: number,
  tripId: number,
  leg: { route: string; description: string; departureAt: string; arrivalAt: string; km: string }
): Promise<number> {
  const created = await request(
    claimPath(claimId, `trips/${tripId}/legs/`),
    z.object({ rate_per_km: z.coerce.number() }),
    json('POST', {
      // Kulumasiina has the whole route as one text. NoCFO needs a departure too, and
      // would otherwise take the home address from the payee profile, which is empty.
      departure_address: DEPARTURE_PLACEHOLDER,
      destination_address: leg.route,
      description: leg.description,
      departure_at: leg.departureAt,
      arrival_at: leg.arrivalAt,
      vehicle: 'CAR',
      distance_km: leg.km,
      distance_source: 'MANUAL'
    })
  )
  return created.rate_per_km
}

/** The claim's lines exist only once it is submitted */
export async function submitClaim(claimId: number): Promise<NocfoClaim> {
  return request(claimPath(claimId, 'submit/'), claimSchema, { method: 'POST' })
}

export async function setLineAccount(
  claimId: number,
  accountId: number,
  lineIds: Array<number>
): Promise<void> {
  await send(
    claimPath(claimId, 'lines/'),
    json('PATCH', { account_id: accountId, line_ids: lineIds })
  )
}

/** Creates the claim's purchase invoice in NoCFO */
export async function approveClaim(claimId: number, bookingDate: string): Promise<void> {
  await send(claimPath(claimId, 'approve/'), json('POST', { booking_date: bookingDate }))
}

/** Returns a submitted claim to a draft */
export async function rejectClaim(claimId: number, reason: string): Promise<void> {
  await send(claimPath(claimId, 'reject/'), json('POST', { reason }))
}
