import { and, eq } from 'drizzle-orm'

import { db } from '@/db'
import { entry } from '@/db/schema'
import type { EntryWithItemsAndMileages } from '@/db/types'
import { getVoucher, linkSuggestedPayment } from '@/lib/nocfo'
import type { NocfoVoucher } from '@/lib/nocfo'
import { replaceVoucherPdf } from '@/lib/nocfo-send'

const SYNC_LIMIT_MS = 20_000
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

/** NoCFO itself did not answer, as opposed to refusing one voucher */
const isUnreachable = (error: unknown) =>
  error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError')

/**
 * Copies onto the entries whether the payment of their voucher is linked in NoCFO.
 * Returns how many entries changed. An admin's next click waits for this, so it gives up
 * when NoCFO does not answer or when time is up.
 */
export async function syncFromNocfo(): Promise<number> {
  // ponytail: one request per unarchived entry with a voucher, and what does not fit in
  // the time is left for the next sync. Use the voucher list with a date filter if
  // paid entries at the end ever stay out of date.
  const stopAt = Date.now() + SYNC_LIMIT_MS
  const entries = await db.query.entry.findMany({
    where: { nocfoVoucherId: { isNotNull: true }, archived: false },
    with: { items: { with: { attachments: true } }, mileages: true }
  })
  // The ones waiting for their payment come first
  const waiting = entries.filter((e) => e.status === 'approved')
  const others = entries.filter((e) => e.status !== 'approved')
  let changed = 0
  for (const e of [...waiting, ...others]) {
    if (e.nocfoVoucherId === null || Date.now() > stopAt) {
      break
    }
    try {
      changed += (await syncEntry(e, e.nocfoVoucherId)) ? 1 : 0
    } catch (error) {
      console.error('Failed to sync entry from NoCFO', e.id, error)
      // One broken voucher must not stop the others from syncing, but an outage must
      if (isUnreachable(error)) {
        break
      }
    }
  }
  return changed
}
