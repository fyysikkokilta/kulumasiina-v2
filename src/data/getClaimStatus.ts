import { z } from 'zod'

import { getSettings } from '@/data/getSettings'
import { db } from '@/db'
import { calculateFormEntriesTotal } from '@/utils/entry-total-utils'

/**
 * What the status page shows of a claim. Anyone with the link can see it, so it has no
 * name, contact, IBAN or personal identity code.
 */
export async function getClaimStatus(id: string) {
  if (!z.uuid().safeParse(id).success) {
    return null
  }
  const claim = await db.query.entry.findFirst({
    where: { id },
    columns: {
      title: true,
      status: true,
      submissionDate: true,
      approvalDate: true,
      paidDate: true,
      rejectionDate: true,
      rejectionNote: true
    },
    with: {
      items: {
        columns: { id: true },
        with: { attachments: { columns: { value: true, isNotReceipt: true } } }
      },
      mileages: { columns: { distance: true, rate: true } }
    }
  })
  if (!claim) {
    return null
  }
  const { items, mileages, ...rest } = claim
  const { mileageRate } = await getSettings()
  return { ...rest, total: calculateFormEntriesTotal(items, mileages, mileageRate) }
}
