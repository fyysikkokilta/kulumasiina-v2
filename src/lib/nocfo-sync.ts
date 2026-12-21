import { eq } from 'drizzle-orm'

import { db } from '@/db'
import { entry } from '@/db/schema'
import type { Entry } from '@/db/types'
import { getVoucher } from '@/lib/nocfo'

const MISSING_VOUCHER = 'The NoCFO voucher no longer exists'

async function syncEntry(e: Entry, voucherId: number): Promise<void> {
  const voucher = await getVoucher(voucherId)
  if (!voucher) {
    // Someone deleted it in NoCFO. The entry stays approved and can be sent again.
    await db
      .update(entry)
      .set({ nocfoVoucherId: null, nocfoSyncError: MISSING_VOUCHER })
      .where(eq(entry.id, e.id))
  } else if (voucher.paid && e.status === 'approved') {
    // The paid date is when the sync saw the payment, not the payment's own date
    await db.update(entry).set({ status: 'paid', paidDate: new Date() }).where(eq(entry.id, e.id))
  } else if (!voucher.paid && e.status === 'paid') {
    await db.update(entry).set({ status: 'approved', paidDate: null }).where(eq(entry.id, e.id))
  }
}

/** Copies onto the entries whether the payment of their voucher is linked in NoCFO */
export async function syncFromNocfo(): Promise<void> {
  // ponytail: one request per unarchived entry with a voucher. Use the voucher
  // list with a date filter instead if this ever gets slow.
  const entries = await db.query.entry.findMany({
    where: { nocfoVoucherId: { isNotNull: true } }
  })
  for (const e of entries) {
    if (e.nocfoVoucherId !== null && !e.archived) {
      // One broken voucher must not stop the others from syncing
      await syncEntry(e, e.nocfoVoucherId).catch((error: unknown) => {
        console.error('Failed to sync entry from NoCFO', e.id, error)
      })
    }
  }
}
