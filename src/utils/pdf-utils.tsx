import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib'
import {
  Document,
  Image,
  Page,
  Rect,
  renderToBuffer,
  StyleSheet,
  Svg,
  Text,
  View
} from '@react-pdf/renderer'
import { compress } from 'compress-pdf'
import fs from 'node:fs/promises'
import path from 'node:path'
import React from 'react'
import sharp from 'sharp'

import type { EntryWithItemsAndMileages } from '@/db/types'
import { code128Bars, referenceNumber, virtualBarcode } from '@/utils/bank-barcode'
import { rateOf, toCents } from '@/utils/entry-total-utils'
import { getFile } from '@/lib/storage'
import { isPdf } from '@/utils/validation'

/**
 * Thrown when an attachment file is missing, unreadable, or empty in storage.
 * Carries enough context for a human-readable 500 response.
 */
export class AttachmentStorageError extends Error {
  readonly entryId: string
  readonly attachmentId: string
  readonly fileId: string | null
  readonly filename: string | null

  constructor(opts: {
    entryId: string
    attachmentId: string
    fileId: string | null
    filename: string | null
    cause?: unknown
  }) {
    const message =
      `Attachment file missing/unreadable for entry=${opts.entryId} ` +
      `attachment=${opts.attachmentId} fileId=${opts.fileId ?? 'null'} filename=${opts.filename ?? 'null'}`
    super(message, { cause: opts.cause })
    this.name = 'AttachmentStorageError'
    this.entryId = opts.entryId
    this.attachmentId = opts.attachmentId
    this.fileId = opts.fileId
    this.filename = opts.filename
  }
}

// Helper function to format dates in Finnish timezone
function formatDateInFinnishTimezone(date: Date) {
  return date.toLocaleDateString('fi-FI', {
    timeZone: 'Europe/Helsinki',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  })
}

interface AttachmentData {
  data: Buffer
  mimeType: string
  value: number | null
  isNotReceipt: boolean
  filename: string | null
  attachmentNum: number
}

interface PartData {
  date: Date
  description: string
  price: number
  attachments: Array<AttachmentData>
  attachmentNums: string
}

// Create styles
const styles = StyleSheet.create({
  page: {
    flexDirection: 'column',
    backgroundColor: '#ffffff',
    padding: 50,
    fontFamily: 'Helvetica'
  },
  watermarkContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: -1
  },
  watermark: {
    width: 500,
    height: 500,
    opacity: 0.05
  },
  content: {
    position: 'relative',
    zIndex: 1
  },
  header: {
    fontSize: 24,
    marginBottom: 20,
    fontWeight: 'bold',
    color: '#000000'
  },
  infoBlock: {
    fontSize: 15,
    marginBottom: 5,
    color: '#333333'
  },
  statusBlock: {
    fontSize: 15,
    marginBottom: 5,
    color: '#333333'
  },
  reasonBlock: {
    fontSize: 12,
    marginTop: 10,
    marginBottom: 30,
    color: '#333333',
    lineHeight: 1.4
  },
  table: {
    marginTop: 20,
    borderWidth: 1,
    borderColor: '#e0e0e0',
    borderRadius: 4
  },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: '#f5f5f5',
    borderBottomWidth: 2,
    borderBottomColor: '#d0d0d0',
    paddingVertical: 10
  },
  tableRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#e0e0e0',
    paddingVertical: 8,
    minHeight: 35
  },
  tableRowEven: {
    backgroundColor: '#fafafa'
  },
  tableRowLast: {
    borderBottomWidth: 0
  },
  tableCol1: {
    width: '15%',
    paddingHorizontal: 10
  },
  tableCol2: {
    width: '45%',
    paddingHorizontal: 10
  },
  tableCol3: {
    width: '20%',
    paddingHorizontal: 10
  },
  tableCol4: {
    width: '20%',
    paddingHorizontal: 10,
    alignItems: 'flex-end'
  },
  tableHeaderText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: '#333333'
  },
  tableCellText: {
    fontSize: 11,
    color: '#444444',
    lineHeight: 1.3
  },
  totalRow: {
    flexDirection: 'row',
    backgroundColor: '#e8e8e8',
    paddingVertical: 10,
    borderTopWidth: 2,
    borderTopColor: '#d0d0d0',
    marginTop: -1
  },
  totalLabel: {
    width: '80%',
    paddingHorizontal: 10
  },
  totalLabelText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: '#333333'
  },
  totalAmount: {
    width: '20%',
    paddingHorizontal: 10,
    alignItems: 'flex-end'
  },
  totalAmountText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: '#333333'
  },
  paymentBlock: {
    marginTop: 30,
    fontSize: 11,
    color: '#333333'
  },
  paymentTitle: {
    fontSize: 12,
    fontWeight: 'bold',
    marginBottom: 5
  },
  paymentDigits: {
    fontSize: 10,
    textAlign: 'center'
  },
  attachmentPage: {
    padding: 40,
    fontFamily: 'Helvetica'
  },
  attachmentLabel: {
    fontSize: 18,
    marginBottom: 20,
    fontWeight: 'bold',
    color: '#333333'
  },
  attachmentImageContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  attachmentImage: {
    maxWidth: 515,
    maxHeight: 700,
    objectFit: 'contain'
  }
})

async function convertToPng(imageData: Buffer) {
  return await sharp(imageData).toFormat('png').toBuffer()
}

const BARCODE_WIDTH = 495
const BARCODE_HEIGHT = 50

/** The bank barcode for paying the entry; nothing when the payment does not fit one */
const PaymentBlock = ({
  entryId,
  iban,
  total
}: {
  entryId: string
  iban: string
  total: number
}) => {
  const reference = referenceNumber(entryId)
  const code = virtualBarcode({ iban, amountCents: Math.round(total * 100), reference })
  if (!code) {
    return null
  }
  const { width, bars } = code128Bars(code)
  return (
    <View style={styles.paymentBlock} wrap={false}>
      <Text style={styles.paymentTitle}>{`Maksu pankkiviivakoodilla`}</Text>
      <Text>{`Viitenumero: ${reference}`}</Text>
      <Svg
        width={BARCODE_WIDTH}
        height={BARCODE_HEIGHT}
        viewBox={`0 0 ${width} ${BARCODE_HEIGHT}`}
        preserveAspectRatio="none"
        style={{ marginVertical: 8 }}
      >
        {bars.map((bar) => (
          <Rect
            key={bar.x}
            x={bar.x}
            y={0}
            width={bar.width}
            height={BARCODE_HEIGHT}
            fill="#000000"
          />
        ))}
      </Svg>
      <Text style={styles.paymentDigits}>{code}</Text>
    </View>
  )
}

const LOGO_SVG_PATH = path.join(process.cwd(), 'src/assets/fii_2.svg')

// PDF Document Component
const ExpensePDF = ({
  entryId,
  status,
  name,
  iban,
  govId,
  submissionDate,
  title,
  parts,
  approvalNote,
  approvalDate,
  paidDate,
  rejectionDate,
  rejectionNote,
  logoData,
  now
}: {
  entryId: string
  status: 'approved' | 'paid' | 'submitted' | 'denied'
  name: string
  iban: string
  govId: string | null
  submissionDate: Date
  title: string
  parts: Array<PartData>
  approvalNote: string | null
  approvalDate: Date | null
  paidDate: Date | null
  rejectionDate: Date | null
  rejectionNote: string | null
  logoData?: string
  now: Date
}) => {
  const tableHeaders = govId
    ? ['Pvm', 'Selite', 'Kilometrikorvaus', 'Hinta']
    : ['Pvm', 'Selite', 'Liitteet', 'Hinta']

  const total = parts.reduce((sum, part) => sum + part.price, 0)

  return (
    <Document>
      <Page size="A4" style={styles.page}>
        {/* Watermark */}
        {logoData && (
          <View fixed style={styles.watermarkContainer}>
            <Image style={styles.watermark} src={logoData} />
          </View>
        )}

        {/* Content */}
        <View style={styles.content}>
          {/* Header */}
          <Text style={styles.header}>
            {govId
              ? 'FYYSIKKOKILTA RY - Matkakorvauslomake'
              : 'FYYSIKKOKILTA RY - Kulukorvauslomake'}
          </Text>

          {/* Info block */}
          <Text style={styles.infoBlock}>{`Nimi: ${name}`}</Text>
          <Text style={styles.infoBlock}>{`IBAN: ${iban}`}</Text>
          {govId && <Text style={styles.infoBlock}>{`Henkilötunnus: ${govId}`}</Text>}
          <Text style={styles.infoBlock}>
            {`Päivämäärä: ${submissionDate.toLocaleDateString('fi-FI')}`}
          </Text>

          {/* Status block */}
          <View style={styles.statusBlock}>
            {status === 'approved' && approvalDate && approvalNote && (
              <React.Fragment>
                <Text>
                  {`Hyväksytty (${formatDateInFinnishTimezone(approvalDate)}), peruste: ${approvalNote}`}
                </Text>
                <Text>{`Ei maksettu (${formatDateInFinnishTimezone(now)})`}</Text>
              </React.Fragment>
            )}
            {status === 'paid' && approvalDate && approvalNote && paidDate && (
              <React.Fragment>
                <Text>
                  {`Hyväksytty (${formatDateInFinnishTimezone(approvalDate)}), peruste: ${approvalNote}`}
                </Text>
                <Text>{`Maksettu (${formatDateInFinnishTimezone(paidDate)})`}</Text>
                <Text>{`Viivakoodin viitenumero: ${referenceNumber(entryId)}`}</Text>
              </React.Fragment>
            )}
            {status === 'submitted' && (
              <Text>{`Odottaa hyväksyntää (${formatDateInFinnishTimezone(now)})`}</Text>
            )}
            {status === 'denied' && rejectionDate && (
              <Text>
                {`Hylätty (${formatDateInFinnishTimezone(rejectionDate)})${rejectionNote ? `, peruste: ${rejectionNote}` : ''}`}
              </Text>
            )}
          </View>

          {/* Reason block */}
          <Text style={styles.reasonBlock}>{`Korvauksen peruste: ${title}`}</Text>

          {/* Table */}
          <View style={styles.table}>
            {/* Header row */}
            <View style={styles.tableHeader}>
              <View style={styles.tableCol1}>
                <Text style={styles.tableHeaderText}>{tableHeaders[0]}</Text>
              </View>
              <View style={styles.tableCol2}>
                <Text style={styles.tableHeaderText}>{tableHeaders[1]}</Text>
              </View>
              <View style={styles.tableCol3}>
                <Text style={styles.tableHeaderText}>{tableHeaders[2]}</Text>
              </View>
              <View style={styles.tableCol4}>
                <Text style={styles.tableHeaderText}>{tableHeaders[3]}</Text>
              </View>
            </View>

            {/* Data rows */}
            {parts.map((part, index) => (
              <View
                key={index}
                style={[
                  styles.tableRow,
                  index % 2 === 1 ? styles.tableRowEven : {},
                  index === parts.length - 1 ? styles.tableRowLast : {}
                ]}
              >
                <View style={styles.tableCol1}>
                  <Text style={styles.tableCellText}>{part.date.toLocaleDateString('fi-FI')}</Text>
                </View>
                <View style={styles.tableCol2}>
                  <Text style={styles.tableCellText}>{part.description}</Text>
                </View>
                <View style={styles.tableCol3}>
                  <Text style={styles.tableCellText}>{part.attachmentNums || '-'}</Text>
                </View>
                <View style={styles.tableCol4}>
                  <Text style={styles.tableCellText}>{`${part.price.toFixed(2)} €`}</Text>
                </View>
              </View>
            ))}

            {/* Total row */}
            <View style={styles.totalRow}>
              <View style={styles.totalLabel}>
                <Text style={styles.totalLabelText}>{`Yhteensä`}</Text>
              </View>
              <View style={styles.totalAmount}>
                <Text style={styles.totalAmountText}>{`${total.toFixed(2)} €`}</Text>
              </View>
            </View>
          </View>

          {/* Only while the entry waits for its payment, so that it is not paid twice */}
          {status === 'approved' && <PaymentBlock entryId={entryId} iban={iban} total={total} />}
        </View>
      </Page>

      {/* Image attachment pages */}
      {parts.flatMap((part, partIndex) => {
        return part.attachments.map((attachment, attIndex) => {
          const priceText =
            attachment.value !== null && !attachment.isNotReceipt
              ? `: ${attachment.value.toFixed(2)} €`
              : ''
          const label = `Liite ${attachment.attachmentNum}${priceText}`

          // Here every attachment is a PNG
          const imageData = `data:image/png;base64,${attachment.data.toString('base64')}`

          return (
            <Page key={`${partIndex}-${attIndex}`} size="A4" style={styles.attachmentPage}>
              <Text style={styles.attachmentLabel}>{label}</Text>
              <View style={styles.attachmentImageContainer}>
                <Image style={styles.attachmentImage} src={imageData} />
              </View>
            </Page>
          )
        })
      })}
    </Document>
  )
}

export async function generateCombinedPDF(
  entryId: string,
  status: 'approved' | 'paid' | 'submitted' | 'denied',
  name: string,
  iban: string,
  govId: string | null,
  submissionDate: Date,
  title: string,
  parts: Array<PartData>,
  approvalNote: string | null,
  approvalDate: Date | null,
  paidDate: Date | null,
  rejectionDate: Date | null,
  rejectionNote: string | null
) {
  // Process attachments, separating PDFs from images
  const partsWithImages: Array<PartData> = []
  const pdfAttachments: Array<AttachmentData> = []

  for (const part of parts) {
    const imageAttachments: Array<AttachmentData> = []
    for (const att of part.attachments) {
      if (att.data && att.mimeType === 'application/pdf') {
        // Keep PDF attachments separate for later merging
        pdfAttachments.push(att)
      }
      if (att.data && att.mimeType.startsWith('image/')) {
        imageAttachments.push(att)
      }
    }
    partsWithImages.push({
      ...part,
      attachments: imageAttachments
    })
  }

  // Try to load logo
  let logoData: string | undefined
  try {
    const logoSvgData = await fs.readFile(LOGO_SVG_PATH)
    const logoPngData = await sharp(logoSvgData).resize(400, 400).toFormat('png').toBuffer()
    logoData = `data:image/png;base64,${logoPngData.toString('base64')}`
  } catch (error) {
    console.error('Error loading logo:', error)
  }

  // Generate main PDF with overview and image attachments using React PDF
  const mainPdfBuffer = await renderToBuffer(
    <ExpensePDF
      entryId={entryId}
      status={status}
      name={name}
      iban={iban}
      govId={govId}
      submissionDate={submissionDate}
      title={title}
      parts={partsWithImages}
      approvalNote={approvalNote}
      approvalDate={approvalDate}
      paidDate={paidDate}
      rejectionDate={rejectionDate}
      rejectionNote={rejectionNote}
      logoData={logoData}
      now={new Date()}
    />
  )

  // If there are no PDF attachments, return the main PDF
  if (pdfAttachments.length === 0) {
    const sanitizedName = name.replaceAll(/[^a-zA-Z0-9-_]/g, '_')
    const filenameDateStr = submissionDate.toLocaleDateString('fi-FI').replaceAll('.', '-')
    const filename = `${sanitizedName}-${filenameDateStr}.pdf`

    return {
      filename,
      data: Buffer.from(mainPdfBuffer)
    }
  }

  // Use pdf-lib to merge PDF attachments at the correct positions
  const mainPdfDoc = await PDFDocument.load(mainPdfBuffer)
  const totalPages = mainPdfDoc.getPageCount()
  const imageAttachments = partsWithImages.flatMap((part) => part.attachments).length
  const overviewPages = totalPages - imageAttachments

  // Calculate where to insert PDF attachments
  // PDF attachments should be inserted after image attachments but before the next part's attachments
  let pdfPageOffset = 0

  const helveticaFont = await mainPdfDoc.embedFont(StandardFonts.HelveticaBold)
  for (const pdfAtt of pdfAttachments) {
    const pdfDoc = await PDFDocument.load(pdfAtt.data)
    const pdfPages = await mainPdfDoc.copyPages(pdfDoc, pdfDoc.getPageIndices())

    const priceText =
      pdfAtt.value !== null && !pdfAtt.isNotReceipt ? `: ${pdfAtt.value.toFixed(2)} €` : ''
    const labelText = `Liite ${pdfAtt.attachmentNum}${priceText}`
    const insertIndex = overviewPages + pdfPageOffset + pdfAtt.attachmentNum - 1

    // Insert all PDF pages
    for (let i = 0; i < pdfPages.length; i++) {
      pdfPages[i].drawText(labelText, {
        x: 40,
        y: pdfPages[i].getHeight() - 60,
        size: 18,
        font: helveticaFont
      })
      mainPdfDoc.insertPage(insertIndex + i, pdfPages[i])
    }
    // -1 since we need to take into account that one page is included in attachmentNum
    pdfPageOffset += pdfPages.length - 1
  }

  const finalPdfBytes = await mainPdfDoc.save()

  const sanitizedName = name.replaceAll(/[^a-zA-Z0-9-_]/g, '_')
  const filenameDateStr = submissionDate.toLocaleDateString('fi-FI').replaceAll('.', '-')
  const filename = `${sanitizedName}-${filenameDateStr}.pdf`

  // compress-pdf overrides the result's `.buffer` with the Buffer itself, which
  // makes fetch hang on it as a request body. Copy into a normal Buffer.
  const data = Buffer.from(await compress(Buffer.from(finalPdfBytes)))

  return {
    filename,
    data
  }
}

export function formatISODate(isoDate: string) {
  const date = new Date(isoDate)
  return date.toLocaleDateString('fi-FI')
}

export function formatCurrency(amount: number) {
  return amount.toFixed(2).replace('.', ',')
}

/** `currentRate` prices a mileage without a saved rate */
export async function generatePartsFromEntry(
  entry: EntryWithItemsAndMileages,
  currentRate: number
) {
  const parts: Array<PartData> = []

  // Add items
  let attachmentNum = 1
  for (const item of entry.items) {
    const attachments: Array<AttachmentData> = []
    for (const att of item.attachments) {
      let data: Buffer
      if (att.fileId) {
        try {
          const fileData = await getFile(att.fileId)
          if (!fileData || fileData.length === 0) {
            throw new AttachmentStorageError({
              entryId: entry.id,
              attachmentId: att.id,
              fileId: att.fileId,
              filename: att.filename ?? null,
              cause: new Error('getFile returned null or empty buffer')
            })
          }
          data = fileData
        } catch (error) {
          // Re-throw our custom errors unchanged so route handlers can identify them
          if (error instanceof AttachmentStorageError) {
            throw error
          }
          throw new AttachmentStorageError({
            entryId: entry.id,
            attachmentId: att.id,
            fileId: att.fileId,
            filename: att.filename ?? null,
            cause: error
          })
        }
      } else {
        throw new AttachmentStorageError({
          entryId: entry.id,
          attachmentId: att.id,
          fileId: null,
          filename: att.filename ?? null,
          cause: new Error('Attachment record has no fileId')
        })
      }
      const isPdfFile = isPdf(data)
      data = isPdfFile ? data : await convertToPng(data)
      attachments.push({
        ...att,
        data,
        mimeType: isPdfFile ? 'application/pdf' : 'image/png',
        attachmentNum: attachmentNum++
      })
    }
    const price = attachments.reduce((sum, att) => {
      if (!att.isNotReceipt && att.value) {
        return sum + att.value
      }
      return sum
    }, 0)
    parts.push({
      date: new Date(item.date),
      description: item.description,
      price,
      attachments,
      attachmentNums: attachments.map((att) => att.attachmentNum).join(', ')
    })
  }

  // Add mileages
  for (const mileage of entry.mileages) {
    const mileageRate = rateOf(mileage, currentRate)
    parts.push({
      date: new Date(mileage.date),
      description: `Kilometrikorvaus: ${mileage.description}\nReitti: ${mileage.route}\nMatkan pituus: ${mileage.distance} km\nRekisterinumero: ${mileage.plateNo}`,
      // To cents like the voucher, so that the total and the barcode match it
      price: toCents(mileage.distance * mileageRate) / 100,
      attachments: [],
      // A mileage has no receipts: the column shows its rate instead
      attachmentNums: `${mileageRate} €/km`
    })
  }

  return parts
}
