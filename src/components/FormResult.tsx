'use client'

import { CheckCircle2, XCircle } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { StatusLink } from '@/components/StatusLink'
import { Button } from '@/components/ui/Button'

export function FormResult({
  status,
  entryIds,
  onReset
}: {
  status: 'success' | 'failure'
  /** The created entries: the expenses first, then the mileages, when a claim has both */
  entryIds: Array<string>
  onReset: () => void
}) {
  const t = useTranslations('FormResult')
  const isSuccess = status === 'success'

  return (
    <div className="flex flex-col items-center justify-center py-12 text-center">
      <div className="mb-4">
        {isSuccess ? (
          <CheckCircle2 className="h-16 w-16 text-green-500" />
        ) : (
          <XCircle className="h-16 w-16 text-red-500" />
        )}
      </div>
      <h3 className="mb-2 text-xl font-semibold">{t(`${status}.title`)}</h3>
      <p className="mb-6 text-gray-600">{t(`${status}.sub_title`)}</p>
      {isSuccess && (
        <div className="mb-6 space-y-2">
          <p className="max-w-md text-gray-600">{t('success.status_link_note')}</p>
          {entryIds.map((id, index) => (
            <div key={id}>
              <StatusLink
                entryId={id}
                label={
                  entryIds.length === 1
                    ? t('success.status_link')
                    : t(
                        index === 0
                          ? 'success.status_link_expenses'
                          : 'success.status_link_mileages'
                      )
                }
              />
            </div>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <Button variant="primary" onClick={onReset}>
          {t(isSuccess ? 'success.send_another' : 'failure.try_again')}
        </Button>
      </div>
    </div>
  )
}
