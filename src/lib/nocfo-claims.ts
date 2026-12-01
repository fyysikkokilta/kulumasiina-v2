import type { EntryWithItemsAndMileages } from '@/db/types'
import { env } from '@/lib/env'
import { calculateFormEntriesTotal } from '@/utils/entry-total-utils'

// NoCFO's maxLength limits
const MAX_CLAIM_NAME_LENGTH = 128
const MAX_TEXT_LENGTH = 256
const HIGH_SURROGATE_START = 0xd8_00
const HIGH_SURROGATE_END = 0xdb_ff

export type ClaimExpense = {
  merchant: string
  description: string
  purchaseDate: string
  amountCents: number
  account: string | null
  /** The receipt first: NoCFO needs a file to create the expense, the rest become its pages */
  attachments: Array<{ id: string; fileId: string; filename: string }>
}

export type ClaimTrip = {
  description: string
  legDescription: string
  route: string
  km: string
  startAt: string
  endAt: string
  account: string | null
}

/** The lines of a submitted NoCFO claim do not match what was sent */
export class ClaimLinesError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ClaimLinesError'
  }
}

export function toCents(euros: number): number {
  return Math.round(euros * 100)
}

// Cut at a code unit boundary without leaving half of a surrogate pair
function truncate(s: string, length: number): string {
  if (s.length <= length) {
    return s
  }
  const last = s.charCodeAt(length - 1)
  const splitsPair = last >= HIGH_SURROGATE_START && last <= HIGH_SURROGATE_END
  return s.slice(0, splitsPair ? length - 1 : length)
}

const helsinkiDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Helsinki' })

/** `YYYY-MM-DD` in Finnish time, like the dates on the PDF */
export const isoDate = (date: Date) => helsinkiDate.format(date)

export const claimName = (entry: { title: string }) => truncate(entry.title, MAX_CLAIM_NAME_LENGTH)

export const entryTotalCents = (entry: EntryWithItemsAndMileages) =>
  toCents(calculateFormEntriesTotal(entry.items, entry.mileages))

/** One expense per item; items whose receipts sum to zero are skipped */
export function claimExpenses(entry: EntryWithItemsAndMileages): Array<ClaimExpense> {
  return entry.items.flatMap((item) => {
    const receipts = item.attachments.filter((a) => !a.isNotReceipt)
    const others = item.attachments.filter((a) => a.isNotReceipt)
    const amountCents = toCents(receipts.reduce((sum, a) => sum + (a.value ?? 0), 0))
    if (amountCents === 0) {
      return []
    }
    return [
      {
        merchant: truncate(item.description, MAX_TEXT_LENGTH),
        description: item.description,
        purchaseDate: isoDate(item.date),
        amountCents,
        account: item.account || null,
        attachments: [...receipts, ...others].map((a) => ({
          id: a.id,
          fileId: a.fileId,
          filename: a.filename
        }))
      }
    ]
  })
}

/**
 * One trip with one leg per mileage. Kulumasiina knows only the day, so the trip
 * is a fixed hour of it: long enough for NoCFO to accept, too short for a per diem.
 */
export function claimTrips(entry: EntryWithItemsAndMileages): Array<ClaimTrip> {
  return entry.mileages.map((mileage) => {
    const day = isoDate(mileage.date)
    return {
      description: truncate(mileage.description, MAX_TEXT_LENGTH),
      legDescription: truncate(mileage.plateNo, MAX_TEXT_LENGTH),
      route: mileage.route,
      // The column is a float4: without rounding 12.3 km reads back as 12.300000190734863
      km: String(Math.round(mileage.distance * 100) / 100),
      startAt: `${day}T12:00:00Z`,
      endAt: `${day}T13:00:00Z`,
      account: mileage.account || null
    }
  })
}

/** Kulumasiina's rate; NoCFO computes mileage amounts from its own */
export const mileageRate = () => env.NEXT_PUBLIC_MILEAGE_REIMBURSEMENT_RATE

export function entriesMissingAccounts(entries: Array<EntryWithItemsAndMileages>): Array<string> {
  return entries.flatMap((e) =>
    [...e.items, ...e.mileages].some((row) => !row.account) ? [e.id] : []
  )
}

export const accountNumbersOf = (entry: EntryWithItemsAndMileages) =>
  [...claimExpenses(entry), ...claimTrips(entry)].flatMap((row) =>
    row.account ? [row.account] : []
  )

type ClaimLine = { id: number; kind: string; amount: number; expense_id: number | null }

/**
 * Which account each line of a submitted claim gets. Expense lines name their
 * expense; mileage lines carry no trip id, so they pair with the trips in order.
 */
export function lineAccounts(
  lines: Array<ClaimLine>,
  expenseAccounts: Map<number, string>,
  tripAccounts: Array<string>
): Map<string, Array<number>> {
  const mileageLines = lines.filter((line) => line.kind === 'MILEAGE')
  if (mileageLines.length !== tripAccounts.length) {
    throw new ClaimLinesError(
      `Expected ${tripAccounts.length} mileage lines, NoCFO has ${mileageLines.length}`
    )
  }
  const pairs = lines.flatMap((line): Array<[string, number]> => {
    if (line.kind === 'MILEAGE') {
      return [[tripAccounts[mileageLines.indexOf(line)], line.id]]
    }
    const account = line.expense_id === null ? undefined : expenseAccounts.get(line.expense_id)
    if (line.kind === 'EXPENSE' && account !== undefined) {
      return [[account, line.id]]
    }
    if (line.amount === 0) {
      return []
    }
    throw new ClaimLinesError(`Unexpected NoCFO claim line ${line.id} of kind ${line.kind}`)
  })
  return pairs.reduce(
    (byAccount, [account, lineId]) =>
      new Map(byAccount).set(account, [...(byAccount.get(account) ?? []), lineId]),
    new Map<string, Array<number>>()
  )
}
