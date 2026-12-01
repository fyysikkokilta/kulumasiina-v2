import { expect, test } from '@playwright/test'

import {
  fetchFakeNocfoClaims,
  fetchFakeNocfoProfile,
  fetchFakeNocfoRequests,
  seedFakeNocfoClaim,
  startFakeNocfo
} from './utils/fake-nocfo'

// Same port as the fake that global setup starts: the app env (and so the client) is fixed to it
const PORT = 55_433
const fake = `http://localhost:${PORT}`

// Imported lazily: the client reads NOCFO_API_URL from the env when the module loads
const loadClient = () => import('@/lib/nocfo')
let client: Awaited<ReturnType<typeof loadClient>>
let server: { close(): Promise<void> } | null

const receipt = { name: 'receipt.pdf', type: 'application/pdf', data: Buffer.from('%PDF-1.4') }
const payee = { name: 'Matti Meikäläinen', iban: 'FI2112345600000785' }
const expense = {
  merchant: 'Item',
  description: 'Item',
  purchaseDate: '2026-10-01',
  amountCents: 1234
}
const trip = {
  description: 'Trip',
  startAt: '2026-10-01T12:00:00Z',
  endAt: '2026-10-01T13:00:00Z'
}
const leg = {
  route: 'A - B',
  description: 'ABC-123',
  departureAt: trip.startAt,
  arrivalAt: trip.endAt,
  km: '100.5'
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

test(
  'findAccountId resolves known numbers and returns null for unknown',
  { tag: '@node' },
  async () => {
    expect(await client.findAccountId('4205')).toBe(11)
    expect(await client.findAccountId('9999')).toBeNull()
  }
)

test('requests carry the api token', { tag: '@node' }, async () => {
  await client.createClaim()
  const [req] = await fetchFakeNocfoRequests(fake)
  expect(req.headers.authorization).toBe('Token test-nocfo-token')
})

test('a claim goes from draft to approved', { tag: '@node' }, async () => {
  await client.savePayeeProfile(payee)
  const claimId = await client.createClaim()
  await client.updateClaim(claimId, { name: 'Excursion', messageToApprover: 'Kulumasiina 1' })
  const expenseId = await client.addExpense(claimId, expense, receipt)
  await client.addExpensePage(claimId, expenseId, { ...receipt, name: 'page2.pdf' })
  const tripId = await client.addTrip(claimId, trip)
  expect(await client.addLeg(claimId, tripId, leg)).toBe(0.25)

  const submitted = await client.submitClaim(claimId)
  expect(submitted).toMatchObject({
    status: 'AWAITING_APPROVAL',
    total_amount: 37.47,
    payee_iban: payee.iban
  })
  expect(submitted.lines.map((line) => [line.kind, line.amount, line.expense_id])).toEqual([
    ['EXPENSE', 12.34, expenseId],
    ['MILEAGE', 25.13, null]
  ])

  await client.setLineAccount(
    claimId,
    11,
    submitted.lines.map((line) => line.id)
  )
  await client.approveClaim(claimId, '2026-10-05')

  expect(await fetchFakeNocfoClaims(fake)).toMatchObject([
    {
      id: claimId,
      status: 'APPROVED',
      name: 'Excursion',
      message_to_approver: 'Kulumasiina 1',
      payee_name: payee.name,
      booking_date: '2026-10-05',
      expenses: [{ amount: 12.34, pages: 2 }],
      lines: [{ account_id: 11 }, { account_id: 11 }]
    }
  ])
})

test('submitting freezes the payee on the claim', { tag: '@node' }, async () => {
  await client.savePayeeProfile(payee)
  const claimId = await client.createClaim()
  await client.addExpense(claimId, expense, receipt)
  await client.submitClaim(claimId)
  await client.savePayeeProfile({ ...payee, iban: 'FI4950009420028730' })
  expect(await client.getClaim(claimId)).toMatchObject({ payee_iban: payee.iban })
})

test('getClaim returns null for a claim that does not exist', { tag: '@node' }, async () => {
  expect(await client.getClaim(424_242)).toBeNull()
})

test('a rejected claim is a draft again and can be deleted', { tag: '@node' }, async () => {
  const claimId = await seedFakeNocfoClaim(fake, 'AWAITING_APPROVAL')
  await expect(client.deleteClaim(claimId)).rejects.toMatchObject({ status: 400 })
  await client.rejectClaim(claimId, 'again')
  expect(await client.getClaim(claimId)).toMatchObject({ status: 'DRAFT' })
  await client.deleteClaim(claimId)
  expect(await client.getClaim(claimId)).toBeNull()
})

test('a claim cannot be submitted once the profile is cleared', { tag: '@node' }, async () => {
  await client.savePayeeProfile(payee)
  const claimId = await client.createClaim()
  await client.addExpense(claimId, expense, receipt)
  await client.clearPayeeProfile()
  expect(await fetchFakeNocfoProfile(fake)).toEqual({ name: '', iban: '' })
  await expect(client.submitClaim(claimId)).rejects.toMatchObject({ status: 400 })
})

test('an empty claim cannot be submitted', { tag: '@node' }, async () => {
  await client.savePayeeProfile(payee)
  const claimId = await client.createClaim()
  await expect(client.submitClaim(claimId)).rejects.toMatchObject({ status: 400 })
})

test('too long texts are rejected by the fake', { tag: '@node' }, async () => {
  const claimId = await client.createClaim()
  await expect(
    client.addTrip(claimId, { ...trip, description: 'x'.repeat(257) })
  ).rejects.toMatchObject({ status: 400 })
})

test('non-2xx responses throw NocfoError with status and body', { tag: '@node' }, async () => {
  await fetch(`${fake}/__fail-next?resource=expense_claims/`, { method: 'POST' })
  await expect(client.createClaim()).rejects.toMatchObject({
    name: 'NocfoError',
    status: 500,
    body: expect.stringContaining('Injected failure')
  })
})
