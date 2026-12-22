// Without an order the database returns a changed row last, so rows would swap places after an edit
const orderBy = { date: 'asc', id: 'asc' } as const

// The id keeps rows of the same day in place. Attachments need no order: an edit saves them all again.
/** The `with` of an entry query: its items with their attachments and its mileages, oldest first */
export const entryRows = {
  items: { orderBy, with: { attachments: true } },
  mileages: { orderBy }
} as const
