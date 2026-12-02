import type { HttpContext } from '@adonisjs/core/http'
import { resolvePage } from '#helpers/pagination'
import OrderService from '#services/order_service'
import CospendBill from '#models/cospend_bill'

export default class OrdersController {
  async index({ inertia, auth, request, response }: HttpContext) {
    const orderService = new OrderService()
    const page = resolvePage(request.input('page', 1))
    const channel = request.input('channel')
    const invoiced = request.input('invoiced')
    const sortBy = request.input('sortBy')
    const sortOrder = request.input('sortOrder')
    const billReference: unknown = request.input('cospendBill')
    const user = auth.user!
    let bill: CospendBill | null = null
    if (billReference !== undefined) {
      if (typeof billReference !== 'string') return response.notFound()
      if (/^[1-9]\d{0,9}$/.test(billReference) && Number(billReference) <= 2_147_483_647) {
        bill = await CospendBill.find(Number(billReference))
      } else if (/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(billReference)) {
        bill = await CospendBill.findBy('reference', billReference)
      }
      if (!bill || (!user.isAdmin && user.id !== bill.buyerId && user.id !== bill.supplierId)) {
        return response.notFound()
      }
    }

    const { orders, stats } = await orderService.getOrdersForUser(
      bill?.buyerId ?? user.id,
      page,
      20,
      {
        cospendBillId: bill?.id,
        channel: channel || undefined,
        invoiced: invoiced || undefined,
        sortBy: sortBy || undefined,
        sortOrder: sortOrder || undefined,
      }
    )

    return inertia.render('orders/index', {
      orders: orders.serialize(),
      stats,
      cospendBill: bill ? { id: bill.id, title: bill.title, reference: bill.reference } : null,
      filters: {
        channel: channel || '',
        invoiced: invoiced || '',
        sortBy: sortBy || '',
        sortOrder: sortOrder || '',
      },
    })
  }
}
