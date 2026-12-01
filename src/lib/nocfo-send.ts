import sharp from 'sharp'

import type { EntryWithItemsAndMileages } from '@/db/types'
import {
  addExpense,
  addExpensePage,
  addLeg,
  addTrip,
  approveClaim,
  clearPayeeProfile,
  createClaim,
  deleteClaim,
  getClaim,
  rejectClaim,
  savePayeeProfile,
  setLineAccount,
  submitClaim,
  updateClaim
} from '@/lib/nocfo'
import type { NocfoFile } from '@/lib/nocfo'
import {
  claimExpenses,
  claimName,
  claimTrips,
  entryTotalCents,
  isoDate,
  lineAccounts,
  mileageRate,
  toCents
} from '@/lib/nocfo-claims'
import type { ClaimExpense } from '@/lib/nocfo-claims'
import { getFile } from '@/lib/storage'
import { AttachmentStorageError } from '@/utils/pdf-utils'
import { isPdf } from '@/utils/validation'

const DISCARD_REASON = 'Kulumasiina: sending failed, claim is sent again'

/** NoCFO's own mileage rate differs from Kulumasiina's, so the amounts would differ */
export class MileageRateError extends Error {
  readonly rate: number

  constructor(rate: number) {
    super(`NoCFO applied mileage rate ${rate}, expected ${mileageRate()}`)
    this.name = 'MileageRateError'
    this.rate = rate
  }
}

export class TotalMismatchError extends Error {
  constructor(nocfoCents: number, expectedCents: number) {
    super(`NoCFO claim total is ${nocfoCents} cents, expected ${expectedCents}`)
    this.name = 'TotalMismatchError'
  }
}

/** The submitted claim carries another payee: the shared profile changed under us */
export class PayeeMismatchError extends Error {
  constructor() {
    super('NoCFO claim was submitted with a different payee IBAN')
    this.name = 'PayeeMismatchError'
  }
}

const cleanIban = (iban: string) => iban.replaceAll(/\s/g, '').toUpperCase()

// ponytail: in-process lock. The payee profile is one shared slot per NoCFO user, so
// sends must not interleave, and it is also what stops two Pay presses from sending the
// same entry twice. Use a Postgres advisory lock if the app ever runs as several
// instances: PayeeMismatchError catches a swapped profile there, but not a double send.
let profileQueue: Promise<unknown> = Promise.resolve()

export function withPayeeProfileLock<T>(run: () => Promise<T>): Promise<T> {
  const result = profileQueue.then(run, run)
  profileQueue = result.catch(() => undefined)
  return result
}

async function readAttachment(
  entryId: string,
  attachment: ClaimExpense['attachments'][number]
): Promise<NocfoFile> {
  const context = {
    entryId,
    attachmentId: attachment.id,
    fileId: attachment.fileId,
    filename: attachment.filename
  }
  const data = await getFile(attachment.fileId).catch((error: unknown) => {
    throw new AttachmentStorageError({ ...context, cause: error })
  })
  if (!data || data.length === 0) {
    throw new AttachmentStorageError(context)
  }
  const baseName = attachment.filename.replace(/\.[^.]*$/, '')
  // Stored images are WebP; NoCFO is only known to take PDF and PNG
  return isPdf(data)
    ? { name: `${baseName}.pdf`, type: 'application/pdf', data }
    : { name: `${baseName}.png`, type: 'image/png', data: await sharp(data).png().toBuffer() }
}

/** NoCFO expense id of each sent item, with the item's account */
async function addExpenses(
  claimId: number,
  entry: EntryWithItemsAndMileages
): Promise<Map<number, string>> {
  const accounts = new Map<number, string>()
  for (const expense of claimExpenses(entry)) {
    const [receipt, ...pages] = await Promise.all(
      expense.attachments.map((a) => readAttachment(entry.id, a))
    )
    const expenseId = await addExpense(claimId, expense, receipt)
    for (const page of pages) {
      await addExpensePage(claimId, expenseId, page)
    }
    accounts.set(expenseId, expense.account ?? '')
  }
  return accounts
}

/** The accounts of the sent mileages, in the order their lines appear on the claim */
async function addTrips(claimId: number, entry: EntryWithItemsAndMileages): Promise<Array<string>> {
  const accounts: Array<string> = []
  for (const trip of claimTrips(entry)) {
    const tripId = await addTrip(claimId, trip)
    const rate = await addLeg(claimId, tripId, {
      route: trip.route,
      description: trip.legDescription,
      departureAt: trip.startAt,
      arrivalAt: trip.endAt,
      km: trip.km
    })
    if (rate !== mileageRate()) {
      throw new MileageRateError(rate)
    }
    accounts.push(trip.account ?? '')
  }
  return accounts
}

async function sendNewClaim(
  claimId: number,
  entry: EntryWithItemsAndMileages,
  paidDate: Date,
  accountIds: Map<string, number>
): Promise<void> {
  await updateClaim(claimId, {
    name: claimName(entry),
    messageToApprover: `Kulumasiina ${entry.id}`
  })
  const expenseAccounts = await addExpenses(claimId, entry)
  const tripAccounts = await addTrips(claimId, entry)

  const submitted = await submitClaim(claimId)
  if (cleanIban(submitted.payee_iban) !== cleanIban(entry.iban)) {
    throw new PayeeMismatchError()
  }
  // ponytail: NoCFO rounds per line, Kulumasiina once per entry, so a cent can differ.
  // Such an entry fails here; spread the residual over the lines if it ever happens.
  const nocfoCents = toCents(submitted.total_amount)
  if (nocfoCents !== entryTotalCents(entry)) {
    throw new TotalMismatchError(nocfoCents, entryTotalCents(entry))
  }

  for (const [account, lineIds] of lineAccounts(submitted.lines, expenseAccounts, tripAccounts)) {
    const accountId = accountIds.get(account)
    if (accountId === undefined) {
      throw new Error(`No NoCFO account id for account ${account}`)
    }
    await setLineAccount(claimId, accountId, lineIds)
  }
  await approveClaim(claimId, isoDate(paidDate))
}

/** Removes a claim that is not approved yet. An approved claim is left alone. */
async function discardClaim(claimId: number): Promise<void> {
  const claim = await getClaim(claimId)
  if (claim?.status === 'AWAITING_APPROVAL') {
    await rejectClaim(claimId, DISCARD_REASON)
  }
  if (claim?.status === 'AWAITING_APPROVAL' || claim?.status === 'DRAFT') {
    await deleteClaim(claimId)
  }
}

async function sendWithProfile(
  entry: EntryWithItemsAndMileages,
  paidDate: Date,
  accountIds: Map<string, number>,
  saveClaimId: (claimId: number) => Promise<void>
): Promise<number> {
  const claimId = await createClaim()
  await saveClaimId(claimId)
  try {
    await sendNewClaim(claimId, entry, paidDate, accountIds)
  } catch (error) {
    // Best effort: the next attempt discards whatever is left, through the saved claim id
    await discardClaim(claimId).catch((discardError: unknown) => {
      console.error('Failed to discard NoCFO claim', claimId, discardError)
    })
    throw error
  }
  return claimId
}

/**
 * Sends the entry as an approved NoCFO expense claim and returns the claim id.
 * `saveClaimId` runs as soon as the claim exists, so a later attempt can find it:
 * a claim that was already approved is reused, an unfinished one is replaced.
 */
export async function sendEntryToNocfo(
  entry: EntryWithItemsAndMileages,
  paidDate: Date,
  accountIds: Map<string, number>,
  saveClaimId: (claimId: number) => Promise<void>
): Promise<number> {
  if (entry.nocfoClaimId !== null) {
    const earlier = await getClaim(entry.nocfoClaimId)
    if (earlier?.status === 'APPROVED' || earlier?.status === 'PAID') {
      return earlier.id
    }
    await discardClaim(entry.nocfoClaimId)
  }

  await savePayeeProfile({ name: entry.name, iban: cleanIban(entry.iban) })
  try {
    return await sendWithProfile(entry, paidDate, accountIds, saveClaimId)
  } finally {
    // The payee must not linger in the token owner's profile. Best effort: the next
    // send overwrites it anyway, so a failure here does not fail the send.
    await clearPayeeProfile().catch((clearError: unknown) => {
      console.error('Failed to clear the NoCFO payee profile', clearError)
    })
  }
}
