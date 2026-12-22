import dayjs from 'dayjs'
import { connection } from 'next/server'
import { getLocale } from 'next-intl/server'

import { getAdminEntries } from '@/data/getAdminEntries'
import { env } from '@/lib/env'
import { incomesRegisterPayer } from '@/lib/incomes-register'
import { nocfoDocumentsUrl, nocfoEnabled } from '@/lib/nocfo'

import { AdminEntryTable } from './AdminEntryTable'

export async function AdminContent() {
  const curLocale = await getLocale()
  const entries = await getAdminEntries(curLocale)
  // The cutoff depends on the current time, so it is computed per request
  await connection()
  const oldArchivedCutoff = dayjs()
    .subtract(env.NEXT_PUBLIC_ARCHIVED_ENTRIES_AGE_LIMIT_DAYS, 'days')
    .toISOString()

  return (
    <AdminEntryTable
      entries={entries}
      oldArchivedCutoff={oldArchivedCutoff}
      nocfoEnabled={nocfoEnabled()}
      nocfoDocumentsUrl={nocfoDocumentsUrl()}
      incomesRegisterEnabled={incomesRegisterPayer() !== null}
    />
  )
}
