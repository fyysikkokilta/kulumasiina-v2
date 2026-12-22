import { expect, test } from '@playwright/test'

import { referenceNumber } from '@/utils/bank-barcode'
import { matchesSearch } from '@/utils/entry-search'

import { testEntryIds } from './utils/test-data'

const entry = { id: testEntryIds.paid, total: 1234.5 }
const reference = referenceNumber(entry.id)

test('a search finds a sum or a reference as a bank writes them', { tag: '@node' }, () => {
  for (const query of ['1234,50', '1 234,5', '-1234.50 €', reference, `0000${reference}`]) {
    expect(matchesSearch(entry, query), query).toBe(true)
  }
  expect(matchesSearch(entry, ` ${reference.replaceAll(/(\d{5})/g, '$1 ')}`)).toBe(true)
})

test('a search does not find near misses', { tag: '@node' }, () => {
  for (const query of ['1234', '1234,51', reference.slice(1), 'paid', '0', '']) {
    expect(matchesSearch(entry, query), query).toBe(false)
  }
})
