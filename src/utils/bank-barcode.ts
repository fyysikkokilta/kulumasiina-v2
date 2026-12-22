// The Finnish bank barcode ("pankkiviivakoodi", version 4) of a payment, as the 54 digits
// a bank accepts as a pasted "virtual barcode" and as the bars of its Code 128 symbol.
// Layout from Finanssiala's Pankkiviivakoodi-opas: version, IBAN, euros, cents, three
// reserved zeros, reference and due date.

const VERSION = '4'
const FINNISH_IBAN = /^FI\d{16}$/
const MAX_CENTS = 99_999_999
const REFERENCE_LENGTH = 20
const NO_DUE_DATE = '000000'
const REFERENCE_WEIGHTS = [7, 3, 1]
// Keeps the made-up reference at least four digits long, as banks expect
const REFERENCE_FLOOR = 1000n
const ID_HEX_DIGITS = 12

// Code 128: the 11 modules of each value 0-105 and the 13 of the stop, in base 36
const PATTERNS =
  '1cc 19o 19i wo wc uk y0 xw v8 18o 18k 17o 13w yk y6 158 z0 yu 19u 198 18u 1d0 19w 1gu 1fw 1f0 1eu 1gk 1f8 1f6 1co 1c6 186 108 uw ue 13c vc v6 1ag 17s 17m 14o 13i vi 15k 152 vq 1h2 1am 17y 1d4 1cy 1da 1g8 1fq 1ee 1go 1gi 1ei 1h6 18i 1hm 10w zw xc w6 to ti 13k 138 y8 xu tw tu 176 18w 1iy 178 vu 118 xo wu 15w z8 z6 1ic 1hw 1hu 1cu 1di 1iu 12w 10e v2 160 15u 1ig 1ia 15q 166 1ge 1im 1ac 1ao 1b0 4x7'
    .split(' ')
    .map((pattern) => Number.parseInt(pattern, 36).toString(2))
const START_C = 105
const STOP = 106
const CHECK_MODULO = 103

/** A Finnish reference number: the digits followed by their check digit */
export function withCheckDigit(digits: string): string {
  const sum = digits
    .split('')
    .toReversed()
    .reduce((acc, digit, index) => acc + Number(digit) * REFERENCE_WEIGHTS[index % 3], 0)
  return `${digits}${(10 - (sum % 10)) % 10}`
}

/**
 * A reference number for paying the entry. The barcode cannot carry a message and must
 * have a reference, so one is made up from the entry id; the same entry always gets the same one.
 */
export function referenceNumber(entryId: string): string {
  const hex = entryId.replaceAll('-', '').slice(0, ID_HEX_DIGITS)
  return withCheckDigit(String(BigInt(`0x${hex}`) + REFERENCE_FLOOR))
}

/** The 54 digits, or null when the payment does not fit a barcode: a foreign IBAN or a bad amount */
export function virtualBarcode(payment: {
  iban: string
  amountCents: number
  reference: string
}): string | null {
  const iban = payment.iban.replaceAll(/\s/g, '').toUpperCase()
  const { amountCents, reference } = payment
  if (
    !FINNISH_IBAN.test(iban) ||
    !Number.isInteger(amountCents) ||
    amountCents <= 0 ||
    amountCents > MAX_CENTS ||
    !/^\d{4,20}$/.test(reference)
  ) {
    return null
  }
  return [
    VERSION,
    iban.slice(2),
    String(amountCents).padStart(8, '0'),
    '000',
    reference.padStart(REFERENCE_LENGTH, '0'),
    NO_DUE_DATE
  ].join('')
}

const QUIET_ZONE = 10

/** The bars of the Code 128 symbol for drawing, in modules, with the empty margin a reader needs */
export function code128Bars(digits: string) {
  const modules = code128Modules(digits)
  return {
    width: modules.length + 2 * QUIET_ZONE,
    bars: [...modules.matchAll(/1+/g)].map((run) => ({
      x: run.index + QUIET_ZONE,
      width: run[0].length
    }))
  }
}

/** The modules of the Code 128 symbol (set C) of an even number of digits: '1' is a bar */
export function code128Modules(digits: string): string {
  const values = (digits.match(/\d{2}/g) ?? []).map(Number)
  const check =
    values.reduce((sum, value, index) => sum + value * (index + 1), START_C) % CHECK_MODULO
  return [START_C, ...values, check, STOP].map((value) => PATTERNS[value]).join('')
}
