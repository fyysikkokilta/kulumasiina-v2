import { cookies } from 'next/headers'
import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { db } from '@/db'
import { getFile } from '@/lib/storage'
import isAuthorized, { JWT_COOKIE } from '@/utils/isAuthorized'
import { isPdf } from '@/utils/validation'

export async function GET(request: NextRequest, { params }: RouteContext<'/api/attachment/[id]'>) {
  const { id } = await params
  const attachment = await db.query.attachment.findFirst({
    where: {
      fileId: id
    }
  })

  // Prevent public access to sent submissions
  const cookieStore = await cookies()
  const token = cookieStore.get(JWT_COOKIE)?.value
  const authorized = await isAuthorized(token)
  if (!!attachment && !authorized) {
    return new NextResponse(null, {
      status: 404
    })
  }

  let fileBuffer: Buffer | null
  try {
    fileBuffer = await getFile(id)
    if (!fileBuffer) {
      return new NextResponse('File not found', {
        status: 404
      })
    }
  } catch (error) {
    console.error(error)
    return new NextResponse('File not found', {
      status: 404
    })
  }

  // Guess mime type from filename extension
  const mimeType = isPdf(fileBuffer) ? 'application/pdf' : 'image/webp'

  return new NextResponse(Buffer.from(fileBuffer), {
    status: 200,
    headers: {
      'Content-Type': mimeType,
      'Content-Disposition': `attachment; filename="${encodeURIComponent(id)}"`
    }
  })
}
