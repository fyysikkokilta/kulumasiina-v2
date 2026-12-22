import { and, eq, isNull } from 'drizzle-orm'

import { getSettings } from '@/data/getSettings'
import { db } from '@/db'
import { entry, mileage } from '@/db/schema'
import type { EntryWithItemsAndMileages } from '@/db/types'
import {
  contactIdFor,
  createVoucher,
  deleteFile,
  deleteVoucher,
  findAccount,
  getVoucher,
  NocfoError,
  payablesAccountId,
  searchVoucherIds,
  setVoucherFiles,
  uploadFile
} from '@/lib/nocfo'
import type { VoucherRow } from '@/lib/nocfo-vouchers'
import { isoDate, voucherDescription, voucherMarker, voucherRows } from '@/lib/nocfo-vouchers'
import { generateCombinedPDF, generatePartsFromEntry } from '@/utils/pdf-utils'

const MAX_ERROR_LENGTH = 300
const SERVER_ERROR = 500

/** A voucher with its payment linked is settled in the books: it is no longer replaced or removed */
export class VoucherPaidError extends Error {
  constructor() {
    super('The NoCFO voucher is already paid')
    this.name = 'VoucherPaidError'
  }
}

export class NothingToPayError extends Error {
  constructor() {
    super('Nothing to send to NoCFO: every amount is zero')
    this.name = 'NothingToPayError'
  }
}

/** NoCFO books every row to an account, so every row needs one */
export class MissingAccountError extends Error {
  constructor() {
    super('A row has no bookkeeping account')
    this.name = 'MissingAccountError'
  }
}

export class UnknownAccountError extends Error {
  accounts: Array<string>

  constructor(accounts: Array<string>) {
    super(`NoCFO has no account ${accounts.join(', ')}`)
    this.name = 'UnknownAccountError'
    this.accounts = accounts
  }
}

export class NoPayablesAccountError extends Error {
  constructor() {
    super('The NoCFO business has no accounts payable account')
    this.name = 'NoPayablesAccountError'
  }
}

/** A mileage has no saved rate and NoCFO did not give the current one */
export class UnknownRateError extends Error {
  constructor() {
    super('The mileage rate could not be read from NoCFO')
    this.name = 'UnknownRateError'
  }
}

/** The create was sent but not confirmed, and no voucher was found to remove */
export class UnconfirmedVoucherError extends Error {
  constructor(cause: unknown) {
    super(
      'NoCFO did not confirm the voucher and may have kept it. Approving, sending, denying or resetting the entry removes it.',
      { cause }
    )
    this.name = 'UnconfirmedVoucherError'
  }
}

/**
 * The PDF an admin downloads: the claim, its approval and every receipt. A mileage
 * claim carries the payee's personal identity code, as the downloaded PDF does.
 */
async function voucherPdf(e: EntryWithItemsAndMileages, currentRate: number) {
  const { filename, data } = await generateCombinedPDF(
    e.id,
    e.status,
    e.name,
    e.iban,
    e.govId,
    e.submissionDate,
    e.title,
    await generatePartsFromEntry(e, currentRate),
    e.approvalNote,
    e.approvalDate,
    e.paidDate,
    e.rejectionDate,
    e.rejectionNote
  )
  return { name: filename, type: 'application/pdf', data }
}

/** The NoCFO id of each account number the rows use */
async function accountIds(rows: Array<VoucherRow>): Promise<Map<string, number>> {
  const numbers = [...new Set(rows.flatMap((row) => row.account ?? []))]
  if (numbers.length === 0 || rows.some((row) => row.account === null)) {
    throw new MissingAccountError()
  }
  const found = await Promise.all(numbers.map((number) => findAccount(number)))
  const unknown = numbers.filter((_, index) => found[index] === null)
  if (unknown.length > 0) {
    throw new UnknownAccountError(unknown)
  }
  return new Map(found.flatMap((account) => (account ? [[account.number, account.id]] : [])))
}

/**
 * Swaps the PDF of a voucher for one that shows the entry as it is now, such as with
 * its payment date. The voucher itself and its payment link are left alone.
 */
export async function replaceVoucherPdf(
  e: EntryWithItemsAndMileages,
  voucherId: number,
  oldFileIds: Array<number>
): Promise<void> {
  const { mileageRate } = await getSettings()
  const fileId = await uploadFile(await voucherPdf(e, mileageRate))
  try {
    await setVoucherFiles(voucherId, [fileId])
  } catch (error) {
    await deleteFile(fileId).catch((cleanupError: unknown) => {
      console.error('Failed to delete the uploaded NoCFO file', fileId, cleanupError)
    })
    throw error
  }
  for (const oldFileId of oldFileIds) {
    await deleteFile(oldFileId)
  }
}

/** Deletes an unpaid voucher and its files. One that is already gone is fine. */
export async function removeVoucher(voucherId: number): Promise<void> {
  const voucher = await getVoucher(voucherId)
  if (!voucher) {
    return
  }
  if (voucher.paid) {
    throw new VoucherPaidError()
  }
  await deleteVoucher(voucherId)
  for (const fileId of voucher.attachmentIds) {
    await deleteFile(fileId)
  }
}

/**
 * Removes the vouchers that carry the entry's id in their text: one is there when a
 * create went through but its answer was lost. Returns how many there were.
 */
export async function removeLostVouchers(entryId: string): Promise<number> {
  const voucherIds = await searchVoucherIds(voucherMarker(entryId))
  for (const voucherId of voucherIds) {
    await removeVoucher(voucherId)
  }
  return voucherIds.length
}

/** Decides how a failed create ends: NoCFO may have made the voucher without us hearing of it */
async function afterFailedCreate(entryId: string, error: unknown): Promise<Error> {
  if (error instanceof NocfoError && error.status < SERVER_ERROR) {
    return error
  }
  const removed = await removeLostVouchers(entryId).catch((cleanupError: unknown) => {
    console.error('Failed to look for a lost NoCFO voucher', entryId, cleanupError)
    return 0
  })
  return removed > 0 && error instanceof Error ? error : new UnconfirmedVoucherError(error)
}

/**
 * Books the entry in NoCFO as a purchase on credit and returns the voucher id. Any
 * earlier voucher of the entry is replaced: the stored one, and a lost one.
 */
export async function sendVoucher(e: EntryWithItemsAndMileages): Promise<number> {
  const { mileageRate, rateIsCurrent } = await getSettings()
  if (!rateIsCurrent && e.mileages.some((m) => m.rate === null)) {
    throw new UnknownRateError()
  }
  const rows = voucherRows(e, mileageRate)
  if (rows.length === 0) {
    throw new NothingToPayError()
  }
  const idOf = await accountIds(rows)
  const payables = await payablesAccountId()
  if (payables === null) {
    throw new NoPayablesAccountError()
  }
  // Built before the old voucher is removed, so a broken attachment leaves that one in place
  const pdf = await voucherPdf(e, mileageRate)
  if (e.nocfoVoucherId !== null) {
    await removeVoucher(e.nocfoVoucherId)
  }
  await removeLostVouchers(e.id)
  // From here on the entry keeps the rate it is booked at
  await db
    .update(mileage)
    .set({ rate: mileageRate })
    .where(and(eq(mileage.entryId, e.id), isNull(mileage.rate)))
  const contactId = await contactIdFor(e.name)
  const fileId = await uploadFile(pdf)
  try {
    return await createVoucher({
      date: isoDate(e.approvalDate ?? new Date()),
      description: voucherDescription(e),
      contactId,
      attachmentIds: [fileId],
      payablesAccountId: payables,
      rows: rows.map((row) => ({
        accountId: idOf.get(row.account ?? '') ?? 0,
        description: row.description,
        amountCents: row.amountCents
      }))
    })
  } catch (error) {
    const outcome = await afterFailedCreate(e.id, error)
    await deleteFile(fileId).catch((cleanupError: unknown) => {
      console.error('Failed to delete the uploaded NoCFO file', fileId, cleanupError)
    })
    throw outcome
  }
}

function describe(error: unknown): string {
  const text =
    error instanceof NocfoError
      ? `NoCFO answered ${error.status}: ${error.body}`
      : error instanceof Error
        ? error.message
        : String(error)
  return text.slice(0, MAX_ERROR_LENGTH)
}

/**
 * Makes the NoCFO voucher of an approved entry match the entry, after an edit or a
 * failed send. Never throws: a failure is stored on the entry and returned.
 */
export async function pushEntry(entryId: string): Promise<string | null> {
  const e = await db.query.entry.findFirst({
    where: { id: entryId },
    with: { items: { with: { attachments: true } }, mileages: true }
  })
  if (!e || e.status !== 'approved') {
    return null
  }
  try {
    const nocfoVoucherId = await sendVoucher(e)
    await db.update(entry).set({ nocfoVoucherId, nocfoSyncError: null }).where(eq(entry.id, e.id))
    return null
  } catch (error) {
    const detail = error instanceof NocfoError ? { status: error.status, body: error.body } : error
    console.error('Failed to send entry to NoCFO', entryId, detail)
    const failure = describe(error)
    await db.update(entry).set({ nocfoSyncError: failure }).where(eq(entry.id, e.id))
    return failure
  }
}
