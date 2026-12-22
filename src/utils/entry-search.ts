import { referenceNumber } from '@/utils/bank-barcode'
import { toCents } from '@/utils/entry-total-utils'

/**
 * Whether the entry has this sum or barcode reference, written as on a bank statement:
 * the sum with a comma or a point, spaces and a minus, the reference with leading zeros.
 */
export function matchesSearch(entry: { id: string; total: number }, query: string): boolean {
  const text = query
    .replaceAll(/[\s€]/g, '')
    .replace(/^[-−+]/, '')
    .replace(',', '.')
  if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    return false
  }
  return (
    toCents(Number(text)) === toCents(entry.total) ||
    text.replace(/^0+/, '') === referenceNumber(entry.id)
  )
}
