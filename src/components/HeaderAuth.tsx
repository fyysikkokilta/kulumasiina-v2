import { cookies } from 'next/headers'
import { connection } from 'next/server'

import isAuthorized, { JWT_COOKIE } from '@/utils/isAuthorized'

import { LoginButton } from './LoginButton'

export async function HeaderAuth() {
  // Verifying the JWT expiry reads the current time, so it must run per request
  await connection()
  const cookieStore = await cookies()
  const token = cookieStore.get(JWT_COOKIE)?.value
  const authorized = await isAuthorized(token)

  return <LoginButton authorized={authorized} />
}
