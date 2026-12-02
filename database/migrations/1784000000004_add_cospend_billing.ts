import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.createTable('cospend_bills', (table) => {
      table.increments('id')
      table.integer('buyer_id').notNullable()
      table.integer('supplier_id').notNullable()
      table.string('target', 64).notNullable()
      table.uuid('reference').notNullable().unique()
      table.string('title').notNullable()
      table.string('currency', 3).notNullable()
      table.integer('remote_bill_id').nullable()
      table.decimal('amount', 15, 2).notNullable()
      table.timestamp('first_purchase_at', { useTz: true }).notNullable()
      table.timestamp('next_attempt_at', { useTz: true }).nullable()
      table.integer('attempts').notNullable().defaultTo(0)
      table.integer('revision').notNullable().defaultTo(1)
      table.unique(['target', 'supplier_id', 'buyer_id'])
      table.index(['target', 'next_attempt_at'])
    })
    this.schema.alterTable('orders', (table) => {
      table.integer('cospend_bill_id').references('id').inTable('cospend_bills').index()
    })
  }

  async down() {
    this.defer(async (db) => {
      if (await db.from('cospend_bills').first()) {
        throw new Error('Cannot remove Cospend billing with purchase records')
      }
    })
    this.schema.alterTable('orders', (table) => table.dropColumn('cospend_bill_id'))
    this.schema.dropTable('cospend_bills')
  }
}
