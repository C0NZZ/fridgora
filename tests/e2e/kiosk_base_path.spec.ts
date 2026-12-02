import { expect, test } from '@playwright/test'
import { fillLoginForm } from './helpers/auth'
import { APP_MOUNT, MOUNTED_APP_URL } from './helpers/mounted_app'

test('signs in, buys a basket and logs out under a nested mount', async ({ page }) => {
  const rootRequests: string[] = []
  const origin = new URL(MOUNTED_APP_URL).origin
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (
      url.origin === origin &&
      url.pathname !== APP_MOUNT &&
      !url.pathname.startsWith(`${APP_MOUNT}/`)
    ) {
      rootRequests.push(url.pathname)
    }
  })

  await page.goto(`${MOUNTED_APP_URL}/kiosk`)
  await expect(page).toHaveURL(new RegExp(`^${MOUNTED_APP_URL}/login(?:\\?|$)`))
  await fillLoginForm(page, 'kiosk@localhost', 'incorrect-password')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page).toHaveURL(`${MOUNTED_APP_URL}/login`)
  await fillLoginForm(page, 'kiosk@localhost', 'kiosk123')
  await expect(page).toHaveURL(`${MOUNTED_APP_URL}/kiosk`)

  const cookies = await page.context().cookies()
  const session = cookies.find((cookie) => cookie.name === 'sbf-session')
  expect(session?.path).toBe(`${APP_MOUNT}/`)

  await expect(page.getByRole('button', { name: '8', exact: true })).toBeVisible()
  await page.keyboard.type('89992')
  await page.keyboard.press('Enter')
  await expect(page.getByText(/^Basket$|^Košík$/i)).toBeVisible()
  await expect(page.locator('audio')).toHaveAttribute(
    'src',
    `${APP_MOUNT}/uploads/music/e2e-public.mp3`
  )

  await page.locator('div.grid.grid-cols-3.gap-3 > div').first().click()
  await page.locator('button:has(.pi-shopping-cart)').first().click()
  const reloaded = page.waitForResponse(
    (response) =>
      response.url() === `${MOUNTED_APP_URL}/kiosk` &&
      response.request().headers()['x-inertia'] === 'true'
  )
  await page.getByRole('button', { name: /Complete Purchase|Dokončit nákup/i }).click()
  await expect(page.getByText(/Thank you|Díky/i)).toBeVisible()
  const reloadResponse = await reloaded
  const reloadedPage = await reloadResponse.json()
  expect(reloadedPage.url).toBe(`${APP_MOUNT}/kiosk`)

  await page.goto(`${MOUNTED_APP_URL}/kiosk/shop?keypadId=89992`)
  await page.getByRole('link', { name: /back|zpět/i }).click()
  await expect(page).toHaveURL(`${MOUNTED_APP_URL}/kiosk`)

  await expect(page.getByRole('button', { name: '0', exact: true })).toBeVisible()
  await page.keyboard.type('000000')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(`${MOUNTED_APP_URL}/`)
  await expect(page.getByRole('link', { name: /sign in|přihlásit/i })).toBeVisible()
  await page.goto(`${MOUNTED_APP_URL}/login`)
  await fillLoginForm(page, 'customer@localhost', 'customer123')
  await expect(page).toHaveURL(`${MOUNTED_APP_URL}/shop`)
  await page.goto(`${MOUNTED_APP_URL}/orders`)
  const breakdown = page.getByRole('row').getByRole('link', { name: 'Cospend', exact: true })
  await breakdown.click()
  await expect(page).toHaveURL(/[?&]cospendBill=\d+/)
  await expect(page.getByRole('heading', { name: /^fridgora-auto-/ })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'ID objednávky' })).toBeVisible()
  await expect(page.getByRole('row').getByText('Cospend', { exact: true })).toBeVisible()

  expect(rootRequests).toEqual([])
})

test('invoice pages link to Cospend when it handles new purchases', async ({ page }) => {
  await page.goto(`${MOUNTED_APP_URL}/login`)
  await fillLoginForm(page, 'admin@localhost', 'admin123')
  await expect(page).toHaveURL(`${MOUNTED_APP_URL}/shop`)

  for (const path of ['/invoices', '/supplier/invoice']) {
    await page.goto(`${MOUNTED_APP_URL}${path}`)
    await expect(page.getByText('Nové nákupy se účtují', { exact: false })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Otevřít projekt v Cospendu' })).toHaveAttribute(
      'href',
      'https://cloud.example.test/index.php/apps/cospend/p/test-fridge'
    )
  }
})
