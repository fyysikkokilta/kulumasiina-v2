import dayjs from 'dayjs'
import { useLocale, useTranslations } from 'next-intl'
import { useAction } from 'next-safe-action/hooks'
import type { HookActionStatus } from 'next-safe-action/hooks'

import { AccountSelect, accountSelectTriggerClass } from '@/components/AccountSelect'
import { useSettings } from '@/components/SettingsProvider'
import { StatusLink } from '@/components/StatusLink'
import { referenceNumber } from '@/utils/bank-barcode'
import { rateOf } from '@/utils/entry-total-utils'
import { Button } from '@/components/ui/Button'
import { Tag } from '@/components/ui/Tag'
import { updateBookkeepingAccountAction } from '@/lib/actions/updateBookkeepingAccount'
import type { EntryWithItemsAndMileages, ItemWithAttachments, Mileage } from '@/db/types'
import { prepareAttachmentPreview } from '@/utils/preview-utils'
import type { PreviewState } from '@/utils/preview-utils'

interface AdminEntryExpandedRowProps {
  record: EntryWithItemsAndMileages
  onApprove: (ids?: Array<string>) => void
  onDeny: (ids?: Array<string>) => void
  onPay: (ids?: Array<string>) => void
  onReset: (ids?: Array<string>) => void
  onArchive: (ids?: Array<string>) => void
  archiveStatus?: HookActionStatus
  resetStatus?: HookActionStatus
  nocfoEnabled: boolean
  nocfoDocumentsUrl: string | null
  onClearIncomesRegisterMark: (id: string) => void
  clearMarkStatus?: HookActionStatus
  onSendToNocfo: (ids: Array<string>) => void
  sendStatus?: HookActionStatus
  onActionError: (message: string | null) => void
  setEditState: (state: ItemWithAttachments | Mileage | null) => void
  setPreviewState: (state: PreviewState | null) => void
}

export function AdminEntryExpandedRow({
  record,
  onApprove,
  onDeny,
  onPay,
  onReset,
  onArchive,
  archiveStatus = 'idle',
  resetStatus = 'idle',
  nocfoEnabled,
  nocfoDocumentsUrl,
  onClearIncomesRegisterMark,
  clearMarkStatus = 'idle',
  onSendToNocfo,
  sendStatus = 'idle',
  onActionError,
  setEditState,
  setPreviewState
}: AdminEntryExpandedRowProps) {
  const t = useTranslations('AdminEntryTable')
  const locale = useLocale()
  const { mileageRate } = useSettings()
  const inNocfo = nocfoEnabled && record.nocfoVoucherId !== null
  // A paid voucher is settled in NoCFO's books, so the entry is frozen with it
  const readOnly = !!record.archived || (inNocfo && record.status === 'paid')
  const needsSending =
    nocfoEnabled &&
    record.status === 'approved' &&
    (record.nocfoVoucherId === null || record.nocfoSyncError !== null)

  const onPreviewAttachment = (
    fileId: string,
    filename: string,
    isNotReceipt: boolean,
    value: number | null
  ) => {
    setPreviewState(
      prepareAttachmentPreview({
        fileId,
        filename,
        isNotReceipt,
        value,
        fetchOptions: { next: { revalidate: 60 * 60 * 24 } }
      })
    )
  }

  const { execute: updateBookkeepingAccount, status: updateBookkeepingAccountStatus } = useAction(
    updateBookkeepingAccountAction,
    {
      onSuccess: () => onActionError(null),
      onError: ({ error }) => onActionError(error.serverError ?? null)
    }
  )

  return (
    <div className="rounded border border-gray-200 bg-white p-4 shadow">
      <div className="mb-4 flex flex-col md:flex-row md:items-center md:gap-8">
        <strong className="text-nowrap">{`${t('table.title')}: `}</strong>
        <span>{record.title}</span>
      </div>
      <div className="mb-4 flex flex-col md:flex-row md:items-center md:gap-8">
        <strong className="text-nowrap">{`${t('table.contact')}: `}</strong>
        <span>{record.contact}</span>
      </div>

      <div className="mb-4 flex flex-col md:flex-row md:items-center md:gap-8">
        <strong className="text-nowrap">{`${t('table.iban')}: `}</strong>
        <span>{record.iban}</span>
      </div>

      {record.items.length > 0 && (
        <div className="mb-4">
          <strong className="text-nowrap">{`${t('table.items')}: `}</strong>
          {record.items.map((item) => (
            <div key={item.id} className="mt-2 ml-4 rounded border border-gray-100 bg-gray-50 p-2">
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-gray-600">
                    {`${dayjs(item.date).format('DD.MM.YYYY')} - `}
                    {item.attachments
                      .reduce((acc, att) => {
                        if (att.isNotReceipt) {
                          return acc
                        }
                        return acc + (att.value || 0)
                      }, 0)
                      .toFixed(2)}
                    {' €'}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <AccountSelect
                      placeholder={t('table.select_account') || t('table.select')}
                      value={item.account || ''}
                      onChange={(value) =>
                        updateBookkeepingAccount({
                          id: item.id,
                          account: value,
                          isMileage: false,
                          locale
                        })
                      }
                      disabled={readOnly}
                      actionStatus={updateBookkeepingAccountStatus}
                      triggerClassName={accountSelectTriggerClass}
                      size="sm"
                    />
                    <Button
                      variant="secondary"
                      size="small"
                      onClick={() => setEditState(item)}
                      disabled={readOnly}
                    >
                      {t('actions.edit')}
                    </Button>
                  </div>
                </div>
                <span className="text-sm text-gray-600">
                  {`${t('table.description')}: ${item.description}`}
                </span>
                {item.attachments.length > 0 && (
                  <div className="mt-2 flex items-start gap-2">
                    <span className="text-sm whitespace-nowrap text-gray-600">
                      {`${t('table.attachments')}: `}
                    </span>
                    <div className="flex flex-wrap gap-3">
                      {item.attachments.map((attachment) => (
                        <div
                          key={attachment.id}
                          className="flex items-center gap-2 whitespace-nowrap"
                        >
                          <Button
                            onClick={() =>
                              onPreviewAttachment(
                                attachment.fileId,
                                attachment.filename,
                                attachment.isNotReceipt,
                                attachment.value
                              )
                            }
                            variant="secondary"
                            size="small"
                            disabled={!!record.archived}
                          >
                            {attachment.filename}
                          </Button>
                          {attachment.isNotReceipt ? (
                            <Tag color="orange">{t('table.not_receipt')}</Tag>
                          ) : attachment.value ? (
                            <Tag color="blue">{`${attachment.value.toFixed(2)} €`}</Tag>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {record.mileages.length > 0 && (
        <div className="mb-4">
          <strong className="text-nowrap">{`${t('table.mileages')}: `}</strong>
          {record.mileages.map((mileage) => (
            <div
              key={mileage.id}
              className="mt-2 ml-4 rounded border border-gray-100 bg-gray-50 p-2"
            >
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-gray-600">
                    {`${dayjs(mileage.date).format('DD.MM.YYYY')} - ${mileage.distance} km - `}
                    {`${(mileage.distance * rateOf(mileage, mileageRate)).toFixed(2)} €`}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <AccountSelect
                      placeholder={t('table.select_account') || t('table.select')}
                      value={mileage.account || ''}
                      onChange={(value) =>
                        updateBookkeepingAccount({
                          id: mileage.id,
                          account: value,
                          isMileage: true,
                          locale
                        })
                      }
                      disabled={readOnly}
                      actionStatus={updateBookkeepingAccountStatus}
                      triggerClassName={accountSelectTriggerClass}
                      size="sm"
                    />
                    <Button
                      variant="secondary"
                      size="small"
                      onClick={() => setEditState(mileage)}
                      disabled={readOnly}
                    >
                      {t('actions.edit')}
                    </Button>
                  </div>
                </div>
                <span className="text-sm text-gray-600">
                  {`${t('table.description')}: ${mileage.description}`}
                </span>
                <span className="text-sm text-gray-600">
                  {`${t('table.route')}: ${mileage.route}`}
                </span>
                <span className="text-sm text-gray-600">
                  {`${t('table.plate_number')}: ${mileage.plateNo}`}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="mb-4">
        <strong className="text-nowrap">{`${t('table.id')}: `}</strong>
        <span className="text-nowrap">{record.id}</span>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-4">
        <StatusLink entryId={record.id} label={t('table.status_link')} />
        {inNocfo && nocfoDocumentsUrl && (
          <a
            href={`${nocfoDocumentsUrl}?id=${record.nocfoVoucherId}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-600 underline hover:text-blue-800"
          >
            {t('table.nocfo_voucher')}
          </a>
        )}
      </div>

      {record.status === 'denied' && record.rejectionNote && (
        <div className="mb-4">
          <strong className="text-nowrap">{`${t('table.rejection_note')}: `}</strong>
          <span className="wrap-anywhere whitespace-pre-line">{record.rejectionNote}</span>
        </div>
      )}

      {record.incomesRegisterDate && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <strong className="text-nowrap">{`${t('table.incomes_register')}: `}</strong>
          <span>{dayjs(record.incomesRegisterDate).format('DD.MM.YYYY')}</span>
          <Button
            variant="secondary"
            size="small"
            onClick={() => onClearIncomesRegisterMark(record.id)}
            actionStatus={clearMarkStatus}
          >
            {t('actions.clear_mark')}
          </Button>
        </div>
      )}

      {/* Finds the entry of a payment on the bank statement */}
      {(record.status === 'approved' || record.status === 'paid') && (
        <div className="mb-4">
          <strong className="text-nowrap">{`${t('table.reference')}: `}</strong>
          <span className="text-nowrap">{referenceNumber(record.id)}</span>
        </div>
      )}

      {nocfoEnabled && record.nocfoSyncError && (
        <div role="alert" className="mb-4 text-red-700">
          <strong className="text-nowrap">{`${t('table.nocfo_error')}: `}</strong>
          <span>{record.nocfoSyncError}</span>
        </div>
      )}

      <div className="mt-4">
        <div className="flex gap-2">
          {record.status === 'submitted' && (
            <>
              <Button variant="secondary" onClick={() => onApprove([record.id])}>
                {t('actions.approve')}
              </Button>
              <Button variant="secondary" onClick={() => onDeny([record.id])}>
                {t('actions.deny')}
              </Button>
            </>
          )}
          {needsSending && (
            <Button
              variant="secondary"
              onClick={() => onSendToNocfo([record.id])}
              actionStatus={sendStatus}
            >
              {t('actions.send_to_nocfo')}
            </Button>
          )}
          {record.status === 'approved' && (
            <Button variant="secondary" onClick={() => onPay([record.id])}>
              {t('actions.pay')}
            </Button>
          )}
          {record.status !== 'submitted' && !record.archived && (
            <Button
              variant="secondary"
              onClick={() => onReset([record.id])}
              actionStatus={resetStatus}
            >
              {t('actions.reset')}
            </Button>
          )}
          {(record.status === 'paid' || record.status === 'denied') && !record.archived && (
            <Button
              variant="danger"
              onClick={() => onArchive([record.id])}
              actionStatus={archiveStatus}
            >
              {t('actions.archive')}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
