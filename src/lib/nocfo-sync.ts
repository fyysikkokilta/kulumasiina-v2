import { and, eq } from 'drizzle-orm'

import { db } from '@/db'
import { entry } from '@/db/schema'
import type { EntryWithItemsAndMileages } from '@/db/types'
import { getVoucher, linkSuggestedPayment } from '@/lib/nocfo'
import type { NocfoVoucher } from '@/lib/nocfo'
import { replaceVoucherPdf } from '@/lib/nocfo-send'

const MISSING_VOUCHER = 'The NoCFO voucher no longer exists'

type Change = Partial<typeof entry.$inferInsert>

/**
 * Writes the change only if the entry still has the status and the voucher the sync
 * read: an admin may have reset or resent it while NoCFO was being asked.
 */
async function change(e: EntryWithItemsAndMileages, voucherId: number, set: Change) {
  const rows = await db
    .update(entry)
    .set(set)
    .where(and(eq(entry.id, e.id), eq(entry.status, e.status), eq(entry.nocfoVoucherId, voucherId)))
    .returning({ id: entry.id })
  return rows.length > 0
}

/** The PDF in NoCFO shows the payment date, so it is rebuilt when that date changes */
async function refreshPdf(e: EntryWithItemsAndMileages, voucher: NocfoVoucher) {
  // ponytail: a failed swap is only logged and the old PDF stays; store it on the
  // entry and offer a retry if stale PDFs ever turn up.
  await replaceVoucherPdf(e, voucher.id, voucher.attachmentIds).catch((error: unknown) => {
    console.error('Failed to replace the NoCFO voucher PDF', e.id, error)
  })
}

/** Returns whether the entry was changed */
async function syncEntry(e: EntryWithItemsAndMileages, voucherId: number): Promise<boolean> {
  const found = await getVoucher(voucherId)
  // The treasurer pays in the bank; the payment NoCFO matches to the voucher is linked here
  const linked =
    found !== null &&
    !found.paid &&
    e.status === 'approved' &&
    (await linkSuggestedPayment(voucherId))
  const voucher = linked ? await getVoucher(voucherId) : found
  if (!voucher) {
    // Someone deleted it in NoCFO. An approved entry can be sent again. A paid one
    // keeps its voucher id, and so its lock, until an admin resets it.
    const forget = e.status === 'approved' ? { nocfoVoucherId: null } : {}
    return change(e, voucherId, { ...forget, nocfoSyncError: MISSING_VOUCHER })
  } else if (voucher.paid && e.status === 'approved') {
    const paid = {
      status: 'paid' as const,
      paidDate: voucher.paidDate === null ? new Date() : new Date(voucher.paidDate)
    }
    if (await change(e, voucherId, paid)) {
      await refreshPdf({ ...e, ...paid }, voucher)
      return true
    }
  } else if (!voucher.paid && e.status === 'paid') {
    const unpaid = { status: 'approved' as const, paidDate: null }
    if (await change(e, voucherId, unpaid)) {
      await refreshPdf({ ...e, ...unpaid }, voucher)
      return true
    }
  }
  return false
}

/**
 * Copies onto the entries whether the payment of their voucher is linked in NoCFO.
 * Returns how many entries changed.
 */
export async function syncFromNocfo(): Promise<number> {
  // ponytail: one request per unarchived entry with a voucher. Use the voucher
  // list with a date filter instead if this ever gets slow.
  const entries = await db.query.entry.findMany({
    where: { nocfoVoucherId: { isNotNull: true } },
    with: { items: { with: { attachments: true } }, mileages: true }
  })
  let changed = 0
  for (const e of entries) {
    if (e.nocfoVoucherId !== null && !e.archived) {
      // One broken voucher must not stop the others from syncing
      const didChange = await syncEntry(e, e.nocfoVoucherId).catch((error: unknown) => {
        console.error('Failed to sync entry from NoCFO', e.id, error)
        return false
      })
      changed += didChange ? 1 : 0
    }
  }
  return changed
}
