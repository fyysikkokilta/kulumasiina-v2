import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { eq } from 'drizzle-orm'

import { db } from '@/db'
import { entry, item, mileage } from '@/db/schema'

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
  fetchFakeNocfoClaims,
  fetchFakeNocfoProfile,
  fetchFakeNocfoRequests,
  seedFakeNocfoClaim
} from './utils/fake-nocfo'
import { seedTestData } from './utils/seed'
import { testEntryIds, testItemIds } from './utils/test-data'

const NOCFO = 'http://localhost:55433'

const nocfoRequests = () => fetchFakeNocfoRequests(NOCFO)

const approvedClaimId = async () => {
  const [row] = await db
    .select({ nocfoClaimId: entry.nocfoClaimId })
    .from(entry)
    .where(eq(entry.id, testEntryIds.approved))
  return row.nocfoClaimId
}

const addApprovedMileage = () =>
  db.insert(mileage).values({
    entryId: testEntryIds.approved,
    description: 'Approved trip',
    date: new Date('2025-01-02T10:00:00.000Z'),
    route: 'Otaniemi - Tampere',
    distance: 100,
    plateNo: 'ABC-123',
    account: '4300'
  })

const openPayModal = async (page: Page) => {
  const approvedRow = rowById(page, testEntryIds.approved)
  await ensureRowExpanded(approvedRow)
  await page.getByRole('button', { name: 'Pay' }).first().click()
  const modal = page.getByRole('dialog')
  await modal.getByLabel('Payment Date').fill('2025-01-15')
  return { approvedRow, modal }
}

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

    await ensureRowExpanded(submittedRow)
    await expect(statusTag(submittedRow, 'DENIED')).toBeVisible()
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

  test('pay sends the entry to nocfo as an approved expense claim', async ({ page }) => {
    const { approvedRow, modal } = await openPayModal(page)
    await modal.getByRole('button', { name: 'Mark as Paid' }).click()
    await ensureRowExpanded(approvedRow)
    await expect(statusTag(approvedRow, 'PAID')).toBeVisible()

    const claims = await fetchFakeNocfoClaims(NOCFO)
    expect(claims).toMatchObject([
      {
        status: 'APPROVED',
        name: 'Approved entry',
        payee_name: 'Test Approved',
        payee_iban: 'FI2112345600000785',
        booking_date: '2025-01-15',
        total_amount: 20,
        expenses: [{ amount: 20, pages: 1 }],
        lines: [{ kind: 'EXPENSE', amount: 20, account_id: 11 }]
      }
    ])
    expect(await approvedClaimId()).toBe(claims[0].id)
    expect(await fetchFakeNocfoProfile(NOCFO)).toEqual({ name: '', iban: '' })
  })

  test('pay sends mileages as trips with their own account', async ({ page }) => {
    await addApprovedMileage()
    const { approvedRow, modal } = await openPayModal(page)
    await modal.getByRole('button', { name: 'Mark as Paid' }).click()
    await ensureRowExpanded(approvedRow)
    await expect(statusTag(approvedRow, 'PAID')).toBeVisible()

    expect(await fetchFakeNocfoClaims(NOCFO)).toMatchObject([
      {
        status: 'APPROVED',
        total_amount: 45,
        lines: [
          { kind: 'EXPENSE', amount: 20, account_id: 11 },
          { kind: 'MILEAGE', amount: 25, account_id: 12 }
        ]
      }
    ])
  })

  test('a nocfo mileage rate that differs from ours fails and names both rates', async ({
    page
  }) => {
    await addApprovedMileage()
    await fetch(`${NOCFO}/__rate?value=0.55`, { method: 'POST' })
    const { approvedRow, modal } = await openPayModal(page)
    await modal.getByRole('button', { name: 'Mark as Paid' }).click()
    await expect(modal).toContainText('0.55 €/km')
    await expect(modal).toContainText('0.25 €/km')
    expect(await fetchFakeNocfoClaims(NOCFO)).toHaveLength(0)
    await modal.getByRole('button', { name: 'Cancel' }).click()
    await ensureRowExpanded(approvedRow)
    await expect(statusTag(approvedRow, 'APPROVED')).toBeVisible()
  })

  test('pay without nocfo only marks paid', async ({ page }) => {
    const { approvedRow, modal } = await openPayModal(page)
    await modal.getByRole('checkbox', { name: 'Send to NoCFO' }).click()
    await modal.getByRole('button', { name: 'Mark as Paid' }).click()
    await ensureRowExpanded(approvedRow)
    await expect(statusTag(approvedRow, 'PAID')).toBeVisible()
    expect((await nocfoRequests()).length).toBe(0)
  })

  test('failed nocfo send leaves entry approved and removes the unfinished claim', async ({
    page
  }) => {
    await fetch(`${NOCFO}/__fail-next?resource=approve/`, { method: 'POST' })
    const { approvedRow, modal } = await openPayModal(page)
    await modal.getByRole('button', { name: 'Mark as Paid' }).click()
    await expect(modal).toContainText('Not sent to NoCFO')
    expect(await fetchFakeNocfoClaims(NOCFO)).toHaveLength(0)
    expect(await fetchFakeNocfoProfile(NOCFO)).toEqual({ name: '', iban: '' })
    await modal.getByRole('button', { name: 'Cancel' }).click()
    await ensureRowExpanded(approvedRow)
    await expect(statusTag(approvedRow, 'APPROVED')).toBeVisible()
  })

  test('retry after a lost response reuses the approved nocfo claim', async ({ page }) => {
    const claimId = await seedFakeNocfoClaim(NOCFO, 'APPROVED')
    await db.update(entry).set({ nocfoClaimId: claimId }).where(eq(entry.id, testEntryIds.approved))

    const { approvedRow, modal } = await openPayModal(page)
    await modal.getByRole('button', { name: 'Mark as Paid' }).click()
    await ensureRowExpanded(approvedRow)
    await expect(statusTag(approvedRow, 'PAID')).toBeVisible()
    expect((await fetchFakeNocfoClaims(NOCFO)).map((c) => c.id)).toEqual([claimId])
  })

  test('an unfinished earlier nocfo claim is replaced', async ({ page }) => {
    const staleId = await seedFakeNocfoClaim(NOCFO, 'AWAITING_APPROVAL')
    await db.update(entry).set({ nocfoClaimId: staleId }).where(eq(entry.id, testEntryIds.approved))

    const { approvedRow, modal } = await openPayModal(page)
    await modal.getByRole('button', { name: 'Mark as Paid' }).click()
    await ensureRowExpanded(approvedRow)
    await expect(statusTag(approvedRow, 'PAID')).toBeVisible()
    const claims = await fetchFakeNocfoClaims(NOCFO)
    expect(claims).toMatchObject([{ status: 'APPROVED', total_amount: 20 }])
    expect(claims[0].id).not.toBe(staleId)
  })

  test('pressing pay again after a partial failure retries only the failed entry', async ({
    page
  }) => {
    // A second approved entry with another payee; approved through the UI so the table refreshes
    await db
      .update(entry)
      .set({ iban: 'FI4950009420028730' })
      .where(eq(entry.id, testEntryIds.submittedSecond))
    await db.update(item).set({ account: '4205' }).where(eq(item.id, testItemIds.submittedSecond))
    const secondRow = rowById(page, testEntryIds.submittedSecond)
    await ensureRowExpanded(secondRow)
    await page.getByRole('button', { name: 'Approve', exact: true }).first().click()
    const approveModal = page.getByRole('dialog')
    await approveModal.getByLabel('Approval Date').fill('2025-01-15')
    await approveModal.getByLabel('Approval Note').fill('Second payee')
    await approveModal.getByRole('button', { name: 'Approve' }).click()
    await expect(approveModal).toBeHidden()
    await expect(statusTag(secondRow, 'APPROVED')).toBeVisible()

    await selectRow(rowById(page, testEntryIds.approved))
    await selectRow(secondRow)
    await page.getByRole('button', { name: 'Mark as Paid' }).click()
    const modal = page.getByRole('dialog')
    await modal.getByLabel('Payment Date').fill('2025-01-15')

    await fetch(`${NOCFO}/__fail-next?resource=approve/`, { method: 'POST' })
    await modal.getByRole('button', { name: 'Mark as Paid' }).click()
    await expect(modal).toContainText('Not sent to NoCFO')
    await modal.getByRole('button', { name: 'Mark as Paid' }).click()
    await expect(modal).toBeHidden()

    for (const id of [testEntryIds.approved, testEntryIds.submittedSecond]) {
      const row = rowById(page, id)
      await ensureRowExpanded(row)
      await expect(statusTag(row, 'PAID')).toBeVisible()
    }
  })

  test('unknown account fails the entry and names the account', async ({ page }) => {
    await db.update(item).set({ account: '9999' }).where(eq(item.id, testItemIds.approved))
    const { approvedRow, modal } = await openPayModal(page)
    await modal.getByRole('button', { name: 'Mark as Paid' }).click()
    await expect(modal).toContainText('9999')
    await modal.getByRole('button', { name: 'Cancel' }).click()
    await ensureRowExpanded(approvedRow)
    await expect(statusTag(approvedRow, 'APPROVED')).toBeVisible()
  })

  test('paying an already paid entry shows an error and does not call nocfo', async ({ page }) => {
    const { modal } = await openPayModal(page)
    await db.update(entry).set({ status: 'paid' }).where(eq(entry.id, testEntryIds.approved))
    await modal.getByRole('button', { name: 'Mark as Paid' }).click()
    await expect(modal).toContainText('Approved entry')
    expect(await nocfoRequests()).toHaveLength(0)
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
