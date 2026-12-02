import '#tests/test_context'
import { test } from '@japa/runner'
import env from '#start/env'
import { UserFactory } from '#database/factories/user_factory'
import { ProductFactory } from '#database/factories/product_factory'
import { DeliveryFactory } from '#database/factories/delivery_factory'
import db from '@adonisjs/lucid/services/db'
import CospendBill from '#models/cospend_bill'
import InvoiceService from '#services/invoice_service'
import OrderService from '#services/order_service'
import DeliveryService from '#services/delivery_service'
import AdminService from '#services/admin_service'

test.group('Cospend checkout and invoices', (group) => {
  group.each.setup(() => {
    const original = env.get('COSPEND_ENABLED')
    const settings = {
      COSPEND_NEXTCLOUD_URL: 'https://cloud.example.test',
      COSPEND_PROJECT_ID: 'test-fridge',
      COSPEND_USERNAME: 'test-account',
      COSPEND_APP_PASSWORD: 'test-password',
      AUTH_PROVIDER_OIDC_ISSUER: 'https://cloud.example.test',
    } as const
    const keys = Object.keys(settings) as (keyof typeof settings)[]
    const before = keys.map((key) => env.get(key))
    for (const key of keys) env.set(key, settings[key])
    return () => {
      env.set('COSPEND_ENABLED', original)
      keys.forEach((key, index) => env.set(key, before[index]))
    }
  })

  test('FIFO purchases increase the same bill, separate suppliers, and include self-purchases', async ({
    client,
    assert,
    cleanup,
  }) => {
    const [buyer, firstSupplier] = await UserFactory.apply('supplier').createMany(2)
    const product = await ProductFactory.with('category').create()
    cleanup(async () => {
      await db.transaction(async (trx) => {
        const fixtureDeliveries = trx
          .from('deliveries')
          .where('product_id', product.id)
          .select('id')
        await trx.from('orders').whereIn('delivery_id', fixtureDeliveries).delete()
        await trx.from('invoices').where('buyer_id', buyer.id).delete()
        await trx.from('delivery_corrections').whereIn('delivery_id', fixtureDeliveries).delete()
        await trx.from('deliveries').where('product_id', product.id).delete()
        await trx.from('cospend_bills').where('buyer_id', buyer.id).delete()
        await trx.from('products').where('id', product.id).delete()
        if (product.categoryId !== null) {
          await trx.from('categories').where('id', product.categoryId).delete()
        }
        await trx.from('users').whereIn('id', [buyer.id, firstSupplier.id]).delete()
      })
    })

    const first = await DeliveryFactory.merge({
      productId: product.id,
      supplierId: firstSupplier.id,
      amountSupplied: 3,
      amountLeft: 3,
      price: 0.5,
    }).create()
    const second = await DeliveryFactory.merge({
      productId: product.id,
      supplierId: buyer.id,
      amountSupplied: 2,
      amountLeft: 2,
      price: 0.6,
    }).create()

    const orders = new OrderService()
    env.set('COSPEND_ENABLED', false)
    const historicalOrder = await orders.purchase(buyer.id, first.id, 'web')
    env.set('COSPEND_ENABLED', true)

    await client
      .post('/shop/purchase')
      .loginAs(buyer)
      .withCsrfToken()
      .json({ deliveryId: first.id, expectedPrice: 0.5 })
      .redirects(0)
    const basket = await orders.purchaseBasket(
      buyer.id,
      [
        { deliveryId: first.id, quantity: 1 },
        { deliveryId: second.id, quantity: 1 },
      ],
      'kiosk'
    )
    const bills = await CospendBill.query().where('buyerId', buyer.id).orderBy('id')
    assert.lengthOf(bills, 2)
    assert.equal(bills.find((bill) => bill.supplierId === firstSupplier.id)?.amount, 1)
    assert.equal(bills.find((bill) => bill.supplierId === buyer.id)?.amount, 0.6)
    assert.isTrue(basket.every((order) => order.cospendBillId !== null))

    const invoices = new InvoiceService()
    assert.deepEqual(await invoices.getUninvoicedSummary(firstSupplier.id), [
      { buyerId: buyer.id, buyerName: buyer.displayName, orderCount: 1, totalCost: 0.5 },
    ])
    const invoice = await invoices.generateInvoiceForBuyer(firstSupplier.id, buyer.id)
    await historicalOrder.refresh()
    assert.equal(historicalOrder.invoiceId, invoice?.id)
    assert.lengthOf(await invoices.generateInvoicesForUser(buyer.id, buyer.id), 0)

    await new DeliveryService().correctDelivery(firstSupplier, first.id, {
      amount: 3,
      price: 0.55,
      reason: 'Correct the shelf price',
    })
    const firstBill = bills.find((bill) => bill.supplierId === firstSupplier.id)!
    await firstBill.refresh()
    await historicalOrder.refresh()
    assert.equal(firstBill.amount, 1.1)
    assert.equal(historicalOrder.unitPrice, 0.5)

    const cancelled = basket.find((order) => order.deliveryId === second.id)!
    await new AdminService().stornoOrder(cancelled.id, buyer.id)
    const selfBill = bills.find((bill) => bill.supplierId === buyer.id)!
    await selfBill.refresh()
    assert.equal(selfBill.amount, 0)

    const orderUrl = `/orders?cospendBill=${firstBill.reference}`
    for (const user of [buyer, firstSupplier]) {
      const breakdown = await client
        .get(orderUrl)
        .loginAs(user)
        .header('X-Inertia', 'true')
        .header('X-Inertia-Version', '1')
      breakdown.assertStatus(200)
      const props = breakdown.body().props
      assert.equal(props.cospendBill.id, firstBill.id)
      assert.lengthOf(props.orders.data, 2)
      assert.equal(props.stats.totalSpend, 1.1)
    }
    const outsider = await UserFactory.create()
    cleanup(() => outsider.delete())
    const denied = await client.get(orderUrl).loginAs(outsider)
    denied.assertStatus(404)

    const response = await client
      .get('/invoices')
      .loginAs(buyer)
      .header('X-Inertia', 'true')
      .header('X-Inertia-Version', '1')
    response.assertStatus(200)
    assert.equal(
      response.body().props.cospendProjectUrl,
      'https://cloud.example.test/index.php/apps/cospend/p/test-fridge'
    )
  })
})
