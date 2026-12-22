import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { buffer } from 'node:stream/consumers'

import { z } from 'zod'

// An in-memory stand-in for the parts of NoCFO's API that the app uses: vouchers
// ("documents"), their files and contacts, the account list and the mileage rates.
// It mirrors what was seen on NoCFO's test environment (api-tst.nocfo.io).

const jsonSchema = z.json()
type JsonBody = z.infer<typeof jsonSchema>
type Reply = { status: number; body: JsonBody }

type LoggedRequest = { method: string; path: string; headers: Record<string, string> }

const MAX_DESCRIPTION_LENGTH = 256
const PAYABLES_ACCOUNT_ID = 900
const CAR_RATE = '0.25'

const ACCOUNTS = [
  { id: 11, number: '4205', name: 'Kiltahuone', type: 'EXP', is_shown: true },
  { id: 12, number: '4300', name: 'Matkakulut', type: 'EXP', is_shown: true },
  { id: 13, number: '2951', name: 'Muut siirtovelat', type: 'LIA_ACC', is_shown: true },
  { id: PAYABLES_ACCOUNT_ID, number: '2871', name: 'Ostovelat', type: 'LIA_DUE', is_shown: true },
  { id: 901, number: '1910', name: 'Pankkitili', type: 'ASS_PAY', is_shown: true }
]

const contactSchema = z.object({ name: z.string().min(1), type: z.literal('PERSON') })
const fileSchema = z.object({
  name: z.string().min(1),
  type: z.string(),
  file: z.base64().min(1)
})
const voucherSchema = z.object({
  date: z.iso.date(),
  description: z.string().max(MAX_DESCRIPTION_LENGTH),
  contact_id: z.number(),
  attachment_ids: z.array(z.number()),
  blueprint: z.object({
    credit_account_id: z.number(),
    debet_entries: z
      .array(
        z.object({
          account_id: z.number(),
          description: z.string(),
          // Euros, as real NoCFO reads it
          amount: z.number().positive().multipleOf(0.01),
          vat_code: z.number(),
          vat_rate: z.number()
        })
      )
      .min(1)
  })
})
const filesPatchSchema = z.object({ attachment_ids: z.array(z.number()) })
const actSchema = z.enum(['pay', 'unpay', 'delete', 'suggest'])

type Contact = z.infer<typeof contactSchema> & { id: number }
type StoredFile = { id: number; name: string; type: string }
type Voucher = z.infer<typeof voucherSchema> & {
  id: number
  payment_date: string | null
  // The date of a payment NoCFO suggests linking, as after the bank payment arrives
  suggested_date: string | null
}

const reply = (status: number, body: JsonBody): Reply => ({ status, body })
const notFound = reply(404, { detail: 'Not found' })
const paged = (results: Array<JsonBody>): Reply => reply(200, { results, next: null })
const isZodError = (error: unknown) =>
  typeof error === 'object' && error !== null && 'name' in error && error.name === 'ZodError'

const toCents = (euros: number) => Math.round(euros * 100)
const owed = (voucher: Voucher) =>
  voucher.blueprint.debet_entries.reduce((sum, row) => sum + toCents(row.amount), 0)

// A voucher as NoCFO returns it: a linked payment shows as a relation and as totals
const detail = (voucher: Voucher) => ({
  ...voucher,
  relations:
    voucher.payment_date === null
      ? []
      : [{ related_document_summary: { date: voucher.payment_date } }],
  relation_network_signals: {
    ACCRUAL_PAIR: {
      invoice_total: voucher.payment_date === null ? null : owed(voucher),
      payment_total: voucher.payment_date === null ? null : owed(voucher)
    }
  }
})

function createState() {
  let vouchers: Array<Voucher> = []
  let contacts: Array<Contact> = []
  let files: Array<StoredFile> = []
  let requestLog: Array<LoggedRequest> = []
  let nextId = 1
  let failing = false
  // Books the next voucher but answers with an error, as when the answer is lost
  let losingAnswer = false

  const newId = () => {
    const id = nextId
    nextId += 1
    return id
  }

  function createVoucher(body: JsonBody): Reply {
    const voucher = voucherSchema.parse(body)
    const accountIds = [
      voucher.blueprint.credit_account_id,
      ...voucher.blueprint.debet_entries.map((row) => row.account_id)
    ]
    if (accountIds.some((id) => !ACCOUNTS.some((account) => account.id === id))) {
      return reply(400, { blueprint: ['Unknown account'] })
    }
    if (!contacts.some((contact) => contact.id === voucher.contact_id)) {
      return reply(400, { contact_id: ['Unknown contact'] })
    }
    if (voucher.attachment_ids.some((id) => !files.some((file) => file.id === id))) {
      return reply(400, { attachment_ids: ['Unknown file'] })
    }
    const created = { ...voucher, id: newId(), payment_date: null, suggested_date: null }
    vouchers = [...vouchers, created]
    if (losingAnswer) {
      losingAnswer = false
      return reply(502, { detail: 'The answer was lost' })
    }
    return reply(201, detail(created))
  }

  // What a treasurer would do to the voucher in NoCFO itself
  function act(url: URL): Reply {
    const id = Number(url.searchParams.get('voucher'))
    if (!vouchers.some((voucher) => voucher.id === id)) {
      return notFound
    }
    const action = actSchema.parse(url.searchParams.get('do'))
    const date = url.searchParams.get('date')
    const acted = (voucher: Voucher) =>
      action === 'suggest'
        ? { ...voucher, suggested_date: date }
        : { ...voucher, payment_date: action === 'pay' ? date : null }
    vouchers =
      action === 'delete'
        ? vouchers.filter((voucher) => voucher.id !== id)
        : vouchers.map((voucher) => (voucher.id === id ? acted(voucher) : voucher))
    return reply(200, null)
  }

  function relationRoute(method: string, id: number, suggestions: boolean): Reply {
    const voucher = vouchers.find((candidate) => candidate.id === id)
    if (!voucher) {
      return notFound
    }
    if (suggestions && method === 'GET') {
      const suggestion = { related_document: 0, role: 'ACCRUAL', type: 'ACCRUAL_PAIR', score: 1 }
      return reply(200, voucher.suggested_date === null ? [] : [suggestion])
    }
    if (!suggestions && method === 'POST' && voucher.suggested_date !== null) {
      const linked = { ...voucher, payment_date: voucher.suggested_date, suggested_date: null }
      vouchers = vouchers.map((candidate) => (candidate.id === id ? linked : candidate))
      return reply(201, { id: newId() })
    }
    return notFound
  }

  function control(method: string, path: string, url: URL): Reply {
    if (method === 'POST' && path === '/__reset') {
      vouchers = []
      contacts = []
      files = []
      requestLog = []
      failing = false
      losingAnswer = false
      return reply(200, null)
    }
    if (method === 'POST' && path === '/__fail') {
      failing = url.searchParams.get('on') === 'true'
      return reply(200, null)
    }
    if (method === 'POST' && path === '/__lose_answer') {
      losingAnswer = true
      return reply(200, null)
    }
    if (method === 'POST' && path === '/__act') {
      return act(url)
    }
    if (method === 'GET' && path === '/__requests') {
      return reply(200, requestLog)
    }
    if (method === 'GET' && path === '/__state') {
      return reply(200, {
        vouchers: vouchers.map((voucher) => ({
          ...voucher,
          contact_name: contacts.find((contact) => contact.id === voucher.contact_id)?.name ?? '',
          file_names: voucher.attachment_ids.map(
            (id) => files.find((file) => file.id === id)?.name ?? ''
          ),
          rows: voucher.blueprint.debet_entries.map((row) => ({
            account: ACCOUNTS.find((account) => account.id === row.account_id)?.number ?? '',
            description: row.description,
            amount: toCents(row.amount)
          })),
          total: owed(voucher)
        })),
        contacts,
        files
      })
    }
    return notFound
  }

  function voucherRoute(method: string, id: number, body: JsonBody): Reply {
    const voucher = vouchers.find((candidate) => candidate.id === id)
    if (!voucher) {
      return notFound
    }
    if (method === 'DELETE') {
      vouchers = vouchers.filter((candidate) => candidate.id !== id)
      return reply(204, null)
    }
    if (method === 'PATCH') {
      const { attachment_ids } = filesPatchSchema.parse(body)
      if (attachment_ids.some((fileId) => !files.some((file) => file.id === fileId))) {
        return reply(400, { attachment_ids: ['Unknown file'] })
      }
      const patched = { ...voucher, attachment_ids }
      vouchers = vouchers.map((candidate) => (candidate.id === id ? patched : candidate))
      return reply(200, detail(patched))
    }
    return method === 'GET' ? reply(200, detail(voucher)) : notFound
  }

  function listRoute(resource: string, url: URL): Reply | null {
    const search = url.searchParams.get('search') ?? ''
    if (resource === '') {
      return reply(200, { account_payables: PAYABLES_ACCOUNT_ID })
    }
    if (resource === 'account/') {
      const number = url.searchParams.get('number')
      return paged(ACCOUNTS.filter((account) => number === null || account.number === number))
    }
    if (resource === 'expense_claims/rates/') {
      return reply(200, { rates: [{ rate_type: 'CAR', applied_amount: CAR_RATE }] })
    }
    if (resource === 'contacts/') {
      return paged(contacts.filter((contact) => contact.name.includes(search)))
    }
    if (resource === 'document/') {
      return paged(
        vouchers.filter((voucher) => voucher.description.includes(search)).map((v) => detail(v))
      )
    }
    return null
  }

  function createRoute(resource: string, body: JsonBody): Reply | null {
    if (resource === 'contacts/') {
      const contact = { ...contactSchema.parse(body), id: newId() }
      contacts = [...contacts, contact]
      return reply(201, contact)
    }
    if (resource === 'file_upload/') {
      const { name, type } = fileSchema.parse(body)
      const file = { id: newId(), name, type }
      files = [...files, file]
      return reply(200, file)
    }
    return resource === 'document/' ? createVoucher(body) : null
  }

  function businessRoute(method: string, resource: string, url: URL, body: JsonBody): Reply {
    if (failing) {
      return reply(500, { detail: 'The fake was told to fail' })
    }
    const relation = /^document\/(\d+)\/relation\/(suggestions\/)?$/.exec(resource)
    if (relation) {
      return relationRoute(method, Number(relation[1]), relation[2] !== undefined)
    }
    const one = /^(document|files)\/(\d+)\/$/.exec(resource)
    if (one?.[1] === 'document') {
      return voucherRoute(method, Number(one[2]), body)
    }
    if (one && method === 'DELETE') {
      const known = files.some((file) => file.id === Number(one[2]))
      files = files.filter((file) => file.id !== Number(one[2]))
      return known ? reply(204, null) : notFound
    }
    const answer = method === 'GET' ? listRoute(resource, url) : createRoute(resource, body)
    return (method === 'GET' || method === 'POST') && answer ? answer : notFound
  }

  async function handle(req: IncomingMessage, port: number): Promise<Reply> {
    const url = new URL(req.url ?? '/', `http://localhost:${port}`)
    const method = req.method ?? 'GET'
    const path = url.pathname
    if (path.startsWith('/__')) {
      return control(method, path, url)
    }
    const raw = await buffer(req)
    const body = raw.length > 0 ? jsonSchema.parse(JSON.parse(raw.toString('utf8'))) : null
    const headers = Object.fromEntries(
      Object.entries(req.headers).flatMap(([key, value]) =>
        typeof value === 'string' ? [[key, value]] : []
      )
    )
    requestLog = [...requestLog, { method, path, headers }]
    const [, version, root, , ...rest] = path.split('/')
    return version === 'v1' && root === 'business'
      ? businessRoute(method, rest.join('/'), url, body)
      : notFound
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
  z.object({ method: z.string(), path: z.string(), headers: z.record(z.string(), z.string()) })
)

const fakeStateSchema = z.object({
  vouchers: z.array(
    z.object({
      id: z.number(),
      date: z.string(),
      description: z.string(),
      contact_name: z.string(),
      file_names: z.array(z.string()),
      rows: z.array(z.object({ account: z.string(), description: z.string(), amount: z.number() })),
      total: z.number(),
      payment_date: z.string().nullable()
    })
  ),
  contacts: z.array(z.object({ id: z.number(), name: z.string() })),
  files: z.array(z.object({ id: z.number(), name: z.string() }))
})

/** Requests the fake has received since the last reset */
export async function fetchFakeNocfoRequests(baseUrl: string) {
  return loggedRequestsSchema.parse(await (await fetch(`${baseUrl}/__requests`)).json())
}

/** Every voucher, contact and file the fake holds; amounts are in cents */
export async function fetchFakeNocfoState(baseUrl: string) {
  return fakeStateSchema.parse(await (await fetch(`${baseUrl}/__state`)).json())
}

/** The fake's vouchers */
export async function fetchFakeNocfoVouchers(baseUrl: string) {
  return (await fetchFakeNocfoState(baseUrl)).vouchers
}

/** Does what a treasurer would do to the voucher in NoCFO itself */
export async function actInFakeNocfo(
  baseUrl: string,
  voucherId: number,
  action: z.infer<typeof actSchema>,
  params: Record<string, string> = {}
) {
  const query = new URLSearchParams({ voucher: String(voucherId), do: action, ...params })
  const res = await fetch(`${baseUrl}/__act?${query.toString()}`, { method: 'POST' })
  if (!res.ok) {
    throw new Error(`Fake NoCFO refused to ${action} voucher ${voucherId}: ${await res.text()}`)
  }
}
