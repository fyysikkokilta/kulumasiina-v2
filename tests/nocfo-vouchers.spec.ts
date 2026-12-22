import { expect, test } from '@playwright/test'

import type { EntryWithItemsAndMileages } from '@/db/types'
import { voucherDescription, voucherRows } from '@/lib/nocfo-vouchers'
import { calculateFormEntriesTotal } from '@/utils/entry-total-utils'

const date = new Date('2026-10-01T00:00:00Z')
const entryId = 'aaaaaaaa-0000-0000-0000-000000000001'

const receipt = { filename: 'a.pdf', isNotReceipt: false, fileId: 'f1', itemId: 'i1' }

const entry: EntryWithItemsAndMileages = {
  id: entryId,
  name: 'Matti Meikäläinen',
  contact: 'matti@example.com',
  iban: 'fi21 1234 5600 0007 85',
  govId: null,
  title: 'Excursion',
  status: 'approved',
  submissionDate: date,
  // 23:30 UTC is already the next day in Finland
  approvalDate: new Date('2026-10-04T23:30:00Z'),
  approvalNote: null,
  paidDate: null,
  rejectionDate: null,
  rejectionNote: null,
  nocfoVoucherId: null,
  nocfoSyncError: null,
  incomesRegisterDate: null,
  archived: false,
  items: [
    {
      id: 'i1',
      description: 'Snacks',
      date,
      account: '4205',
      entryId,
      attachments: [
        { ...receipt, id: 'a1', value: 10.1 },
        { ...receipt, id: 'a2', value: 2.24 },
        { ...receipt, id: 'a3', value: 99, isNotReceipt: true }
      ]
    },
    {
      id: 'i2',
      description: 'Nothing to pay',
      date,
      account: null,
      entryId,
      attachments: [{ ...receipt, id: 'a4', value: null, isNotReceipt: true }]
    }
  ],
  mileages: [
    {
      id: 'm1',
      description: 'Trip',
      date,
      route: 'Otaniemi - Tampere',
      distance: 100.5,
      plateNo: 'ABC-123',
      rate: 0.3,
      account: null,
      entryId
    }
  ]
}

test('voucherRows makes a row per item and mileage with its account', { tag: '@node' }, () => {
  expect(voucherRows(entry, 0.25)).toEqual([
    { account: '4205', description: 'Snacks', amountCents: 1234 },
    {
      account: null,
      description: 'Kilometrikorvaus: Trip, Otaniemi - Tampere, 100.5 km, ABC-123',
      // 100.5 km at the 0.30 €/km saved on the mileage, not at the current rate
      amountCents: 3015
    }
  ])
})

test('the total to pay is the sum of the voucher rows, to the cent', { tag: '@node' }, () => {
  // 10.5 km at 0.25 €/km is 2.625 €: two of them are 5.25 € unless each is rounded first
  const trip = { ...entry.mileages[0], distance: 10.5, rate: 0.25 }
  const trips = { ...entry, items: [], mileages: [trip, { ...trip, id: 'm2' }] }
  const booked = voucherRows(trips, 0.25).reduce((sum, row) => sum + row.amountCents, 0)
  expect(booked).toBe(526)
  expect(calculateFormEntriesTotal([], trips.mileages, 0.25)).toBe(5.26)
})

test('a mileage without a saved rate uses the current one', { tag: '@node' }, () => {
  const old = { ...entry, items: [], mileages: [{ ...entry.mileages[0], rate: null }] }
  // 100.5 km at 0.25 €/km is 25.125 €
  expect(voucherRows(old, 0.25)).toMatchObject([{ amountCents: 2513 }])
})

test(
  'voucherDescription names the title, the payee, the iban and the entry',
  { tag: '@node' },
  () => {
    expect(voucherDescription(entry)).toBe(
      `Excursion · Matti Meikäläinen · FI2112345600000785 · Kulumasiina ${entryId}`
    )
  }
)

test('voucherDescription cuts the title, never the entry id', { tag: '@node' }, () => {
  const description = voucherDescription({ ...entry, title: 't'.repeat(400) })
  expect(description).toHaveLength(256)
  expect(description.endsWith(`Kulumasiina ${entryId}`)).toBe(true)
})
