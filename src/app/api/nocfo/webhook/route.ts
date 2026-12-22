import { timingSafeEqual } from 'node:crypto'

import { revalidateTag } from 'next/cache'

import { env } from '@/lib/env'
import { nocfoEnabled } from '@/lib/nocfo'
import { syncFromNocfo } from '@/lib/nocfo-sync'

const safeEqual = (a: string, b: string) => {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

function authorized(request: Request, password: string): boolean {
  const [scheme, encoded] = (request.headers.get('authorization') ?? '').split(' ')
  const expected = `${env.NOCFO_WEBHOOK_USERNAME}:${password}`
  return scheme === 'Basic' && safeEqual(Buffer.from(encoded ?? '', 'base64').toString(), expected)
}

/**
 * Target of a NoCFO webhook subscription, which signs its calls with basic auth.
 * The payload is not read: NoCFO does not document it, and a full sync is correct
 * whatever the event was.
 */
export async function POST(request: Request) {
  const password = env.NOCFO_WEBHOOK_PASSWORD
  if (!password || !nocfoEnabled()) {
    return new Response(null, { status: 404 })
  }
  if (!authorized(request, password)) {
    return new Response(null, { status: 401, headers: { 'WWW-Authenticate': 'Basic' } })
  }
  await syncFromNocfo()
  // The admin page must not show the status from before the sync
  revalidateTag('admin-entries', { expire: 0 })
  return new Response(null, { status: 204 })
}
