'use client'

import { Dialog } from '@base-ui/react/dialog'
import { Field } from '@base-ui/react/field'
import { Form } from '@base-ui/react/form'
import { Input } from '@base-ui/react/input'
import { X } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useAction } from 'next-safe-action/hooks'
import { useRef, useState } from 'react'
import { z } from 'zod'

import { PaymentCode } from '@/components/PaymentCode'
import type { PaymentCodeEntry } from '@/components/PaymentCode'
import { Button } from '@/components/ui/Button'
import { Required } from '@/components/ui/Required'
import { payEntriesAction } from '@/lib/actions/payEntries'
import { inputClass } from '@/utils/form-styles'

interface PayModalProps {
  visible: boolean
  onCancel: () => void
  entryIds: Array<string>
  /** The entry to pay, when there is only one: its bank barcode is shown */
  entry: PaymentCodeEntry | null
  /** False when NoCFO marks the entries paid: then there is no date to give */
  manual: boolean
  onSuccess?: () => void
}

// Mounted only while visible, so every opening starts with fresh form and action state
export function PayModal(props: PayModalProps) {
  return props.visible ? <PayModalContent {...props} /> : null
}

function PayModalContent({ visible, onCancel, entryIds, entry, manual, onSuccess }: PayModalProps) {
  const formRef = useRef<HTMLFormElement>(null)
  const [errors, setErrors] = useState<Record<string, string | Array<string>> | undefined>(
    undefined
  )
  const t = useTranslations('PayModal')
  const locale = useLocale()

  const payFormSchema = z.object({
    date: z.iso.date(t('date_error')).transform((val) => new Date(val))
  })

  const { execute, status, result } = useAction(payEntriesAction, {
    onSuccess: () => {
      setErrors(undefined)
      onSuccess?.()
      onCancel()
    }
  })

  const handleFormSubmit = (formValues: Record<string, string>) => {
    const toParse = { date: formValues.date }
    const parsed = payFormSchema.safeParse(toParse)
    if (!parsed.success) {
      setErrors(z.flattenError(parsed.error).fieldErrors)
      return
    }
    setErrors(undefined)
    execute({
      ids: entryIds,
      date: parsed.data.date,
      locale
    })
  }

  const handleCancel = () => {
    formRef.current?.reset()
    setErrors(undefined)
    onCancel()
  }

  return (
    <Dialog.Root open={visible} onOpenChange={(open) => !open && handleCancel()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50" />
        <Dialog.Popup
          className="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%] fixed top-1/2 left-1/2 z-50 w-full -translate-x-1/2 -translate-y-1/2 rounded-lg bg-white p-6 shadow-lg"
          style={{
            maxWidth: '640px',
            maxHeight: '90vh',
            overflow: 'auto'
          }}
        >
          <Dialog.Title className="mb-4 text-lg font-semibold">
            {manual ? t('title') : t('title_bank')}
          </Dialog.Title>
          {entry && <PaymentCode entry={entry} />}
          {!manual && <p className="text-sm text-gray-600">{t('paid_from_nocfo')}</p>}
          <Form
            ref={formRef}
            key={visible ? entryIds.join(',') : 'closed'}
            errors={errors}
            onFormSubmit={handleFormSubmit}
            className={manual ? 'mb-4 space-y-4' : 'hidden'}
          >
            <Field.Root name="date">
              <Field.Label className="mb-1.5 block text-sm font-medium text-gray-700">
                {t('date')}
                <Required />
              </Field.Label>
              <Input type="date" className={inputClass} />
              <Field.Error className="mt-1 text-sm text-red-600" />
            </Field.Root>

            {result.serverError && (
              <div role="alert" className="text-sm text-red-600">
                {result.serverError}
              </div>
            )}

            <div className="flex gap-2">
              <Button type="submit" variant="primary" actionStatus={status}>
                {t('submit')}
              </Button>
              <Button type="button" variant="secondary" onClick={handleCancel}>
                {t('cancel')}
              </Button>
            </div>
          </Form>
          <Dialog.Close
            className="absolute top-4 right-4 rounded-sm opacity-70 ring-offset-white transition-opacity hover:opacity-100 focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 focus:outline-none"
            onClick={handleCancel}
          >
            <X className="h-5 w-5" />
            <span className="sr-only">{t('close')}</span>
          </Dialog.Close>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
