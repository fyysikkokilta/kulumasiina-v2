import { defineRelations } from 'drizzle-orm'
// oxlint-disable-next-line import/no-namespace -- defineRelations takes the whole schema module
import * as schema from './schema'

export const relations = defineRelations(schema, (r) => ({
  attachment: {
    item: r.one.item({
      from: r.attachment.itemId,
      to: r.item.id
    })
  },
  item: {
    attachments: r.many.attachment(),
    entry: r.one.entry({
      from: r.item.entryId,
      to: r.entry.id
    })
  },
  entry: {
    items: r.many.item(),
    mileages: r.many.mileage()
  },
  mileage: {
    entry: r.one.entry({
      from: r.mileage.entryId,
      to: r.entry.id
    })
  }
}))
