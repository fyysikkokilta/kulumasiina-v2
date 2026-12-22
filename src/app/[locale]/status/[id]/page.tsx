import type { Metadata } from 'next'
import { Suspense } from 'react'

import { ClaimStatus } from '@/components/ClaimStatus'

// The link is private: it must not end up in a search engine
export const metadata: Metadata = { robots: { index: false, follow: false } }

export default function StatusPage({ params }: PageProps<'/[locale]/status/[id]'>) {
  return (
    <div className="mx-auto max-w-2xl">
      <Suspense fallback={<div className="h-48 animate-pulse rounded-lg bg-gray-100" />}>
        <ClaimStatus params={params} />
      </Suspense>
    </div>
  )
}
