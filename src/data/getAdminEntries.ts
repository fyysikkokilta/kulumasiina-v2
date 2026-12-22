import { cacheTag } from 'next/cache'
import { cookies } from 'next/headers'
import type { Locale } from 'next-intl'

import { redirect } from '@/i18n/navigation'
import { db } from '@/db'
import { entryRows } from '@/db/entry-rows'
import isAuthorized, { JWT_COOKIE } from '@/utils/isAuthorized'

export const getAdminEntries = async (locale: Locale) => {
  'use cache: private'
  cacheTag('admin-entries')

  const cookieStore = await cookies()
  const token = cookieStore.get(JWT_COOKIE)?.value
  const authorized = await isAuthorized(token)
  if (!authorized) {
    redirect({ href: `/${locale}/login`, locale })
  }

  const entries = await db.query.entry.findMany({
    // The table sorts by time, and the two entries of a split claim have the same one
    orderBy: { id: 'asc' },
    with: entryRows
  })
  return entries
}

export type AdminEntries = Awaited<ReturnType<typeof getAdminEntries>>
