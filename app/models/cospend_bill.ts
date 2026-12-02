import { DateTime } from 'luxon'
import { BaseModel, column } from '@adonisjs/lucid/orm'

export default class CospendBill extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare buyerId: number

  @column()
  declare supplierId: number

  @column()
  declare target: string

  @column()
  declare reference: string

  @column()
  declare title: string

  @column()
  declare currency: string

  @column()
  declare remoteBillId: number | null

  @column({ consume: Number })
  declare amount: number

  @column.dateTime()
  declare firstPurchaseAt: DateTime

  @column.dateTime()
  declare lastActivityAt: DateTime

  @column.dateTime()
  declare nextAttemptAt: DateTime | null

  @column()
  declare attempts: number

  @column()
  declare revision: number
}
