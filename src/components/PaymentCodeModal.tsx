'use client'

import { Dialog } from '@base-ui/react/dialog'
import { X } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { Button } from '@/components/ui/Button'
import { code128Modules, referenceNumber, virtualBarcode } from '@/utils/bank-barcode'

export type PaymentCodeEntry = { id: string; name: string; iban: string; total: number }

const QUIET_ZONE = 10
const BAR_HEIGHT = 60

/** The bars of the symbol as x positions and widths, in modules */
function bars(modules: string) {
  return [...modules.matchAll(/1+/g)].map((run) => ({ x: run.index, width: run[0].length }))
}

function Barcode({ code, label }: { code: string; label: string }) {
  const modules = code128Modules(code)
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${modules.length + 2 * QUIET_ZONE} ${BAR_HEIGHT}`}
      preserveAspectRatio="none"
      className="h-20 w-full bg-white"
    >
      {bars(modules).map((bar) => (
        <rect key={bar.x} x={bar.x + QUIET_ZONE} y={0} width={bar.width} height={BAR_HEIGHT} />
      ))}
    </svg>
  )
}

/** What the treasurer needs to pay an entry in the bank: the payee, the sum and a bank barcode */
export function PaymentCodeModal({
  entry,
  onClose
}: {
  entry: PaymentCodeEntry | null
  onClose: () => void
}) {
  const t = useTranslations('PaymentCodeModal')
  if (!entry) {
    return null
  }
  const reference = referenceNumber(entry.id)
  const code = virtualBarcode({
    iban: entry.iban,
    amountCents: Math.round(entry.total * 100),
    reference
  })
  const rows = [
    [t('payee'), entry.name],
    [t('iban'), entry.iban],
    [t('amount'), `${entry.total.toFixed(2)} €`],
    [t('reference'), reference]
  ]

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Popup
          className="fixed top-1/2 left-1/2 z-50 w-full -translate-x-1/2 -translate-y-1/2 rounded-lg bg-white p-6 shadow-lg"
          style={{ maxWidth: '640px', maxHeight: '90vh', overflow: 'auto' }}
        >
          <Dialog.Title className="mb-4 text-lg font-semibold">{t('title')}</Dialog.Title>
          <dl className="mb-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            {rows.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="font-medium text-gray-700">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {code ? (
            <div className="space-y-3">
              <Barcode code={code} label={t('barcode')} />
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 rounded bg-gray-100 px-2 py-1 text-xs break-all select-all">
                  {code}
                </code>
                <Button
                  type="button"
                  variant="secondary"
                  size="small"
                  onClick={() => void navigator.clipboard.writeText(code)}
                >
                  {t('copy')}
                </Button>
              </div>
              <p className="text-sm text-gray-600">{t('reference_note')}</p>
            </div>
          ) : (
            <p role="alert" className="text-sm text-red-600">
              {t('not_available')}
            </p>
          )}
          <Dialog.Close
            className="absolute top-4 right-4 rounded-sm opacity-70 ring-offset-white transition-opacity hover:opacity-100 focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 focus:outline-none"
            onClick={onClose}
          >
            <X className="h-5 w-5" />
            <span className="sr-only">{t('close')}</span>
          </Dialog.Close>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
