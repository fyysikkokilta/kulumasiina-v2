import { cookies } from 'next/headers'
import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { z } from 'zod'

import { getSettings } from '@/data/getSettings'
import { db } from '@/db'
import {
  attachmentStorageErrorPayload,
  entryNotFoundErrorPayload,
  invalidEntryStatusErrorPayload
} from '@/lib/export-error'
import isAuthorized, { JWT_COOKIE } from '@/utils/isAuthorized'
import {
  AttachmentStorageError,
  generateCombinedPDF,
  generatePartsFromEntry
} from '@/utils/pdf-utils'

export async function GET(_request: NextRequest, { params }: RouteContext<'/api/entry/[id]/pdf'>) {
  const cookieStore = await cookies()
  const token = cookieStore.get(JWT_COOKIE)?.value
  const authorized = await isAuthorized(token)
  if (!authorized) {
    return NextResponse.json({ code: 'UNAUTHORIZED', message: 'Unauthorized.' }, { status: 401 })
  }

  try {
    const { id } = await params
    const parsedEntryId = z.uuid().safeParse(id)
    if (!parsedEntryId.success) {
      return NextResponse.json(
        { code: 'INVALID_ENTRY_IDS', message: 'Entry ID is invalid.' },
        { status: 400 }
      )
    }
    const entryId = parsedEntryId.data

    // Get entry with all related data
    const entry = await db.query.entry.findFirst({
      where: {
        id: entryId
      },
      with: {
        items: {
          with: {
            attachments: true
          }
        },
        mileages: true
      }
    })

    if (!entry) {
      return NextResponse.json(entryNotFoundErrorPayload(entryId), { status: 404 })
    }

    if (!['approved', 'paid', 'submitted', 'denied'].includes(entry.status)) {
      return NextResponse.json(invalidEntryStatusErrorPayload(entryId, entry.status), {
        status: 400
      })
    }

    // Generate parts from entry data
    const parts = await generatePartsFromEntry(entry, (await getSettings()).mileageRate)

    // Generate PDF
    const { filename, data } = await generateCombinedPDF(
      entryId,
      entry.status,
      entry.name,
      entry.iban,
      entry.govId,
      new Date(entry.submissionDate),
      entry.title,
      parts,
      entry.approvalNote,
      entry.approvalDate ? new Date(entry.approvalDate) : null,
      entry.paidDate ? new Date(entry.paidDate) : null,
      entry.rejectionDate ? new Date(entry.rejectionDate) : null,
      entry.rejectionNote
    )

    return new NextResponse(Buffer.from(data), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': data.length.toString()
      }
    })
  } catch (error) {
    if (error instanceof AttachmentStorageError) {
      console.error('AttachmentStorageError during PDF export:', error.message, error.cause)
      return NextResponse.json(
        attachmentStorageErrorPayload(
          error.entryId,
          error.attachmentId,
          error.fileId,
          error.filename
        ),
        { status: 500 }
      )
    }
    console.error('Error generating PDF:', error)
    return NextResponse.json(
      { code: 'INTERNAL_ERROR', message: 'Internal server error.' },
      { status: 500 }
    )
  }
}
