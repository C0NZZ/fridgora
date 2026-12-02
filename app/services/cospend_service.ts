import { randomUUID } from 'node:crypto'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import logger from '@adonisjs/core/services/logger'
import CospendBill from '#models/cospend_bill'
import Order from '#models/order'
import { publicAppUrl } from '#config/base_path'
import { cospendComment } from '#services/cospend_comment'
import { matchesCurrencyName } from '#services/currency_service'
import UserAuthIdentity from '#models/user_auth_identity'
import type { CospendConfig } from '#config/cospend'
import { oidcIdentityKey } from '#services/oidc_identity_key'
import { sumMoney } from '#shared/money'

interface CospendMember {
  id: number
  userid: string | null
  activated: boolean
}

interface RemoteBill {
  id: number
  payer_id: number
  owerIds: number[]
  amount: number
  what: string
  comment: string
  timestamp: number
  deleted: number
}

class CospendHttpError extends Error {
  constructor(
    method: string,
    readonly status: number
  ) {
    super(`Cospend ${method} failed (HTTP ${status})`)
  }
}

// PostgreSQL advisory lock namespace for Cospend sync. Checkout never takes this lock.
const SYNC_LOCK = 0x43535044

export default class CospendService {
  constructor(
    private config: CospendConfig,
    private send: typeof fetch = fetch
  ) {}

  /** Add FIFO charges and get the bill IDs to attach to the orders in the same transaction. */
  async recordPurchases(
    trx: TransactionClientContract,
    buyerId: number,
    purchases: Array<{ supplierId: number; amount: number }>
  ) {
    const amounts = new Map<number, number>()
    for (const { supplierId, amount } of purchases) {
      amounts.set(supplierId, sumMoney([amounts.get(supplierId) ?? 0, amount]))
    }

    // One buyer per checkout. Lock pair rows in a consistent supplier order across baskets.
    const rows = new Map<number, number>()
    for (const [supplierId, amount] of [...amounts].sort(([a], [b]) => a - b)) {
      const now = new Date()
      const [row] = await trx
        .table('cospend_bills')
        .insert({
          target: this.config.target,
          supplier_id: supplierId,
          buyer_id: buyerId,
          reference: randomUUID(),
          title: `${this.config.prefix}${supplierId}-${buyerId}`,
          currency: this.config.currency,
          amount,
          first_purchase_at: now,
          last_activity_at: now,
          next_attempt_at: now,
        })
        .onConflict(['target', 'supplier_id', 'buyer_id'])
        .merge({
          amount: trx.raw('cospend_bills.amount + EXCLUDED.amount'),
          revision: trx.raw('cospend_bills.revision + 1'),
          last_activity_at: trx.raw(
            'GREATEST(cospend_bills.last_activity_at, EXCLUDED.last_activity_at)'
          ),
          next_attempt_at: trx.raw(
            'COALESCE(cospend_bills.next_attempt_at, EXCLUDED.next_attempt_at)'
          ),
        })
        .returning(['id', 'currency'])
      if (row.currency !== this.config.currency) {
        throw new Error('Use a new Cospend project when changing Fridgora currency')
      }
      rows.set(supplierId, row.id)
    }
    return rows
  }

  /** Reprice or reverse orders using their original Cospend billing destination. */
  static async adjustBills(
    trx: TransactionClientContract,
    changes: Array<{ billId: number | null; delta: number }>
  ) {
    const amounts = new Map<number, number>()
    for (const { billId, delta } of changes) {
      if (billId === null || delta === 0) continue
      amounts.set(billId, sumMoney([amounts.get(billId) ?? 0, delta]))
    }
    for (const [billId, delta] of [...amounts].sort(([a], [b]) => a - b)) {
      await trx
        .from('cospend_bills')
        .where('id', billId)
        .update({
          amount: trx.raw('amount + ?', [delta]),
          revision: trx.raw('revision + 1'),
          last_activity_at: trx.raw('GREATEST(last_activity_at, clock_timestamp())'),
          next_attempt_at: trx.raw('COALESCE(next_attempt_at, CURRENT_TIMESTAMP)'),
        })
    }
  }

  async processDue() {
    const due = await CospendBill.query()
      .where('target', this.config.target)
      .where('nextAttemptAt', '<=', new Date())
      .orderBy('nextAttemptAt')
      .orderBy('id')
      .limit(50)
      .select('id')
    if (due.length === 0) return

    const project = await this.request<{ currencyname: string; members: CospendMember[] }>('')
    if (!matchesCurrencyName(project.currencyname, this.config.currency)) {
      throw new Error(`Set the Cospend project currency to ${this.config.currency}`)
    }

    const deadline = Date.now() + 40_000
    for (const { id } of due) {
      if (Date.now() >= deadline) break
      await db.transaction(async (trx) => {
        const result = await trx.rawQuery('SELECT pg_try_advisory_xact_lock(?, ?) AS locked', [
          SYNC_LOCK,
          id,
        ])
        if (!result.rows[0].locked) return

        const bill = await CospendBill.query({ client: trx })
          .where('id', id)
          .where('nextAttemptAt', '<=', new Date())
          .first()
        if (!bill) return

        const unchanged = CospendBill.query({ client: trx })
          .where('id', id)
          .where('revision', bill.revision)
        try {
          const purchases = await Order.query({ client: trx })
            .where('cospendBillId', id)
            .preload('delivery', (query) => query.preload('product'))
            .orderBy('createdAt', 'desc')
            .orderBy('id', 'desc')
            .paginate(1, 10)
          // Checkout and corrections bump the revision with the order changes.
          if (!(await unchanged.clone().first())) return
          const reference = `Fridgora reference: ${bill.reference}`
          const lines = purchases.all().map((order) => {
            const date = order.createdAt.toUTC().toFormat("yyyy-MM-dd HH:mm'Z'")
            const name = order.delivery.product.displayName.replace(/\s+/g, ' ').trim()
            const characters = Array.from(name)
            const product = characters.length > 50 ? `${characters.slice(0, 49).join('')}…` : name
            return `${date} · ${product} · ${order.unitPrice.toFixed(2)} ${bill.currency} · #${order.id}`
          })
          const comment = cospendComment(
            reference,
            `${publicAppUrl()}/orders?cospendBill=${bill.id}`,
            lines,
            purchases.total
          )
          const remoteBillId = await this.syncBill(bill, project.members, trx, reference, comment)
          await unchanged.update({ attempts: 0, nextAttemptAt: null, remoteBillId })
        } catch (error) {
          const attempts = bill.attempts + 1
          await unchanged.update({
            attempts,
            nextAttemptAt: DateTime.now()
              .plus({ minutes: Math.min(60, 2 ** (attempts - 1)) })
              .toJSDate(),
          })
          logger.warn({ err: error, billId: id }, 'Cospend bill pending retry')
        }
      })
    }
  }

  private async syncBill(
    bill: CospendBill,
    members: CospendMember[],
    trx: TransactionClientContract,
    reference: string,
    comment: string
  ) {
    if (bill.currency !== this.config.currency) {
      throw new Error(`The Cospend bill was recorded in ${bill.currency}`)
    }
    const timestamp = Math.floor(bill.lastActivityAt.toSeconds())
    const existing = await this.findBill(bill, reference)
    if (!existing && bill.amount === 0) return null

    const identities = await UserAuthIdentity.query({ client: trx })
      .where('provider', 'oidc')
      .whereIn('userId', [bill.supplierId, bill.buyerId])
    const memberId = (userId: number) => {
      const keys = new Set(
        identities
          .filter((identity) => identity.userId === userId)
          .map((identity) => identity.providerUserId)
      )
      const matches = members.filter(
        (member) =>
          (existing || member.activated) &&
          member.userid &&
          keys.has(oidcIdentityKey(this.config.issuer, member.userid))
      )
      if (matches.length !== 1) {
        throw new Error(`Fridgora user #${userId} needs one matching linked Cospend member`)
      }
      return matches[0].id
    }
    const payer = memberId(bill.supplierId)
    const buyer = memberId(bill.buyerId)

    if (existing) {
      if (
        existing.payer_id !== payer ||
        existing.owerIds.length !== 1 ||
        existing.owerIds[0] !== buyer
      ) {
        throw new Error('Cospend bill participants have changed')
      }
      if (
        existing.amount !== bill.amount ||
        existing.deleted !== 0 ||
        existing.timestamp !== timestamp ||
        existing.comment !== comment
      ) {
        await this.request(`/bills/${existing.id}`, 'PUT', {
          amount: bill.amount,
          timestamp,
          comment,
          deleted: 0,
        })
      }
      return existing.id
    }

    const id = await this.request<number>('/bills', 'POST', {
      what: bill.title,
      comment,
      payer,
      payedFor: String(buyer),
      amount: bill.amount,
      timestamp,
      repeat: 'n',
    })
    if (!Number.isInteger(id) || id < 1) throw new Error('Cospend did not return a bill ID')
    return id
  }

  private async findBill(bill: CospendBill, reference: string) {
    if (bill.remoteBillId !== null) {
      try {
        const existing = await this.request<RemoteBill>(`/bills/${bill.remoteBillId}`)
        if (existing.comment.split(/\r?\n/, 1)[0] !== reference || existing.what !== bill.title) {
          throw new Error('Cospend bill title or reference changed')
        }
        return existing
      } catch (error) {
        if (!(error instanceof CospendHttpError) || error.status !== 404) throw error
      }
    }

    // A previous POST may have succeeded even if its response was lost.
    const { bills } = await this.request<{ bills: RemoteBill[] }>(
      `/bills?limit=100&searchTerm=${bill.reference}`
    )
    const matching = bills.filter((remote) => remote.comment.split(/\r?\n/, 1)[0] === reference)
    if (matching.length > 1 || matching.some((remote) => remote.what !== bill.title)) {
      throw new Error('Cospend bill reference has been duplicated or renamed')
    }
    return matching[0] ?? null
  }

  private async request<T>(path: string, method = 'GET', body?: Record<string, unknown>) {
    const url = new URL(`${this.config.apiUrl}${path}`)
    url.searchParams.set('format', 'json')
    const response = await this.send(url, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
      headers: {
        'Authorization': this.config.authorization,
        'OCS-APIRequest': 'true',
        'Accept': 'application/json',
        'Content-Type': 'application/json',
      },
      body: body && JSON.stringify(body),
    })
    if (!response.ok) throw new CospendHttpError(method, response.status)
    const result = (await response.json()) as {
      ocs?: { meta?: { status: string }; data: T }
    }
    if (result.ocs?.meta?.status !== 'ok')
      throw new Error(`Cospend ${method} returned an OCS error`)
    return result.ocs.data
  }
}
