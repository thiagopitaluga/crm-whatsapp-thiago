import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const mocks = vi.hoisted(() => ({ send: vi.fn(), connector: vi.fn() }))
vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({ accountId: 'account', userId: 'agent', supabase: {} }),
  toErrorResponse: () => new Response('Internal server error', { status: 500 }),
}))
vi.mock('@/lib/whatsapp/meta-api', () => ({ sendTextMessage: mocks.send }))
vi.mock('@/lib/whatsapp/qr-connector', () => ({ fetchQrConnector: mocks.connector }))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }), rateLimitResponse: () => new Response('limited', { status: 429 }),
  RATE_LIMITS: { send: {} },
}))

import { POST } from './route'

const draft = {
  trigger_type: 'keyword_match', trigger_config: { keywords: ['preço'] },
  steps: [{ step_type: 'send_message', step_config: { text: 'Olá, segue o preço.' } }],
  message_text: 'Qual é o preço?',
}

beforeEach(() => { mocks.send.mockClear(); mocks.connector.mockClear() })

it('tests unsaved changes without sending', async () => {
  const response = await POST(new Request('https://crm.test', {
    method: 'POST', body: JSON.stringify(draft),
  }))
  expect(response.status).toBe(200)
  const result = await response.json()
  expect(result.matches).toBe(true)
  expect(result.steps[0].text).toBe('Olá, segue o preço.')
  expect(mocks.send).not.toHaveBeenCalled()
  expect(mocks.connector).not.toHaveBeenCalled()
})

it('refuses live send when the example does not match', async () => {
  const response = await POST(new Request('https://crm.test', {
    method: 'POST', body: JSON.stringify({ ...draft, mode: 'send', message_text: 'Boa tarde',
      phone: '5511999999999', channel_key: 'whatsapp_evolution' }),
  }))
  expect(response.status).toBe(400)
  expect(mocks.connector).not.toHaveBeenCalled()
})
