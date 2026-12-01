import { expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({ accountId: 'account-a' }),
  toErrorResponse: () => new Response('Unauthorized', { status: 401 }),
}))
const mock = vi.hoisted(() => ({ row: null as Record<string, unknown> | null }))
vi.mock('@/lib/automations/admin-client', () => ({
  supabaseAdmin: () => ({ from: () => ({ select: () => ({ eq: (_key: string, value: string) => ({
    eq: () => ({ maybeSingle: async () => ({ data: value === 'target' ? mock.row : null, error: null }) }),
  }) }) }) }),
}))
vi.mock('@/lib/automations/steps-tree', () => ({
  loadStepsTree: async () => [{ step_type: 'send_message', step_config: { text: 'Olá' } }],
}))

import { POST } from './route'

it('simulates keyword matching without writing or sending', async () => {
  mock.row = { id: 'target', account_id: 'account-a', is_active: true,
    trigger_type: 'keyword_match', trigger_config: { keywords: ['preço'], match_type: 'contains' } }
  const response = await POST(new Request('https://crm.test', { method: 'POST', body: JSON.stringify({ message_text: 'Qual o preço?' }) }),
    { params: Promise.resolve({ id: 'target' }) })
  expect(response.status).toBe(200)
  const body = await response.json()
  expect(body.matches).toBe(true)
  expect(body.steps[0].text).toBe('Olá')
})

it('does not expose an automation from another account', async () => {
  mock.row = null
  const response = await POST(new Request('https://crm.test', { method: 'POST', body: '{}' }),
    { params: Promise.resolve({ id: 'foreign' }) })
  expect(response.status).toBe(404)
})
