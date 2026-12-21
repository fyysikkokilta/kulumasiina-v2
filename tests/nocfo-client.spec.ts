import { expect, test } from '@playwright/test'

import {
  actInFakeNocfo,
  fetchFakeNocfoRequests,
  fetchFakeNocfoVouchers,
  startFakeNocfo
} from './utils/fake-nocfo'

// Same port as the fake that global setup starts: the app env (and so the client) is fixed to it
const PORT = 55_433
const fake = `http://localhost:${PORT}`

// Imported lazily: the client reads NOCFO_API_URL from the env when the module loads
const loadClient = () => import('@/lib/nocfo')
let client: Awaited<ReturnType<typeof loadClient>>
let server: { close(): Promise<void> } | null

const pdf = { name: 'entry.pdf', type: 'application/pdf', data: Buffer.from('%PDF-1.4') }

/** A voucher of 12.34 € on 4205 and 25.13 € on 4300 for a new contact */
const createVoucher = async () => {
  const [snacks, travel, payables, contactId, fileId] = await Promise.all([
    client.findAccount('4205'),
    client.findAccount('4300'),
    client.payablesAccountId(),
    client.contactIdFor('Matti Meikäläinen'),
    client.uploadFile(pdf)
  ])
  if (!snacks || !travel || payables === null) {
    throw new Error('The fake is missing an account')
  }
  return client.createVoucher({
    date: '2026-10-05',
    description: 'Excursion · Matti Meikäläinen · Kulumasiina aaaaaaaa',
    contactId,
    attachmentIds: [fileId],
    payablesAccountId: payables,
    rows: [
      { accountId: snacks.id, description: 'Item', amountCents: 1234 },
      { accountId: travel.id, description: 'Kilometrikorvaus: Trip', amountCents: 2513 }
    ]
  })
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  // Under `pnpm test` global setup already runs the fake; under `test:node` nothing does
  server = await startFakeNocfo(PORT).catch((error: unknown) => {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'EADDRINUSE'
    ) {
      return null
    }
    throw error
  })
  process.env.NOCFO_API_URL = fake
  client = await loadClient()
})

test.afterAll(async () => {
  await server?.close()
})

test.beforeEach(async () => {
  await fetch(`${fake}/__reset`, { method: 'POST' })
})

test('requests carry the api token', { tag: '@node' }, async () => {
  await client.payablesAccountId()
  const [req] = await fetchFakeNocfoRequests(fake)
  expect(req.path).toBe('/v1/business/test-guild/')
  expect(req.headers.authorization).toBe('Token test-nocfo-token')
})

test('createVoucher books each row to its account for the contact', { tag: '@node' }, async () => {
  const id = await createVoucher()
  expect(await fetchFakeNocfoVouchers(fake)).toMatchObject([
    {
      id,
      date: '2026-10-05',
      description: 'Excursion · Matti Meikäläinen · Kulumasiina aaaaaaaa',
      contact_name: 'Matti Meikäläinen',
      file_names: ['entry.pdf'],
      total: 3747,
      rows: [
        { account: '4205', description: 'Item', amount: 1234 },
        { account: '4300', description: 'Kilometrikorvaus: Trip', amount: 2513 }
      ]
    }
  ])
})

test('a contact is reused by its exact name', { tag: '@node' }, async () => {
  const first = await client.contactIdFor('Matti Meikäläinen')
  expect(await client.contactIdFor('Matti Meikäläinen')).toBe(first)
  expect(await client.contactIdFor('Matti')).not.toBe(first)
})

test('findAccount returns null for a number nocfo does not have', { tag: '@node' }, async () => {
  expect(await client.findAccount('4205')).toMatchObject({ number: '4205' })
  expect(await client.findAccount('9999')).toBeNull()
})

test('the settings read are the car rate and the shown accounts', { tag: '@node' }, async () => {
  expect(await client.carMileageRate()).toBe(0.25)
  expect((await client.listAccounts()).map((account) => account.number)).toContain('4205')
})

test(
  'getVoucher follows the payment and returns null once the voucher is gone',
  { tag: '@node' },
  async () => {
    const id = await createVoucher()
    expect(await client.getVoucher(id)).toMatchObject({ id, paid: false, paidDate: null })
    await actInFakeNocfo(fake, id, 'pay', { date: '2026-10-09' })
    expect(await client.getVoucher(id)).toMatchObject({ paid: true, paidDate: '2026-10-09' })
    // The file of a paid voucher can still be replaced
    const fileId = await client.uploadFile({ ...pdf, name: 'paid.pdf' })
    await client.setVoucherFiles(id, [fileId])
    expect(await fetchFakeNocfoVouchers(fake)).toMatchObject([{ file_names: ['paid.pdf'] }])
    await actInFakeNocfo(fake, id, 'unpay')
    expect(await client.searchVoucherIds('Kulumasiina aaaaaaaa')).toEqual([id])
    // A voucher that only mentions the marker is not this entry's voucher
    expect(await client.searchVoucherIds('Kulumasiina')).toEqual([])
    await client.deleteVoucher(id)
    expect(await client.getVoucher(id)).toBeNull()
    expect(await client.searchVoucherIds('Kulumasiina aaaaaaaa')).toEqual([])
  }
)

test('linkSuggestedPayment links the one payment nocfo is sure of', { tag: '@node' }, async () => {
  const id = await createVoucher()
  expect(await client.linkSuggestedPayment(id)).toBe(false)
  await actInFakeNocfo(fake, id, 'suggest', { date: '2026-10-09' })
  expect(await client.linkSuggestedPayment(id)).toBe(true)
  expect(await client.getVoucher(id)).toMatchObject({ paid: true, paidDate: '2026-10-09' })
})

test('a failed request throws a NocfoError with the status', { tag: '@node' }, async () => {
  await fetch(`${fake}/__fail?on=true`, { method: 'POST' })
  await expect(client.payablesAccountId()).rejects.toMatchObject({
    name: 'NocfoError',
    status: 500
  })
})
