import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { eq } from 'drizzle-orm'

import { db } from '@/db'
import { entry, item, mileage } from '@/db/schema'
import { referenceNumber } from '@/utils/bank-barcode'

import { loginAdmin } from './utils/admin-login'
import {
  applyArchivedFilter,
  applyStatusFilter,
  ensureRowExpanded,
  gotoAdmin,
  rowById,
  selectionBanner,
  selectRow,
  statusTag
} from './utils/admin-table'
import {
  actInFakeNocfo,
  fetchFakeNocfoRequests,
  fetchFakeNocfoState,
  fetchFakeNocfoVouchers
} from './utils/fake-nocfo'
import { seedTestData } from './utils/seed'
import { testEntryIds, testItemIds } from './utils/test-data'

const NOCFO = 'http://localhost:55433'

const trip = {
  description: 'Trip',
  date: new Date('2025-01-02T10:00:00.000Z'),
  route: 'Otaniemi - Tampere',
  distance: 100,
  plateNo: 'ABC-123',
  account: '4300'
}

const callWebhook = (password: string) =>
  fetch('http://localhost:3000/api/nocfo/webhook', {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`kulumasiina:${password}`)}` }
  })

const entryRow = async (id: string) => {
  const [row] = await db.select().from(entry).where(eq(entry.id, id))
  return row
}

const fillApproval = async (page: Page) => {
  await ensureRowExpanded(rowById(page, testEntryIds.submitted))
  await page.getByRole('button', { name: 'Approve' }).first().click()
  const modal = page.getByRole('dialog')
  await modal.getByLabel('Approval Date').fill('2025-01-15')
  await modal.getByLabel('Approval Note').fill('Playwright approval')
  await modal.getByRole('button', { name: 'Approve' }).click()
  return modal
}

/** Fills in the reason of the deny dialog, which the page has just opened */
const fillDenial = async (page: Page) => {
  const modal = page.getByRole('dialog')
  await modal.getByLabel('Reason').fill('The receipt is missing')
  await modal.getByRole('button', { name: 'Deny' }).click()
  return modal
}

/** Approves the seeded submitted entry, which books it in the fake NoCFO as a voucher */
const approveSubmitted = async (page: Page) => {
  await expect(await fillApproval(page)).toBeHidden()
  const row = rowById(page, testEntryIds.submitted)
  await expect(statusTag(row, 'APPROVED')).toBeVisible()
  const { nocfoVoucherId } = await entryRow(testEntryIds.submitted)
  if (nocfoVoucherId === null) {
    throw new Error('The entry got no NoCFO voucher')
  }
  return { row, voucherId: nocfoVoucherId }
}

const syncFromNocfo = (page: Page) => page.getByRole('button', { name: 'Sync from NoCFO' }).click()

test.describe('admin actions', () => {
  test.beforeEach(async ({ page }) => {
    await seedTestData()
    await fetch(`${NOCFO}/__reset`, { method: 'POST' })
    await loginAdmin(page)
    await gotoAdmin(page)
  })

  test('can approve a submitted entry', async ({ page }) => {
    const submittedRow = rowById(page, testEntryIds.submitted)
    await ensureRowExpanded(submittedRow)
    await page.getByRole('button', { name: 'Approve' }).first().click()

    const modal = page.getByRole('dialog')
    await expect(modal.getByRole('heading', { name: 'Approve Entries' })).toBeVisible()
    await modal.getByLabel('Approval Date').fill('2025-01-15')
    await modal.getByLabel('Approval Note').fill('Playwright approval')
    await modal.getByRole('button', { name: 'Approve' }).click()

    await ensureRowExpanded(submittedRow)
    await expect(statusTag(submittedRow, 'APPROVED')).toBeVisible()
  })

  test('can deny a submitted entry', async ({ page }) => {
    const submittedRow = rowById(page, testEntryIds.submittedSecond)
    await ensureRowExpanded(submittedRow)
    await page.getByRole('button', { name: 'Deny' }).first().click()
    await expect(await fillDenial(page)).toBeHidden()

    await ensureRowExpanded(submittedRow)
    await expect(statusTag(submittedRow, 'DENIED')).toBeVisible()
    await expect(page.getByText('The receipt is missing')).toBeVisible()

    // The claimant sees the reason behind the status link
    await page.goto(`/en/status/${testEntryIds.submittedSecond}`)
    await expect(page.getByText('Your claim was denied')).toBeVisible()
    await expect(page.getByText('The receipt is missing')).toBeVisible()
  })

  test('can pay an approved entry', async ({ page }) => {
    const approvedRow = rowById(page, testEntryIds.approved)
    await ensureRowExpanded(approvedRow)
    await page.getByRole('button', { name: 'Pay' }).first().click()

    const modal = page.getByRole('dialog')
    await expect(modal.getByRole('heading', { name: 'Mark as Paid' })).toBeVisible()
    await modal.getByLabel('Payment Date').fill('2025-01-15')
    await modal.getByRole('button', { name: 'Mark as Paid' }).click()

    await ensureRowExpanded(approvedRow)
    await expect(statusTag(approvedRow, 'PAID')).toBeVisible()
  })

  test('approve books the entry in nocfo as a voucher owed to the claimant', async ({ page }) => {
    const { row, voucherId } = await approveSubmitted(page)

    expect(await fetchFakeNocfoVouchers(NOCFO)).toMatchObject([
      {
        id: voucherId,
        date: '2025-01-15',
        description: `Submitted entry · Test Submitted · FI2112345600000785 · Kulumasiina ${testEntryIds.submitted}`,
        contact_name: 'Test Submitted',
        file_names: [expect.stringMatching(/\.pdf$/)],
        total: 1000,
        rows: [{ account: '4205', description: 'Submitted item', amount: 1000 }],
        payment_date: null
      }
    ])
    await ensureRowExpanded(row)
    await expect(page.getByRole('button', { name: 'Send to NoCFO' })).toBeHidden()
    await expect(page.getByRole('link', { name: 'Open voucher in NoCFO' })).toHaveAttribute(
      'href',
      `${NOCFO}/test-guild/documents?id=${voucherId}`
    )
  })

  test('a search finds an entry by sum or reference, whatever the filters', async ({ page }) => {
    await applyStatusFilter(page, 'Submitted')
    const paidRow = rowById(page, testEntryIds.paid)
    await expect(paidRow).toBeHidden()
    for (const query of ['30,00', referenceNumber(testEntryIds.paid)]) {
      await page.getByRole('searchbox').fill(query)
      await expect(paidRow).toBeVisible()
      await expect(page.locator('tr[data-row-key]')).toHaveCount(1)
    }
    await page.getByRole('searchbox').fill('')
    await expect(paidRow).toBeHidden()
  })

  test('a mileage is booked to its own account at its rate', async ({ page }) => {
    await db.insert(mileage).values({ ...trip, rate: 0.3, entryId: testEntryIds.submitted })
    await approveSubmitted(page)
    expect(await fetchFakeNocfoVouchers(NOCFO)).toMatchObject([
      {
        total: 4000,
        rows: [
          { account: '4205', amount: 1000 },
          {
            account: '4300',
            description: 'Kilometrikorvaus: Trip, Otaniemi - Tampere, 100 km, ABC-123',
            amount: 3000
          }
        ]
      }
    ])
  })

  test('an entry with a row without an account is not approved', async ({ page }) => {
    await db.update(item).set({ account: null }).where(eq(item.id, testItemIds.submitted))
    const modal = await fillApproval(page)
    await expect(modal.getByRole('alert')).toContainText('Choose a bookkeeping account')
    expect((await entryRow(testEntryIds.submitted)).status).toBe('submitted')
    expect(await fetchFakeNocfoVouchers(NOCFO)).toHaveLength(0)
  })

  test('an entry with an account nocfo does not have is not approved', async ({ page }) => {
    await db.update(item).set({ account: '9999' }).where(eq(item.id, testItemIds.submitted))
    const modal = await fillApproval(page)
    await expect(modal.getByRole('alert')).toContainText('NoCFO has no account 9999')
    expect((await entryRow(testEntryIds.submitted)).status).toBe('submitted')
  })

  test('an entry is not approved when nocfo fails', async ({ page }) => {
    await fetch(`${NOCFO}/__fail?on=true`, { method: 'POST' })
    const modal = await fillApproval(page)
    await expect(modal.getByRole('alert')).toContainText('NoCFO request failed')
    expect(await entryRow(testEntryIds.submitted)).toMatchObject({
      status: 'submitted',
      approvalDate: null,
      approvalNote: null
    })
    await fetch(`${NOCFO}/__fail?on=false`, { method: 'POST' })
    expect(await fetchFakeNocfoVouchers(NOCFO)).toHaveLength(0)
  })

  test('a voucher whose answer was lost is removed when the approval fails', async ({ page }) => {
    await fetch(`${NOCFO}/__lose_answer`, { method: 'POST' })
    const modal = await fillApproval(page)
    await expect(modal.getByRole('alert')).toContainText('NoCFO request failed')
    expect((await entryRow(testEntryIds.submitted)).status).toBe('submitted')
    expect(await fetchFakeNocfoState(NOCFO)).toMatchObject({ vouchers: [], files: [] })
  })

  test('denying removes a voucher that a failed approval left behind', async ({ page }) => {
    await approveSubmitted(page)
    await db
      .update(entry)
      .set({ status: 'submitted', nocfoVoucherId: null, nocfoSyncError: 'Not confirmed' })
      .where(eq(entry.id, testEntryIds.submitted))
    await gotoAdmin(page)
    const row = rowById(page, testEntryIds.submitted)
    // The admin table is cached, so the action is reached from a synced one
    await syncFromNocfo(page)
    await ensureRowExpanded(row)
    await page.getByRole('button', { name: 'Deny' }).first().click()
    await fillDenial(page)
    await expect(statusTag(row, 'DENIED')).toBeVisible()
    expect(await fetchFakeNocfoVouchers(NOCFO)).toHaveLength(0)
  })

  test('a mileage without a rate keeps the one it is booked at', async ({ page }) => {
    await db.insert(mileage).values({ ...trip, rate: null, entryId: testEntryIds.submitted })
    await approveSubmitted(page)
    const [saved] = await db
      .select()
      .from(mileage)
      .where(eq(mileage.entryId, testEntryIds.submitted))
    expect(saved.rate).toBe(0.25)
  })

  test('an entry paid in nocfo but not synced yet cannot be edited', async ({ page }) => {
    const { row, voucherId } = await approveSubmitted(page)
    await actInFakeNocfo(NOCFO, voucherId, 'pay', { date: '2025-01-20' })
    await ensureRowExpanded(row)
    await page.getByRole('button', { name: 'Edit' }).first().click()
    const modal = page.getByRole('dialog')
    await modal.getByLabel('Amount').fill('12.50')
    await modal.getByRole('button', { name: 'OK' }).click()
    await expect(page.getByText('paid in NoCFO').first()).toBeVisible()
    expect(await fetchFakeNocfoVouchers(NOCFO)).toMatchObject([{ id: voucherId, total: 1000 }])
  })

  test('two admins sending at once book one voucher', async ({ page, context }) => {
    await approveSubmitted(page)
    await db
      .update(entry)
      .set({ nocfoVoucherId: null, nocfoSyncError: 'An earlier send failed' })
      .where(eq(entry.id, testEntryIds.submitted))
    const other = await context.newPage()
    const buttons = []
    for (const admin of [page, other]) {
      await gotoAdmin(admin)
      await ensureRowExpanded(rowById(admin, testEntryIds.submitted))
      buttons.push(admin.getByRole('button', { name: 'Send to NoCFO' }))
    }
    await Promise.all(buttons.map((button) => button.click()))
    await expect(buttons[0]).toBeHidden()
    await expect(buttons[1]).toBeHidden()
    const vouchers = await fetchFakeNocfoVouchers(NOCFO)
    expect(vouchers).toHaveLength(1)
    expect((await entryRow(testEntryIds.submitted)).nocfoVoucherId).toBe(vouchers[0].id)
  })

  test('a payment linked in nocfo arrives with a sync, and so does its undoing', async ({
    page
  }) => {
    const { row, voucherId } = await approveSubmitted(page)
    const [approvedPdf] = (await fetchFakeNocfoState(NOCFO)).files
    await actInFakeNocfo(NOCFO, voucherId, 'pay', { date: '2025-02-01' })
    await syncFromNocfo(page)
    await expect(statusTag(row, 'PAID')).toBeVisible()
    expect((await entryRow(testEntryIds.submitted)).paidDate).toEqual(new Date('2025-02-01'))
    // The voucher got a new PDF, one that shows the payment date; the old file is gone
    const paidState = await fetchFakeNocfoState(NOCFO)
    expect(paidState.vouchers).toMatchObject([{ id: voucherId, file_names: [expect.any(String)] }])
    expect(paidState.files).toHaveLength(1)
    expect(paidState.files[0].id).not.toBe(approvedPdf.id)

    await actInFakeNocfo(NOCFO, voucherId, 'unpay')
    await syncFromNocfo(page)
    await expect(statusTag(row, 'APPROVED')).toBeVisible()
    expect((await entryRow(testEntryIds.submitted)).paidDate).toBeNull()
  })

  test('a bank payment nocfo matches to the voucher is linked when the page opens', async ({
    page
  }) => {
    const { row, voucherId } = await approveSubmitted(page)
    await actInFakeNocfo(NOCFO, voucherId, 'suggest', { date: '2025-02-03' })
    await gotoAdmin(page)
    await expect(statusTag(row, 'PAID')).toBeVisible()
    expect((await entryRow(testEntryIds.submitted)).paidDate).toEqual(new Date('2025-02-03'))
  })

  test('the pdf button downloads the pdf of the entry', async ({ page }) => {
    const downloading = page.waitForEvent('download')
    await rowById(page, testEntryIds.paid).getByText('PDF', { exact: true }).click()
    expect((await downloading).suggestedFilename()).toMatch(/\.pdf$/)
  })

  test('a paid entry shows the reference of its barcode', async ({ page }) => {
    await ensureRowExpanded(rowById(page, testEntryIds.paid))
    await expect(page.getByText(referenceNumber(testEntryIds.paid))).toBeVisible()
  })

  test('an approved entry shows a bank barcode for paying it', async ({ page }) => {
    const { row } = await approveSubmitted(page)
    await ensureRowExpanded(row)
    await page.getByRole('button', { name: 'Pay' }).first().click()
    const modal = page.getByRole('dialog')
    // Paid comes from NoCFO for this entry, so there is nothing to mark by hand
    await expect(modal.getByRole('button', { name: 'Mark as Paid' })).toBeHidden()
    await expect(modal.getByText('turns paid by itself')).toBeVisible()
    await expect(modal.getByRole('img', { name: 'Bank barcode' })).toBeVisible()
    // Version 4, the IBAN without FI, 10.00 €, a made-up reference, no due date
    await expect(modal.getByText(/^4211234560000078500001000000\d{20}000000$/)).toBeVisible()
  })

  test('the webhook syncs, and only with the right password', async ({ page }) => {
    const { row, voucherId } = await approveSubmitted(page)
    await actInFakeNocfo(NOCFO, voucherId, 'pay', { date: '2025-02-01' })
    expect((await callWebhook('wrong')).status).toBe(401)
    expect((await entryRow(testEntryIds.submitted)).status).toBe('approved')
    expect((await callWebhook('test-webhook-password')).status).toBe(204)
    await gotoAdmin(page)
    await expect(statusTag(row, 'PAID')).toBeVisible()
  })

  test('reset removes the voucher and its file from nocfo', async ({ page }) => {
    const { row } = await approveSubmitted(page)
    await ensureRowExpanded(row)
    await page.getByRole('button', { name: 'Reset' }).first().click()
    await expect(statusTag(row, 'SUBMITTED')).toBeVisible()
    expect(await fetchFakeNocfoState(NOCFO)).toMatchObject({ vouchers: [], files: [] })
    expect((await entryRow(testEntryIds.submitted)).nocfoVoucherId).toBeNull()
  })

  test('an entry whose voucher is paid in nocfo cannot be reset', async ({ page }) => {
    const { row, voucherId } = await approveSubmitted(page)
    await actInFakeNocfo(NOCFO, voucherId, 'pay', { date: '2025-02-01' })
    await syncFromNocfo(page)
    await expect(statusTag(row, 'PAID')).toBeVisible()
    await ensureRowExpanded(row)
    await page.getByRole('button', { name: 'Reset' }).first().click()
    await expect(page.getByText('The voucher is paid in NoCFO')).toBeVisible()
    await expect(statusTag(row, 'PAID')).toBeVisible()
    expect(await fetchFakeNocfoVouchers(NOCFO)).toHaveLength(1)
  })

  test('a paid entry whose voucher vanished from nocfo stays locked', async ({ page }) => {
    const { row, voucherId } = await approveSubmitted(page)
    await actInFakeNocfo(NOCFO, voucherId, 'pay', { date: '2025-02-01' })
    await syncFromNocfo(page)
    await expect(statusTag(row, 'PAID')).toBeVisible()
    await actInFakeNocfo(NOCFO, voucherId, 'delete')
    await syncFromNocfo(page)
    await expect
      .poll(async () => (await entryRow(testEntryIds.submitted)).nocfoSyncError)
      .toBe('The NoCFO voucher no longer exists')
    expect(await entryRow(testEntryIds.submitted)).toMatchObject({
      status: 'paid',
      nocfoVoucherId: voucherId
    })
  })

  test('a voucher deleted in nocfo is flagged and can be sent again', async ({ page }) => {
    const { row, voucherId } = await approveSubmitted(page)
    await actInFakeNocfo(NOCFO, voucherId, 'delete')
    await syncFromNocfo(page)
    await ensureRowExpanded(row)
    await expect(page.getByText('The NoCFO voucher no longer exists')).toBeVisible()

    await page.getByRole('button', { name: 'Send to NoCFO' }).click()
    await expect(page.getByRole('button', { name: 'Send to NoCFO' })).toBeHidden()
    expect(await fetchFakeNocfoVouchers(NOCFO)).toMatchObject([{ total: 1000 }])
  })

  test('sending again replaces a voucher the entry lost track of', async ({ page }) => {
    const { row, voucherId } = await approveSubmitted(page)
    // As after a create whose answer was lost: NoCFO has the voucher, the entry does not
    await db
      .update(entry)
      .set({ nocfoVoucherId: null, nocfoSyncError: 'An earlier send failed' })
      .where(eq(entry.id, testEntryIds.submitted))
    await gotoAdmin(page)
    await ensureRowExpanded(row)
    await page.getByRole('button', { name: 'Send to NoCFO' }).click()
    await expect(page.getByRole('button', { name: 'Send to NoCFO' })).toBeHidden()

    const state = await fetchFakeNocfoState(NOCFO)
    expect(state.vouchers).toHaveLength(1)
    expect(state.vouchers[0].id).not.toBe(voucherId)
    expect(state.files).toHaveLength(1)
    // The same person is one contact, however many vouchers they get
    expect(state.contacts).toHaveLength(1)
  })

  test('editing an item of an approved entry replaces its voucher', async ({ page }) => {
    const { row, voucherId } = await approveSubmitted(page)
    await ensureRowExpanded(row)
    await page.getByRole('button', { name: 'Edit' }).first().click()
    const modal = page.getByRole('dialog')
    await modal.getByLabel('Amount').fill('12.50')
    await modal.getByRole('button', { name: 'OK' }).click()
    await expect(modal).toBeHidden()

    await expect.poll(() => fetchFakeNocfoVouchers(NOCFO)).toMatchObject([{ total: 1250 }])
    const vouchers = await fetchFakeNocfoVouchers(NOCFO)
    expect(vouchers).toHaveLength(1)
    expect(vouchers[0].id).not.toBe(voucherId)
  })

  test('editing a mileage of an approved entry replaces its voucher', async ({ page }) => {
    await db.insert(mileage).values({ ...trip, rate: 0.25, entryId: testEntryIds.submitted })
    const { row } = await approveSubmitted(page)
    await ensureRowExpanded(row)
    // The item comes first, the mileage second
    await page.getByRole('button', { name: 'Edit' }).nth(1).click()
    const modal = page.getByRole('dialog')
    await modal.getByLabel('Distance').fill('200')
    await modal.getByRole('button', { name: 'OK' }).click()
    await expect(modal).toBeHidden()

    await expect
      .poll(() => fetchFakeNocfoVouchers(NOCFO))
      .toMatchObject([{ total: 6000, rows: [{ amount: 1000 }, { amount: 5000 }] }])
  })

  test('the account list comes from nocfo, and choosing one rebooks the voucher', async ({
    page
  }) => {
    const { row } = await approveSubmitted(page)
    await ensureRowExpanded(row)
    await page.getByRole('combobox').first().click()
    // Expense and accrual accounts of the fake; its bank and payables accounts are left out
    await expect(page.getByRole('option')).toHaveText([
      '2951 Muut siirtovelat',
      '4205 Kiltahuone',
      '4300 Matkakulut'
    ])
    await page.getByRole('option', { name: '4300 Matkakulut' }).click()

    await expect
      .poll(async () => (await fetchFakeNocfoVouchers(NOCFO))[0]?.rows[0].account)
      .toBe('4300')
    expect(await fetchFakeNocfoVouchers(NOCFO)).toHaveLength(1)
  })

  test('choosing an account leaves the rows in their order', async ({ page }) => {
    await db.insert(mileage).values(
      ['First trip', 'Second trip', 'Third trip'].map((description, index) => ({
        ...trip,
        description,
        date: new Date(Date.UTC(2025, 0, index + 1)),
        account: null,
        entryId: testEntryIds.submittedSecond
      }))
    )
    await gotoAdmin(page)
    // The table data is cached; a sync refreshes it after the direct database change
    await syncFromNocfo(page)
    await ensureRowExpanded(rowById(page, testEntryIds.submittedSecond))
    const trips = page.getByText(/^Description: \w+ trip$/)
    const inOrder = ['First', 'Second', 'Third'].map((name) => `Description: ${name} trip`)
    await expect(trips).toHaveText(inOrder)
    // The item's account comes first, then those of the trips
    const firstTrip = page.getByRole('combobox').nth(1)
    await firstTrip.click()
    await page.getByRole('option', { name: '4300 Matkakulut' }).click()
    await expect(firstTrip).toContainText('4300')
    await expect(trips).toHaveText(inOrder)
  })

  test('paying an entry without a voucher does not call nocfo', async ({ page }) => {
    const approvedRow = rowById(page, testEntryIds.approved)
    await ensureRowExpanded(approvedRow)
    await page.getByRole('button', { name: 'Pay' }).first().click()
    const modal = page.getByRole('dialog')
    await modal.getByLabel('Payment Date').fill('2025-01-15')
    await modal.getByRole('button', { name: 'Mark as Paid' }).click()
    await expect(statusTag(approvedRow, 'PAID')).toBeVisible()
    expect(await fetchFakeNocfoRequests(NOCFO)).toHaveLength(0)
  })

  test('the incomes register file reports the mileage of a selected paid entry', async ({
    page
  }) => {
    await db.insert(mileage).values({ ...trip, rate: 0.5, entryId: testEntryIds.paid })
    await db.update(entry).set({ govId: '010101A123N' }).where(eq(entry.id, testEntryIds.paid))
    await gotoAdmin(page)
    // The table data is cached; a sync refreshes it after the direct database change
    await syncFromNocfo(page)
    await expect(rowById(page, testEntryIds.paid)).toContainText('80.00')
    await page.getByRole('button', { name: 'Select unreported mileage (1)' }).click()
    const downloading = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Incomes Register file' }).click()
    const file = await downloading
    expect(file.suggestedFilename()).toMatch(/^tulorekisteri-\d{4}-\d{2}-\d{2}\.xml$/)
    const stream = await file.createReadStream()
    const xml = Buffer.concat(await stream.toArray()).toString('utf8')
    expect(xml).toContain(`<ReportId>${testEntryIds.paid}</ReportId>`)
    expect(xml).toContain('<Code>010101A123N</Code>')
    // 100 km at the 0.50 €/km saved on the mileage
    expect(xml).toContain('<Amount>50.00</Amount>')
    expect(xml).toContain('<Kilometers>100</Kilometers>')

    // Reported once, it is not offered again until the mark is cleared
    const row = rowById(page, testEntryIds.paid)
    await ensureRowExpanded(row)
    await expect(page.getByText('Incomes Register file downloaded')).toBeVisible()
    await expect(page.getByRole('button', { name: /unreported/ })).toBeHidden()
    await selectRow(row)
    await expect(page.getByRole('button', { name: 'Archive Selected' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Incomes Register file' })).toBeHidden()
    await page.getByRole('button', { name: 'Clear mark' }).click()
    await expect(page.getByRole('button', { name: 'Select unreported mileage (1)' })).toBeVisible()
    expect((await entryRow(testEntryIds.paid)).incomesRegisterDate).toBeNull()
  })

  // The page was loaded before another admin changed the entry, so it still offers the old buttons
  const STALE = 'The status of the entry has changed'

  test('an entry approved meanwhile cannot be denied', async ({ page }) => {
    await ensureRowExpanded(rowById(page, testEntryIds.submitted))
    await db.update(entry).set({ status: 'approved' }).where(eq(entry.id, testEntryIds.submitted))
    await page.getByRole('button', { name: 'Deny' }).first().click()
    await expect((await fillDenial(page)).getByText(STALE)).toBeVisible()
    expect((await entryRow(testEntryIds.submitted)).status).toBe('approved')
  })

  test('an entry reset meanwhile cannot be paid', async ({ page }) => {
    await ensureRowExpanded(rowById(page, testEntryIds.approved))
    await db.update(entry).set({ status: 'submitted' }).where(eq(entry.id, testEntryIds.approved))
    await page.getByRole('button', { name: 'Pay' }).first().click()
    const modal = page.getByRole('dialog')
    await modal.getByLabel('Payment Date').fill('2025-01-15')
    await modal.getByRole('button', { name: 'Mark as Paid' }).click()
    await expect(modal.getByText(STALE)).toBeVisible()
    expect((await entryRow(testEntryIds.approved)).status).toBe('submitted')
  })

  test('an entry reset meanwhile cannot be archived', async ({ page }) => {
    await ensureRowExpanded(rowById(page, testEntryIds.paid))
    await db.update(entry).set({ status: 'approved' }).where(eq(entry.id, testEntryIds.paid))
    await page.getByRole('button', { name: 'Archive', exact: true }).first().click()
    await expect(page.getByText(STALE)).toBeVisible()
    expect((await entryRow(testEntryIds.paid)).archived).toBe(false)
  })

  test('an entry archived meanwhile cannot be reset, and keeps its voucher', async ({ page }) => {
    const { row, voucherId } = await approveSubmitted(page)
    await ensureRowExpanded(row)
    await db.update(entry).set({ archived: true }).where(eq(entry.id, testEntryIds.submitted))
    await page.getByRole('button', { name: 'Reset' }).first().click()
    await expect(page.getByText(STALE)).toBeVisible()
    expect((await entryRow(testEntryIds.submitted)).status).toBe('approved')
    expect(await fetchFakeNocfoVouchers(NOCFO)).toMatchObject([{ id: voucherId }])
  })

  test('an entry archived meanwhile cannot be edited', async ({ page }) => {
    await ensureRowExpanded(rowById(page, testEntryIds.submitted))
    await page.getByRole('button', { name: 'Edit' }).first().click()
    const modal = page.getByRole('dialog')
    await modal.getByLabel('Description').fill('Changed too late')
    await db.update(entry).set({ archived: true }).where(eq(entry.id, testEntryIds.submitted))
    await modal.getByRole('button', { name: 'OK' }).click()
    await expect(page.getByText(STALE)).toBeVisible()
    const [row] = await db.select().from(item).where(eq(item.id, testItemIds.submitted))
    expect(row.description).toBe('Submitted item')
  })

  test('two admins approving at once book one voucher', async ({ page, context }) => {
    const other = await context.newPage()
    await gotoAdmin(other)
    const modals = await Promise.all([fillApproval(page), fillApproval(other)])
    await expect
      .poll(
        async () => (await Promise.all(modals.map((m) => m.isVisible()))).filter(Boolean).length
      )
      .toBe(1)
    const [voucher, ...extra] = await fetchFakeNocfoVouchers(NOCFO)
    expect(extra).toEqual([])
    expect(await entryRow(testEntryIds.submitted)).toMatchObject({
      status: 'approved',
      nocfoVoucherId: voucher.id
    })
  })

  test('can reset a denied entry', async ({ page }) => {
    const deniedRow = rowById(page, testEntryIds.denied)
    await ensureRowExpanded(deniedRow)
    await page.getByRole('button', { name: 'Reset' }).first().click()

    await ensureRowExpanded(deniedRow)
    await expect(statusTag(deniedRow, 'SUBMITTED')).toBeVisible()
  })

  test('can archive a paid entry', async ({ page }) => {
    const paidRow = rowById(page, testEntryIds.paid)
    await ensureRowExpanded(paidRow)
    await page.getByRole('button', { name: 'Archive', exact: true }).first().click()

    await expect(statusTag(paidRow, 'PAID')).not.toBeVisible()

    await applyArchivedFilter(page)
    await ensureRowExpanded(paidRow)
    await expect(statusTag(paidRow, 'PAID')).toBeVisible()
    await expect(statusTag(paidRow, 'ARCHIVED')).toBeVisible()
  })

  test('shows bulk actions when multiple rows selected', async ({ page }) => {
    await gotoAdmin(page)

    const submittedRows = page.locator(
      `tr[data-row-key="${testEntryIds.submitted}"], tr[data-row-key="${testEntryIds.submittedSecond}"]`
    )

    await selectRow(submittedRows.nth(0))
    await selectRow(submittedRows.nth(1))

    await expect(selectionBanner(page)).toContainText('2 entries selected')
    await expect(page.getByRole('button', { name: /Copy to clipboard/ })).toBeVisible()
  })

  test('bulk approve selected entries', async ({ page }) => {
    const submittedRows = page.locator(
      `tr[data-row-key="${testEntryIds.submitted}"], tr[data-row-key="${testEntryIds.submittedSecond}"]`
    )

    await selectRow(submittedRows.nth(0))
    await selectRow(submittedRows.nth(1))

    await page.getByRole('button', { name: /Approve Selected/ }).click()
    const modal = page.getByRole('dialog')
    await expect(modal.getByRole('heading', { name: 'Approve Entries' })).toBeVisible()
    await modal.getByLabel('Approval Date').fill('2025-01-15')
    await modal.getByLabel('Approval Note').fill('Bulk approval')
    await modal.getByRole('button', { name: 'Approve' }).click()
    await expect(modal).toBeHidden()

    await gotoAdmin(page)
    await expect(statusTag(rowById(page, testEntryIds.submitted), 'APPROVED')).toBeVisible()
    await expect(statusTag(rowById(page, testEntryIds.submittedSecond), 'APPROVED')).toBeVisible()
  })

  test('disables mixed-status selections', async ({ page }) => {
    const submittedRow = rowById(page, testEntryIds.submitted)
    await selectRow(submittedRow)

    const approvedRowCheckbox = rowById(page, testEntryIds.approved).getByRole('checkbox').first()
    await expect(approvedRowCheckbox).toBeDisabled()
  })

  test('copy to clipboard copies selected entry text', async ({ page }) => {
    await gotoAdmin(page)

    const submittedRow = rowById(page, testEntryIds.submitted)
    await selectRow(submittedRow)
    await page.getByRole('button', { name: /Copy to clipboard/ }).click()

    const clipboardText = await page.evaluate(() => navigator.clipboard.readText())
    expect(clipboardText).toContain('Test Submitted')
    expect(clipboardText).toContain('Submitted entry')
  })

  test('filter by status shows only matching rows', async ({ page }) => {
    await applyStatusFilter(page, 'Submitted')

    await expect(rowById(page, testEntryIds.approved)).not.toBeVisible()

    await expect(rowById(page, testEntryIds.submitted)).toBeVisible()
    await expect(rowById(page, testEntryIds.submittedSecond)).toBeVisible()
  })

  test('approve modal shows validation when approval note is empty', async ({ page }) => {
    await gotoAdmin(page)

    const submittedRow = rowById(page, testEntryIds.submitted)
    await ensureRowExpanded(submittedRow)
    await page.getByRole('button', { name: 'Approve' }).first().click()

    const modal = page.getByRole('dialog')
    await expect(modal.getByRole('heading', { name: 'Approve Entries' })).toBeVisible()
    await modal.getByRole('button', { name: 'Approve' }).click()

    await expect(modal.getByText(/Please enter approval note|approval note/)).toBeVisible()
  })

  test('clear filters button appears when filters are applied', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'Reset' })).not.toBeVisible()

    await applyStatusFilter(page, 'Submitted')
    // Wait for filter popover to close
    await expect(page.getByRole('button', { name: 'OK' })).not.toBeVisible()

    await expect(page.getByRole('button', { name: 'Reset' })).toBeVisible()
  })
})
