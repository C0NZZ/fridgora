import '#tests/test_context'
import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import CospendBill from '#models/cospend_bill'
import UserAuthIdentity from '#models/user_auth_identity'
import { UserFactory } from '#database/factories/user_factory'
import CospendService from '#services/cospend_service'
import { oidcIdentityKey } from '#services/oidc_identity_key'
import { getCurrencyCode } from '#services/currency_service'
import { randomUUID } from 'node:crypto'

test.group('CospendService', () => {
  test('updates one running bill and recovers after a create response is lost', async ({
    assert,
    cleanup,
  }) => {
    const issuer = 'https://cloud.example.test'
    const apiUrl = `${issuer}/ocs/v2.php/apps/cospend/api/v1/projects/fridge`
    const [supplier, buyer] = await UserFactory.createMany(2)
    const target = randomUUID()
    await UserAuthIdentity.createMany([
      {
        userId: supplier.id,
        provider: 'oidc',
        providerUserId: oidcIdentityKey(issuer, 'supplier'),
      },
      { userId: buyer.id, provider: 'oidc', providerUserId: oidcIdentityKey(issuer, 'buyer') },
    ])
    cleanup(async () => {
      await CospendBill.query().where('target', target).delete()
      await UserAuthIdentity.query().whereIn('userId', [supplier.id, buyer.id]).delete()
      await db.from('users').whereIn('id', [supplier.id, buyer.id]).delete()
    })

    const currency = getCurrencyCode()
    const bills = new Map<
      number,
      {
        id: number
        payer_id: number
        owerIds: number[]
        amount: number
        what: string
        comment: string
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
          currencyname: currency,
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
          deleted: 0,
        })
        if (creates === 1) throw new Error('Connection lost after create')
        return respond(creates)
      }
      if (init?.method === 'PUT') {
        updates++
        const id = Number(url.pathname.split('/').at(-1))
        bills.get(id)!.amount = JSON.parse(String(init.body)).amount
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
    const record = (userId: number, amount: number) =>
      db.transaction((trx) =>
        service.recordPurchases(trx, userId, [{ supplierId: supplier.id, amount }])
      )

    await record(buyer.id, 0.5)
    await service.processDue()
    const entry = await CospendBill.query().where('target', target).firstOrFail()
    assert.equal(entry.attempts, 1)
    assert.equal(creates, 1)
    assert.equal(bills.get(1)?.amount, 0.5)

    await Promise.all([record(buyer.id, 0.6), record(buyer.id, 0.6)])
    await CospendBill.query()
      .where('id', entry.id)
      .update({ nextAttemptAt: new Date(0) })
    await Promise.all([service.processDue(), service.processDue()])
    assert.equal(creates, 1)
    assert.equal(updates, 1)
    assert.equal(bills.get(1)?.amount, 1.7)
    assert.equal(bills.get(1)?.what, `fridge-${supplier.id}-${buyer.id}`)
    assert.equal(bills.get(1)?.payer_id, 21)
    assert.deepEqual(bills.get(1)?.owerIds, [22])

    await db.transaction((trx) =>
      CospendService.adjustBills(trx, [{ billId: entry.id, delta: -1.7 }])
    )
    await record(supplier.id, 0.6)
    await service.processDue()
    assert.equal(bills.get(1)?.amount, 0)
    assert.equal(bills.get(2)?.amount, 0.6)
    assert.equal(bills.get(2)?.payer_id, 21)
    assert.deepEqual(bills.get(2)?.owerIds, [21])
    assert.equal(creates, 2)
  })
})
