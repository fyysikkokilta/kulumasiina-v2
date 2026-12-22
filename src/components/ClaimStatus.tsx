import { getTranslations } from 'next-intl/server'

import { Card } from '@/components/ui/Card'
import { Tag } from '@/components/ui/Tag'
import { getClaimStatus } from '@/data/getClaimStatus'
import { STATUS_COLORS } from '@/utils/admin-entry-utils'

const formatDate = (date: Date) => date.toLocaleDateString('fi-FI', { timeZone: 'Europe/Helsinki' })

export async function ClaimStatus({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [t, claim] = await Promise.all([getTranslations('ClaimStatus'), getClaimStatus(id)])
  if (!claim) {
    return <p className="text-center text-gray-600">{t('not_found')}</p>
  }
  const steps = [
    { label: t('submitted'), date: claim.submissionDate },
    { label: t('approved'), date: claim.approvalDate },
    { label: t('paid'), date: claim.paidDate },
    { label: t('denied'), date: claim.rejectionDate }
  ].flatMap(({ label, date }) => (date ? [{ label, date: formatDate(date) }] : []))

  return (
    <Card className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <h2 className="text-xl font-semibold wrap-anywhere">{claim.title}</h2>
        <Tag color={STATUS_COLORS[claim.status]}>{t(claim.status)}</Tag>
      </div>
      <p className="text-lg">{`${claim.total.toFixed(2)} €`}</p>
      <p className="text-gray-600">{t(`explanation.${claim.status}`)}</p>
      {claim.status === 'denied' && claim.rejectionNote && (
        <p className="wrap-anywhere whitespace-pre-line">
          <strong>{`${t('reason')}: `}</strong>
          {claim.rejectionNote}
        </p>
      )}
      <dl className="space-y-1 text-sm text-gray-600">
        {steps.map(({ label, date }) => (
          <div key={label} className="flex gap-2">
            <dt>{`${label}:`}</dt>
            <dd>{date}</dd>
          </div>
        ))}
      </dl>
    </Card>
  )
}
