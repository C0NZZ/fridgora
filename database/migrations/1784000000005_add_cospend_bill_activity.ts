import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('cospend_bills', (table) => {
      table.timestamp('last_activity_at', { useTz: true }).notNullable().defaultTo(this.now())
    })
    this.defer(async (db) => {
      await db.rawQuery(`
        UPDATE cospend_bills AS bill
        SET last_activity_at = GREATEST(bill.first_purchase_at, purchase.latest),
            next_attempt_at = CURRENT_TIMESTAMP,
            revision = bill.revision + 1
        FROM (
          SELECT cospend_bill_id, MAX(updated_at) AS latest
          FROM orders WHERE cospend_bill_id IS NOT NULL GROUP BY cospend_bill_id
        ) AS purchase
        WHERE bill.id = purchase.cospend_bill_id
      `)
    })
  }

  async down() {
    this.schema.alterTable('cospend_bills', (table) => table.dropColumn('last_activity_at'))
  }
}
