import type { EntryWithItemsAndMileages } from '@/db/types'
import { rateOf } from '@/utils/entry-total-utils'

// NoCFO's maxLength of a voucher description
const MAX_DESCRIPTION_LENGTH = 256
const MAX_ROW_LENGTH = 256
const HIGH_SURROGATE_START = 0xd8_00
const HIGH_SURROGATE_END = 0xdb_ff

export type VoucherRow = { account: string | null; description: string; amountCents: number }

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

/**
 * One row per item and per mileage, in cents. Items whose receipts sum to zero are
 * left out. `currentRate` prices a mileage saved before rates were stored.
 */
export function voucherRows(
  entry: EntryWithItemsAndMileages,
  currentRate: number
): Array<VoucherRow> {
  const items = entry.items.map((item) => ({
    account: item.account || null,
    description: truncate(item.description, MAX_ROW_LENGTH),
    amountCents: toCents(
      item.attachments.reduce((sum, a) => sum + (a.isNotReceipt ? 0 : (a.value ?? 0)), 0)
    )
  }))
  const mileages = entry.mileages.map((mileage) => ({
    account: mileage.account || null,
    description: truncate(
      `Kilometrikorvaus: ${mileage.description}, ${mileage.route}, ${mileage.distance} km, ${mileage.plateNo}`,
      MAX_ROW_LENGTH
    ),
    amountCents: toCents(mileage.distance * rateOf(mileage, currentRate))
  }))
  return [...items, ...mileages].filter((row) => row.amountCents > 0)
}

/**
 * The voucher text: the title, who is paid and where to. A voucher has no field for a
 * bank account, and the entry id at the end is how the voucher is found again.
 */
/** The text that ends the description of the entry's voucher, and of no other voucher */
export const voucherMarker = (entryId: string) => `Kulumasiina ${entryId}`

export function voucherDescription(entry: EntryWithItemsAndMileages): string {
  const iban = entry.iban.replaceAll(/\s/g, '').toUpperCase()
  const tail = ` · ${iban} · ${voucherMarker(entry.id)}`
  const head = truncate(`${entry.title} · ${entry.name}`, MAX_DESCRIPTION_LENGTH - tail.length)
  return head + tail
}
