import { z } from 'zod'

const KEY = 'kulumasiina-payee'
// Never the personal identity code: this stays readable in the browser
const payeeSchema = z.object({ name: z.string(), contact: z.string(), iban: z.string() })
export type Payee = z.infer<typeof payeeSchema>

/** The raw saved text, which stays equal between renders. Null when there is none or storage is blocked. */
export function readSavedPayee(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function parsePayee(saved: string | null): Payee | null {
  if (saved === null) {
    return null
  }
  try {
    return payeeSchema.safeParse(JSON.parse(saved)).data ?? null
  } catch {
    return null
  }
}

/** Saves the payee in this browser, or forgets the saved one when given null */
export function savePayee(payee: Payee | null) {
  try {
    if (payee) {
      localStorage.setItem(KEY, JSON.stringify(payee))
    } else {
      localStorage.removeItem(KEY)
    }
  } catch (error) {
    // The claim is already sent; only the convenience is lost
    console.warn('Could not save the payee details in this browser', error)
  }
}
