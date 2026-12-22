import { expect, test } from '@playwright/test'

import {
  code128Modules,
  referenceNumber,
  virtualBarcode,
  withCheckDigit
} from '@/utils/bank-barcode'

test('withCheckDigit ends a reference with its 7-3-1 check digit', { tag: '@node' }, () => {
  expect(withCheckDigit('123')).toBe('1232')
  expect(withCheckDigit('86851625961989')).toBe('868516259619897')
})

test('referenceNumber is stable for an entry and differs between entries', { tag: '@node' }, () => {
  const a = referenceNumber('aaaaaaaa-0000-0000-0000-000000000001')
  expect(a).toMatch(/^\d{4,20}$/)
  expect(referenceNumber('aaaaaaaa-0000-0000-0000-000000000001')).toBe(a)
  expect(referenceNumber('bbbbbbbb-0000-0000-0000-000000000001')).not.toBe(a)
  expect(withCheckDigit(a.slice(0, -1))).toBe(a)
})

test('virtualBarcode lays out version 4 of the bank barcode', { tag: '@node' }, () => {
  // Finanssiala's guide: FI79 4405 2020 0360 82, 4 883,15 €, reference 86851 62596 19897
  expect(
    virtualBarcode({
      iban: 'fi79 4405 2020 0360 82',
      amountCents: 488_315,
      reference: '868516259619897'
    })
  ).toBe('479440520200360820048831500000000868516259619897000000')
})

test('virtualBarcode refuses what a barcode cannot hold', { tag: '@node' }, () => {
  const ok = { iban: 'FI7944052020036082', amountCents: 1000, reference: '1232' }
  expect(virtualBarcode(ok)).toHaveLength(54)
  expect(virtualBarcode({ ...ok, iban: 'SE4550000000058398257466' })).toBeNull()
  expect(virtualBarcode({ ...ok, amountCents: 0 })).toBeNull()
  expect(virtualBarcode({ ...ok, amountCents: 100_000_000 })).toBeNull()
})

test(
  'code128Modules frames the digit pairs with start C, a check and the stop',
  { tag: '@node' },
  () => {
    // Start C (105), the pair 12, check (105 + 12) % 103 = 14, stop
    expect(code128Modules('12')).toBe('1101001110010110011100100110011101100011101011')
  }
)
