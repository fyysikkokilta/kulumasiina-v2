import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { buffer } from 'node:stream/consumers'

import { z } from 'zod'

// An in-memory stand-in for the parts of NoCFO's expense claim API that the app uses.
// It mirrors the validation seen on NoCFO's test environment (api-tst.nocfo.io).

const jsonSchema = z.json()
type JsonBody = z.infer<typeof jsonSchema>
type Reply = { status: number; body: JsonBody }

type LoggedRequest = {
  method: string
  path: string
  headers: Record<string, string>
  body: JsonBody
}

const claimStatusSchema = z.enum(['DRAFT', 'AWAITING_APPROVAL', 'APPROVED', 'PAID'])
type ClaimStatus = z.infer<typeof claimStatusSchema>
type Line = {
  id: number
  kind: 'EXPENSE' | 'MILEAGE'
  amount: number
  expense_id: number | null
  account_id: number | null
}
type Claim = {
  id: number
  status: ClaimStatus
  name: string
  message_to_approver: string
  payee_name: string
  payee_iban: string
  booking_date: string | null
  expenses: Array<{ id: number; amount: number; pages: number }>
  trips: Array<{ id: number; legAmounts: Array<number> }>
  lines: Array<Line>
}

const ACCOUNTS = new Map([
  ['4205', 11],
  ['4300', 12]
])
const PREFIX = '/v1/business/'
const DEFAULT_CAR_RATE = 0.25
const MAX_NAME_LENGTH = 128
const MAX_TEXT_LENGTH = 256
const SUBMITTED_ROUTES = new Set(['PATCH lines/', 'POST approve/', 'POST reject/'])

const text = z.string().max(MAX_TEXT_LENGTH)
// Empty strings are accepted: that is how a profile is cleared
const profileSchema = z.object({
  name: z.string().max(MAX_NAME_LENGTH),
  iban: z.string(),
  home_address: z.string()
})
const claimPatchSchema = z.object({
  name: z.string().max(MAX_NAME_LENGTH).optional(),
  message_to_approver: z.string().optional()
})
const expenseSchema = z.object({
  file: z.object({ fileName: z.string() }),
  merchant: text,
  amount: z.coerce.number().positive(),
  purchase_date: z.iso.date()
})
const pageSchema = z.object({ file: z.object({ fileName: z.string() }) })
const tripSchema = z.object({
  description: text,
  start_at: z.iso.datetime(),
  end_at: z.iso.datetime(),
  destination: z.literal('domestic')
})
const legSchema = z
  .object({
    departure_address: z.string().min(1),
    destination_address: z.string().min(1),
    description: text,
    departure_at: z.iso.datetime(),
    arrival_at: z.iso.datetime(),
    vehicle: z.literal('CAR'),
    distance_km: z.coerce.number().positive()
  })
  .refine((leg) => leg.arrival_at > leg.departure_at, 'Arrival must be after departure')
const linesPatchSchema = z.object({
  account_id: z.number(),
  line_ids: z.array(z.number()).min(1)
})
const approveSchema = z.object({ booking_date: z.iso.date().nullable().optional() })
const rejectSchema = z.object({ reason: z.string().min(1) })

const reply = (status: number, body: JsonBody): Reply => ({ status, body })
const notFound = reply(404, { detail: 'Not found' })
const bad = (detail: string) => reply(400, { detail: [detail] })
const cents = (euros: number) => Math.round(euros * 100) / 100
const sum = (values: Array<number>) => cents(values.reduce((total, value) => total + value, 0))

async function parseBody(contentType: string | undefined, raw: Buffer): Promise<JsonBody> {
  if (raw.length === 0) {
    return null
  }
  if (contentType?.includes('application/json')) {
    return jsonSchema.parse(JSON.parse(raw.toString('utf8')))
  }
  const form = await new Response(new Uint8Array(raw), {
    headers: { 'Content-Type': contentType ?? '' }
  }).formData()
  return Object.fromEntries(
    [...form.entries()].map(([key, value]) => [
      key,
      typeof value === 'string' ? value : { fileName: value.name, fileType: value.type }
    ])
  )
}

const totalOf = (claim: Claim) =>
  sum([...claim.expenses.map((e) => e.amount), ...claim.trips.flatMap((t) => t.legAmounts)])

const detail = (claim: Claim) => ({ ...claim, total_amount: totalOf(claim) })

const isZodError = (error: unknown) =>
  typeof error === 'object' && error !== null && 'issues' in error

function createState() {
  let claims: Array<Claim> = []
  let requestLog: Array<LoggedRequest> = []
  let profile = { name: '', iban: '', home_address: '' }
  let carRate = DEFAULT_CAR_RATE
  let nextId = 1000
  let failNext: string | null = null

  const newId = () => nextId++
  const save = (claim: Claim) => {
    claims = [...claims.filter((c) => c.id !== claim.id), claim]
    return claim
  }
  const emptyClaim = (status: ClaimStatus): Claim => ({
    id: newId(),
    status,
    name: '',
    message_to_approver: '',
    payee_name: status === 'DRAFT' ? '' : profile.name,
    payee_iban: status === 'DRAFT' ? '' : profile.iban,
    booking_date: null,
    expenses: [],
    trips: [],
    lines: []
  })

  function control(method: string, path: string, url: URL): Reply {
    const route = `${method} ${path}`
    if (route === 'POST /__reset') {
      claims = []
      requestLog = []
      profile = { name: '', iban: '', home_address: '' }
      carRate = DEFAULT_CAR_RATE
      failNext = null
    } else if (route === 'POST /__clear-requests') {
      requestLog = []
    } else if (route === 'POST /__fail-next') {
      // The next request whose resource ends with this gets a 500
      failNext = url.searchParams.get('resource')
    } else if (route === 'POST /__rate') {
      carRate = Number(url.searchParams.get('value'))
    } else if (route === 'POST /__seed-claim') {
      const claim = save(emptyClaim(claimStatusSchema.parse(url.searchParams.get('status'))))
      return reply(201, { id: claim.id })
    } else if (route === 'GET /__requests') {
      return reply(200, requestLog)
    } else if (route === 'GET /__profile') {
      return reply(200, profile)
    } else if (route === 'GET /__claims') {
      return reply(200, claims.map(detail))
    } else {
      return notFound
    }
    return reply(200, { ok: true })
  }

  function submit(claim: Claim): Reply {
    if (claim.status !== 'DRAFT') {
      return bad('Only a draft can be submitted')
    }
    if (profile.name === '' || profile.iban === '') {
      return bad('Add a name and an IBAN to your own details before submitting')
    }
    if (totalOf(claim) === 0) {
      return bad('The amount to pay is 0.00')
    }
    const expenseLines = claim.expenses.map((e): Line => ({
      id: newId(),
      kind: 'EXPENSE',
      amount: e.amount,
      expense_id: e.id,
      account_id: null
    }))
    const mileageLines = claim.trips
      .flatMap((t) => t.legAmounts)
      .map((amount): Line => ({
        id: newId(),
        kind: 'MILEAGE',
        amount,
        expense_id: null,
        account_id: null
      }))
    return reply(
      200,
      detail(
        save({
          ...claim,
          status: 'AWAITING_APPROVAL',
          payee_name: profile.name,
          payee_iban: profile.iban,
          lines: [...expenseLines, ...mileageLines]
        })
      )
    )
  }

  function draftWrite(claim: Claim, route: string, body: JsonBody): Reply | null {
    if (route === 'PATCH ') {
      return reply(200, detail(save({ ...claim, ...claimPatchSchema.parse(body) })))
    }
    if (route === 'DELETE ') {
      claims = claims.filter((c) => c.id !== claim.id)
      return reply(204, null)
    }
    if (route === 'POST expenses/') {
      const expense = { id: newId(), amount: expenseSchema.parse(body).amount, pages: 1 }
      save({ ...claim, expenses: [...claim.expenses, expense] })
      return reply(201, { id: expense.id })
    }
    const pageOf = /^POST expenses\/(\d+)\/pages\/$/.exec(route)
    if (pageOf) {
      pageSchema.parse(body)
      const expenseId = Number(pageOf[1])
      const expenses = claim.expenses.map((e) =>
        e.id === expenseId ? { ...e, pages: e.pages + 1 } : e
      )
      save({ ...claim, expenses })
      return reply(200, { id: expenseId })
    }
    if (route === 'POST trips/') {
      tripSchema.parse(body)
      const trip = { id: newId(), legAmounts: [] }
      save({ ...claim, trips: [...claim.trips, trip] })
      return reply(201, { id: trip.id })
    }
    const legOf = /^POST trips\/(\d+)\/legs\/$/.exec(route)
    if (legOf) {
      const amount = cents(legSchema.parse(body).distance_km * carRate)
      const tripId = Number(legOf[1])
      const trips = claim.trips.map((t) =>
        t.id === tripId ? { ...t, legAmounts: [...t.legAmounts, amount] } : t
      )
      save({ ...claim, trips })
      return reply(201, { id: newId(), rate_per_km: String(carRate), amount })
    }
    if (route === 'POST submit/') {
      return submit(claim)
    }
    return null
  }

  function submittedWrite(claim: Claim, route: string, body: JsonBody): Reply | null {
    if (route === 'PATCH lines/') {
      const patch = linesPatchSchema.parse(body)
      const lines = claim.lines.map((line) =>
        patch.line_ids.includes(line.id) ? { ...line, account_id: patch.account_id } : line
      )
      return reply(200, detail(save({ ...claim, lines })))
    }
    if (route === 'POST approve/') {
      const booking_date = approveSchema.parse(body).booking_date ?? null
      return reply(200, detail(save({ ...claim, status: 'APPROVED', booking_date })))
    }
    if (route === 'POST reject/') {
      rejectSchema.parse(body)
      return reply(200, detail(save({ ...claim, status: 'DRAFT', lines: [] })))
    }
    return null
  }

  function claimRoute(claim: Claim, method: string, rest: string, body: JsonBody): Reply {
    const route = `${method} ${rest}`
    if (route === 'GET ') {
      return reply(200, detail(claim))
    }
    if (SUBMITTED_ROUTES.has(route)) {
      return claim.status === 'AWAITING_APPROVAL'
        ? (submittedWrite(claim, route, body) ?? notFound)
        : bad('Only a claim awaiting approval can be handled')
    }
    return claim.status === 'DRAFT'
      ? (draftWrite(claim, route, body) ?? notFound)
      : bad('Only a draft can be changed')
  }

  function business(method: string, resource: string, url: URL, body: JsonBody): Reply {
    if (failNext !== null && resource.endsWith(failNext)) {
      failNext = null
      return reply(500, { detail: 'Injected failure' })
    }
    const route = `${method} ${resource}`
    if (route === 'GET account/') {
      const id = ACCOUNTS.get(url.searchParams.get('number') ?? '')
      return reply(200, { results: id === undefined ? [] : [{ id }] })
    }
    if (route === 'GET expense_claims/profile/') {
      return reply(200, profile)
    }
    if (route === 'PUT expense_claims/profile/') {
      profile = profileSchema.parse(body)
      return reply(200, profile)
    }
    if (route === 'POST expense_claims/') {
      return reply(201, detail(save(emptyClaim('DRAFT'))))
    }
    const claimOf = /^expense_claims\/(\d+)\/(.*)$/.exec(resource)
    const claim = claimOf ? claims.find((c) => c.id === Number(claimOf[1])) : undefined
    return claimOf && claim ? claimRoute(claim, method, claimOf[2], body) : notFound
  }

  async function handle(req: IncomingMessage, port: number): Promise<Reply> {
    const url = new URL(req.url ?? '/', `http://localhost:${port}`)
    const method = req.method ?? 'GET'
    const path = url.pathname
    if (path.startsWith('/__')) {
      return control(method, path, url)
    }
    const body = await parseBody(req.headers['content-type'], await buffer(req))
    const headers = Object.fromEntries(
      Object.entries(req.headers).flatMap(([key, value]) =>
        typeof value === 'string' ? [[key, value]] : []
      )
    )
    requestLog = [...requestLog, { method, path, headers, body }]
    if (!path.startsWith(PREFIX)) {
      return notFound
    }
    return business(method, path.split('/').slice(4).join('/'), url, body)
  }

  return { handle }
}

function send(res: ServerResponse, { status, body }: Reply) {
  if (body === null) {
    res.writeHead(status).end()
    return
  }
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

export async function startFakeNocfo(port: number): Promise<{ close(): Promise<void> }> {
  const state = createState()
  const respond = async (req: IncomingMessage, res: ServerResponse) => {
    try {
      send(res, await state.handle(req, port))
    } catch (error) {
      send(res, reply(isZodError(error) ? 400 : 500, { detail: String(error) }))
    }
  }
  const server = createServer((req, res) => {
    void respond(req, res)
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, resolve)
  })

  return {
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()))
        server.closeAllConnections()
      })
  }
}

const loggedRequestsSchema = z.array(
  z.object({
    method: z.string(),
    path: z.string(),
    headers: z.record(z.string(), z.string()),
    body: z.any()
  })
)

const fakeClaimsSchema = z.array(
  z.object({
    id: z.number(),
    status: claimStatusSchema,
    name: z.string(),
    message_to_approver: z.string(),
    payee_name: z.string(),
    payee_iban: z.string(),
    booking_date: z.string().nullable(),
    total_amount: z.number(),
    expenses: z.array(z.object({ amount: z.number(), pages: z.number() })),
    lines: z.array(
      z.object({ kind: z.string(), amount: z.number(), account_id: z.number().nullable() })
    )
  })
)

/** Requests the fake has received since the last reset or clear */
export async function fetchFakeNocfoRequests(baseUrl: string) {
  return loggedRequestsSchema.parse(await (await fetch(`${baseUrl}/__requests`)).json())
}

/** The payee profile of the fake's only user */
export async function fetchFakeNocfoProfile(baseUrl: string) {
  const res = await fetch(`${baseUrl}/__profile`)
  return z.object({ name: z.string(), iban: z.string() }).parse(await res.json())
}

/** Every claim the fake holds */
export async function fetchFakeNocfoClaims(baseUrl: string) {
  return fakeClaimsSchema.parse(await (await fetch(`${baseUrl}/__claims`)).json())
}

/** Puts an empty claim with the given status into the fake and returns its id */
export async function seedFakeNocfoClaim(baseUrl: string, status: ClaimStatus) {
  const res = await fetch(`${baseUrl}/__seed-claim?status=${status}`, { method: 'POST' })
  return z.object({ id: z.number() }).parse(await res.json()).id
}
