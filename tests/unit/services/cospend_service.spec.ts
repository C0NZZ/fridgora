import '#tests/test_context'
import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import CospendBill from '#models/cospend_bill'
import UserAuthIdentity from '#models/user_auth_identity'
import { UserFactory } from '#database/factories/user_factory'
import CospendService from '#services/cospend_service'
import { oidcIdentityKey } from '#services/oidc_identity_key'
import { randomUUID } from 'node:crypto'
import { DateTime } from 'luxon'
import Order from '#models/order'
import { ProductFactory } from '#database/factories/product_factory'
import { DeliveryFactory } from '#database/factories/delivery_factory'
import { cospendComment } from '#services/cospend_comment'

test.group('CospendService', () => {
  test('updates one running bill and recovers after a create response is lost', async ({
    assert,
    cleanup,
  }) => {
    const issuer = 'https://cloud.example.test'
    const apiUrl = `${issuer}/ocs/v2.php/apps/cospend/api/v1/projects/fridge`
    const [supplier, buyer] = await UserFactory.createMany(2)
    const target = randomUUID()
    const product = await ProductFactory.merge({ displayName: 'Cola' }).create()
    const delivery = await DeliveryFactory.merge({
      productId: product.id,
      supplierId: supplier.id,
    }).create()
    await UserAuthIdentity.createMany([
      {
        userId: supplier.id,
        provider: 'oidc',
        providerUserId: oidcIdentityKey(issuer, 'supplier'),
      },
      { userId: buyer.id, provider: 'oidc', providerUserId: oidcIdentityKey(issuer, 'buyer') },
    ])
    cleanup(async () => {
      await Order.query().where('deliveryId', delivery.id).delete()
      await CospendBill.query().where('target', target).delete()
      await delivery.delete()
      await product.delete()
      await UserAuthIdentity.query().whereIn('userId', [supplier.id, buyer.id]).delete()
      await db.from('users').whereIn('id', [supplier.id, buyer.id]).delete()
    })

    const currency = 'EUR'
    let projectCurrency = 'Euro'
    const bills = new Map<
      number,
      {
        id: number
        payer_id: number
        owerIds: number[]
        amount: number
        what: string
        comment: string
        timestamp: number
        deleted: number
      }
    >()
    let creates = 0
    let updates = 0
    const respond = (data: unknown) => Response.json({ ocs: { meta: { status: 'ok' }, data } })
    const fetchCospend: typeof fetch = async (input, init) => {
      const url = new URL(String(input))
      assert.equal(new Headers(init?.headers).get('OCS-APIRequest'), 'true')
      if (url.pathname === new URL(apiUrl).pathname) {
        return respond({
          currencyname: projectCurrency,
          members: [
            { id: 21, userid: 'supplier', activated: true },
            { id: 22, userid: 'buyer', activated: true },
            { id: 99, userid: null, name: 'buyer', activated: true },
          ],
        })
      }
      if (init?.method === 'POST') {
        creates++
        const body = JSON.parse(String(init.body))
        bills.set(creates, {
          id: creates,
          payer_id: body.payer,
          owerIds: [Number(body.payedFor)],
          amount: body.amount,
          what: body.what,
          comment: body.comment,
          timestamp: body.timestamp,
          deleted: 0,
        })
        if (creates === 1) throw new Error('Connection lost after create')
        return respond(creates)
      }
      if (init?.method === 'PUT') {
        updates++
        const id = Number(url.pathname.split('/').at(-1))
        const { amount, comment, timestamp, deleted } = JSON.parse(String(init.body))
        Object.assign(bills.get(id)!, { amount, comment, timestamp, deleted })
        return respond('')
      }
      if (url.pathname !== `${new URL(apiUrl).pathname}/bills`) {
        const id = Number(url.pathname.split('/').at(-1))
        return bills.has(id) ? respond(bills.get(id)) : new Response(null, { status: 404 })
      }
      assert.isTrue(Number(url.searchParams.get('limit')) > 0)
      const reference = url.searchParams.get('searchTerm')!
      return respond({
        bills: [...bills.values()].filter((bill) => bill.comment.includes(reference)),
      })
    }

    const service = new CospendService(
      {
        apiUrl,
        projectUrl: issuer,
        authorization: 'Basic test',
        prefix: 'fridge-',
        currency,
        issuer,
        target,
      },
      fetchCospend
    )
    const record = (userId: number, amount: number, createdAt: DateTime) =>
      db.transaction(async (trx) => {
        const ids = await service.recordPurchases(trx, userId, [
          { supplierId: supplier.id, amount },
        ])
        return Order.create(
          {
            buyerId: userId,
            deliveryId: delivery.id,
            unitPrice: amount,
            channel: 'web',
            cospendBillId: ids.get(supplier.id),
            createdAt,
          },
          { client: trx }
        )
      })
    const earlier = DateTime.fromISO('2026-01-03T19:23:00Z')
    const later = earlier.plus({ days: 1 })

    const first = await record(buyer.id, 0.5, earlier)
    projectCurrency = 'US Dollar'
    await assert.rejects(() => service.processDue(), 'Set the Cospend project currency to EUR')
    assert.equal(creates, 0)
    projectCurrency = 'Euro'
    await CospendBill.query().where('target', target).update({ lastActivityAt: earlier.toJSDate() })
    await service.processDue()
    const entry = await CospendBill.query().where('target', target).firstOrFail()
    assert.equal(entry.attempts, 1)
    assert.equal(creates, 1)
    assert.equal(bills.get(1)?.amount, 0.5)
    assert.equal(bills.get(1)?.timestamp, earlier.toSeconds())
    assert.include(bills.get(1)!.comment, `2026-01-03 19:23Z · Cola · 0.50 EUR · #${first.id}`)

    // Existing deployments already have reference-only comments.
    bills.get(1)!.comment = `Fridgora reference: ${entry.reference}`

    const [second] = await Promise.all([record(buyer.id, 0.6, later), record(buyer.id, 0.6, later)])
    await CospendBill.query().where('id', entry.id).update({ lastActivityAt: later.toJSDate() })
    await CospendBill.query()
      .where('id', entry.id)
      .update({ nextAttemptAt: new Date(0) })
    await Promise.all([service.processDue(), service.processDue()])
    assert.equal(creates, 1)
    assert.equal(updates, 1)
    assert.equal(bills.get(1)?.amount, 1.7)
    assert.equal(bills.get(1)?.timestamp, later.toSeconds())
    assert.include(bills.get(1)!.comment, `2026-01-04 19:23Z · Cola · 0.60 EUR · #${second.id}`)
    assert.include(bills.get(1)!.comment, `/orders?cospendBill=${entry.id}`)
    assert.equal(bills.get(1)?.what, `fridge-${supplier.id}-${buyer.id}`)
    assert.equal(bills.get(1)?.payer_id, 21)
    assert.deepEqual(bills.get(1)?.owerIds, [22])

    await db.transaction(async (trx) => {
      await CospendService.adjustBills(trx, [{ billId: entry.id, delta: -1.7 }])
      await Order.query({ client: trx }).where('cospendBillId', entry.id).delete()
    })
    await record(supplier.id, 0.6, later)
    await service.processDue()
    assert.equal(bills.get(1)?.amount, 0)
    assert.isAbove(bills.get(1)!.timestamp, later.toSeconds())
    assert.notInclude(bills.get(1)!.comment, 'Cola')
    assert.equal(bills.get(2)?.amount, 0.6)
    assert.equal(bills.get(2)?.payer_id, 21)
    assert.deepEqual(bills.get(2)?.owerIds, [21])
    assert.equal(creates, 2)
  })

  test('keeps the newest order lines and the breakdown link within the Cospend limit', ({
    assert,
  }) => {
    const reference = 'Fridgora reference: 8efe1562-0163-42f3-ae1b-7ca11e94838d'
    const url = 'https://fridge.example.test/orders?cospendBill=1'
    const lines = Array.from(
      { length: 10 },
      (_, index) => `2026-01-03 19:23Z · Long product name · 0.50 EUR · #${10 - index}`
    )
    const comment = cospendComment(reference, url, lines, 20)
    assert.isAtMost(comment.length, 300)
    assert.equal(comment.split('\n')[0], reference)
    assert.include(comment, lines[0])
    assert.include(comment, url)
    assert.match(comment, /\+ \d+ earlier orders/)
  })
})
