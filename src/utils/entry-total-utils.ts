import type { NewAttachment, NewMileage } from '@/db/types'

/**
 * Minimal shapes for calculating entry totals (items/mileages from admin or form).
 */
export type ItemLike = {
  attachments: Array<Pick<NewAttachment, 'value' | 'isNotReceipt'>>
}

export type MileageLike = Pick<NewMileage, 'distance' | 'rate'>

/** Sum of attachment values (excluding isNotReceipt) across items */
export function itemTotal(items: Array<ItemLike>) {
  return items.reduce((acc, item) => {
    return acc + item.attachments.reduce((sum, a) => sum + (a.isNotReceipt ? 0 : (a.value ?? 0)), 0)
  }, 0)
}

/**
 * The €/km of a mileage: the rate saved when it was submitted. A mileage still in the
 * form, or one saved before rates were stored, has none and gets the current rate.
 */
export const rateOf = (mileage: Pick<MileageLike, 'rate'>, currentRate: number) =>
  mileage.rate ?? currentRate

/** Sum of distance × rate across mileages */
export function mileageTotal(mileages: Array<MileageLike>, currentRate: number) {
  return mileages.reduce((acc, m) => acc + m.distance * rateOf(m, currentRate), 0)
}

/** Total for an array of form entries (item or mileage per entry) */
export function calculateFormEntriesTotal(
  items: Array<ItemLike>,
  mileages: Array<MileageLike>,
  currentRate: number
) {
  return itemTotal(items) + mileageTotal(mileages, currentRate)
}
