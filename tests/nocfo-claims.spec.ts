import { expect, test } from '@playwright/test'

import type { EntryWithItemsAndMileages } from '@/db/types'
import {
  accountNumbersOf,
  claimExpenses,
  ClaimLinesError,
  claimName,
  claimTrips,
  entriesMissingAccounts,
  entryTotalCents,
  isoDate,
  lineAccounts,
  toCents
} from '@/lib/nocfo-claims'

const date = new Date('2026-10-01T00:00:00Z')

const entry: EntryWithItemsAndMileages = {
  id: 'aaaaaaaa-0000-0000-0000-000000000001',
  name: 'Matti Meikäläinen',
  contact: 'matti@example.com',
  iban: 'FI2112345600000785',
  govId: null,
  title: 'Excursion',
  status: 'approved',
  submissionDate: date,
  approvalDate: date,
  approvalNote: null,
  paidDate: null,
  rejectionDate: null,
  nocfoClaimId: null,
  archived: false,
  items: [
    {
      id: 'i1',
      description: 'item1',
      date,
      account: '4205',
      entryId: 'aaaaaaaa-0000-0000-0000-000000000001',
      attachments: [
        {
          id: 'a1',
          filename: 'a.pdf',
          value: 10,
          isNotReceipt: false,
          fileId: 'f1',
          itemId: 'i1'
        },
        {
          id: 'a2',
          filename: 'b.pdf',
          value: 99,
          isNotReceipt: true,
          fileId: 'f2',
          itemId: 'i1'
        }
      ]
    },
    {
      id: 'i2',
      description: 'item2',
      date,
      account: '4205',
      entryId: 'aaaaaaaa-0000-0000-0000-000000000001',
      attachments: [
        {
          id: 'a3',
          filename: 'c.pdf',
          value: null,
          isNotReceipt: false,
          fileId: 'f3',
          itemId: 'i2'
        }
      ]
    }
  ],
  mileages: [
    {
      id: 'm1',
      description: 'trip',
      date,
      route: 'A-B',
      distance: 100,
      plateNo: 'ABC-123',
      account: '4300',
      entryId: 'aaaaaaaa-0000-0000-0000-000000000001'
    }
  ]
}

test('toCents rounds float euros', { tag: '@node' }, () => {
  expect(toCents(10.1 + 0.2)).toBe(1030)
  expect(toCents(123.4 * 0.25)).toBe(3085)
})

test('isoDate is the day in Finnish time', { tag: '@node' }, () => {
  expect(isoDate(new Date('2026-10-01T00:00:00Z'))).toBe('2026-10-01')
  expect(isoDate(new Date('2026-09-30T22:00:00Z'))).toBe('2026-10-01')
})

test('claimName fits NoCFO limit without splitting an emoji', { tag: '@node' }, () => {
  expect(claimName({ title: 'Excursion' })).toBe('Excursion')
  expect(claimName({ title: `${'x'.repeat(127)}😀` })).toBe('x'.repeat(127))
})

test('claimExpenses sums receipts, puts them first and skips zero items', { tag: '@node' }, () => {
  const reordered = {
    ...entry,
    items: [{ ...entry.items[0], attachments: entry.items[0].attachments.toReversed() }]
  }
  expect(claimExpenses(entry)).toEqual(claimExpenses(reordered))
  expect(claimExpenses(entry)).toEqual([
    {
      merchant: 'item1',
      description: 'item1',
      purchaseDate: '2026-10-01',
      amountCents: 1000,
      account: '4205',
      attachments: [
        { id: 'a1', fileId: 'f1', filename: 'a.pdf' },
        { id: 'a2', fileId: 'f2', filename: 'b.pdf' }
      ]
    }
  ])
})

test('claimTrips makes a one hour trip on the mileage day', { tag: '@node' }, () => {
  expect(claimTrips(entry)).toEqual([
    {
      description: 'trip',
      legDescription: 'ABC-123',
      route: 'A-B',
      km: '100',
      startAt: '2026-10-01T12:00:00Z',
      endAt: '2026-10-01T13:00:00Z',
      account: '4300'
    }
  ])
})

test('entryTotalCents is receipts plus mileage at the configured rate', { tag: '@node' }, () => {
  expect(entryTotalCents(entry)).toBe(3500)
})

test('accounts: numbers that are sent and entries missing one', { tag: '@node' }, () => {
  const missing: EntryWithItemsAndMileages = {
    ...entry,
    id: 'bbbbbbbb-0000-0000-0000-000000000002',
    mileages: [{ ...entry.mileages[0], account: '' }]
  }
  expect(accountNumbersOf(entry)).toEqual(['4205', '4300'])
  expect(entriesMissingAccounts([entry, missing])).toEqual([missing.id])
})

test('lineAccounts groups line ids by account', { tag: '@node' }, () => {
  const lines = [
    { id: 1, kind: 'EXPENSE', amount: 10, expense_id: 7 },
    { id: 2, kind: 'EXPENSE', amount: 5, expense_id: 8 },
    { id: 3, kind: 'MILEAGE', amount: 25, expense_id: null },
    { id: 4, kind: 'MILEAGE', amount: 5, expense_id: null },
    { id: 5, kind: 'DOMESTIC_PER_DIEM', amount: 0, expense_id: null }
  ]
  const accounts = lineAccounts(
    lines,
    new Map([
      [7, '4205'],
      [8, '4300']
    ]),
    ['4300', '4205']
  )
  expect([...accounts]).toEqual([
    ['4205', [1, 4]],
    ['4300', [2, 3]]
  ])
})

test('lineAccounts rejects lines that were not sent', { tag: '@node' }, () => {
  const mileage = { id: 3, kind: 'MILEAGE', amount: 25, expense_id: null }
  const perDiem = { id: 5, kind: 'DOMESTIC_PER_DIEM', amount: 54, expense_id: null }
  const unknownExpense = { id: 1, kind: 'EXPENSE', amount: 10, expense_id: 99 }
  expect(() => lineAccounts([mileage], new Map(), [])).toThrow(ClaimLinesError)
  expect(() => lineAccounts([perDiem], new Map(), [])).toThrow(ClaimLinesError)
  expect(() => lineAccounts([unknownExpense], new Map(), [])).toThrow(ClaimLinesError)
})
