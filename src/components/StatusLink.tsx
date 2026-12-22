'use client'

import { useLocale, useTranslations } from 'next-intl'

import { Button } from '@/components/ui/Button'
import { Link } from '@/i18n/navigation'

/** The claimant's private link to the status of a claim, with a button to copy it */
export function StatusLink({ entryId, label }: { entryId: string; label: string }) {
  const t = useTranslations('ClaimStatus')
  const locale = useLocale()
  const path = `/status/${entryId}`
  return (
    <span className="inline-flex items-center gap-2">
      <Link href={path} prefetch={false} className="text-blue-600 underline hover:text-blue-800">
        {label}
      </Link>
      <Button
        type="button"
        variant="secondary"
        size="small"
        onClick={() =>
          void navigator.clipboard.writeText(`${window.location.origin}/${locale}${path}`)
        }
      >
        {t('copy_link')}
      </Button>
    </span>
  )
}
