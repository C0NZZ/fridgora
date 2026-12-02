import { createHash } from 'node:crypto'
import env from '#start/env'
import { getCurrencyCode } from '#services/currency_service'

export default function getCospendConfig() {
  if (env.get('COSPEND_ENABLED') !== true) return null

  const nextcloud = env.get('COSPEND_NEXTCLOUD_URL')
  const projectId = env.get('COSPEND_PROJECT_ID')?.trim()
  const username = env.get('COSPEND_USERNAME')
  const password = env.get('COSPEND_APP_PASSWORD')
  const issuer = env.get('AUTH_PROVIDER_OIDC_ISSUER')
  const prefix = env.get('COSPEND_BILL_PREFIX') || 'fridgora-auto-'
  if (!nextcloud || !projectId || !username || !password || !issuer) {
    throw new Error(
      'Cospend requires the Nextcloud URL, project ID, username, app password and OIDC issuer'
    )
  }

  const url = new URL(nextcloud)
  const isLoopbackTest =
    env.get('NODE_ENV') === 'test' && url.protocol === 'http:' && url.hostname === '127.0.0.1'
  if (
    (!isLoopbackTest && url.protocol !== 'https:') ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error('COSPEND_NEXTCLOUD_URL must be an HTTPS Nextcloud base URL')
  }
  const invalidProjectId = ['.', '..'].includes(projectId) || /[/\\@]/.test(projectId)
  if (username.includes(':') || invalidProjectId || prefix.length > 200) {
    throw new Error('Invalid Cospend username, project ID or bill prefix')
  }

  const base = url.href.replace(/\/+$/, '')
  const project = encodeURIComponent(projectId)
  const apiUrl = `${base}/ocs/v2.php/apps/cospend/api/v1/projects/${project}`
  const currency = getCurrencyCode()

  return {
    apiUrl,
    projectUrl: `${base}/index.php/apps/cospend/p/${project}`,
    authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`,
    prefix,
    currency,
    issuer,
    target: createHash('sha256')
      .update(JSON.stringify([apiUrl, issuer, currency]))
      .digest('hex'),
  }
}

export type CospendConfig = NonNullable<ReturnType<typeof getCospendConfig>>
