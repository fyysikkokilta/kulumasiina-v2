import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'

import { referenceNumber } from '@/utils/bank-barcode'

import { getAdminCookieHeader } from './utils/admin-login'
import { seedTestData } from './utils/seed'
import { testAttachmentIds, testEntryIds } from './utils/test-data'

const apiBaseUrl = 'http://localhost:3000'

test.beforeAll(async () => {
  await seedTestData()
})

test('entry pdf api requires auth', async ({ request }) => {
  const res = await request.get(`${apiBaseUrl}/api/entry/${testEntryIds.submitted}/pdf`)
  expect(res.status()).toBe(401)
})

test('entry pdf api works with auth', async ({ request }) => {
  const res = await request.get(`${apiBaseUrl}/api/entry/${testEntryIds.submitted}/pdf`, {
    headers: {
      Cookie: await getAdminCookieHeader()
    }
  })
  expect(res.status()).toBe(200)
  expect(res.headers()['content-type']).toBe('application/pdf')
})

test('only the pdf of an approved entry has a bank barcode', async ({ request }) => {
  const pdfText = async (entryId: string) => {
    const res = await request.get(`${apiBaseUrl}/api/entry/${entryId}/pdf`, {
      headers: { Cookie: await getAdminCookieHeader() }
    })
    // Ghostscript is needed for the PDF compression already
    return execFileSync('gs', ['-q', '-sDEVICE=txtwrite', '-o', '-', '-'], {
      input: await res.body()
    }).toString()
  }
  // Version 4, the IBAN, 20.00 €, a reference and no due date
  expect(await pdfText(testEntryIds.approved)).toMatch(/42112345600000785000020000{3}\d{20}0{6}/)
  // A paid one keeps the reference, for finding it from the bank statement
  const paid = await pdfText(testEntryIds.paid)
  expect(paid).toContain(referenceNumber(testEntryIds.paid))
  expect(paid).not.toContain('pankkiviivakoodi')
})

test('attachment api requires auth for existing file', async ({ request }) => {
  const res = await request.get(`${apiBaseUrl}/api/attachment/${testAttachmentIds.submitted}`)
  expect(res.status()).toBe(404)
})

test('attachment api works with auth', async ({ request }) => {
  const res = await request.get(`${apiBaseUrl}/api/attachment/${testAttachmentIds.submitted}`, {
    headers: {
      Cookie: await getAdminCookieHeader()
    }
  })
  expect(res.status()).toBe(200)
})
