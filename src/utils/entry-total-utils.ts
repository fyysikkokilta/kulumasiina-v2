import type { NewAttachment, NewMileage } from '@/db/types'

/**
 * Minimal shapes for calculating entry totals (items/mileages from admin or form).
 */
export type ItemLike = {
  attachments: Array<Pick<NewAttachment, 'value' | 'isNotReceipt'>>
}

export type MileageLike = Pick<NewMileage, 'distance' | 'rate'>

const CENTS_IN_EURO = 100

export const toCents = (euros: number) => Math.round(euros * CENTS_IN_EURO)

/**
 * Euros of a sum in which each row is rounded to cents first. NoCFO books row by row, so
 * a total rounded only at the end could differ from the voucher and never cover it.
 */
const sumOfRows = (rows: Array<number>) =>
  rows.reduce((cents, euros) => cents + toCents(euros), 0) / CENTS_IN_EURO

/** Sum of attachment values (excluding isNotReceipt) across items */
export function itemTotal(items: Array<ItemLike>) {
  return sumOfRows(
    items.map((item) =>
      item.attachments.reduce((sum, a) => sum + (a.isNotReceipt ? 0 : (a.value ?? 0)), 0)
    )
  )
}

/**
 * The €/km of a mileage: the rate saved when it was submitted. A mileage still in the
 * form, or one submitted while NoCFO could not be reached, has none and gets the current rate.
 */
export const rateOf = (mileage: Pick<MileageLike, 'rate'>, currentRate: number) =>
  mileage.rate ?? currentRate

/** Sum of distance × rate across mileages */
export function mileageTotal(mileages: Array<MileageLike>, currentRate: number) {
  return sumOfRows(mileages.map((m) => m.distance * rateOf(m, currentRate)))
}

/** Total for an array of form entries (item or mileage per entry) */
export function calculateFormEntriesTotal(
  items: Array<ItemLike>,
  mileages: Array<MileageLike>,
  currentRate: number
) {
  return itemTotal(items) + mileageTotal(mileages, currentRate)
}
