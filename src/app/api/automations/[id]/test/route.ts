import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { loadStepsTree } from '@/lib/automations/steps-tree'
import { validateStepsForActivation, validateTriggerForActivation } from '@/lib/automations/validate'
import { triggerMatches } from '@/lib/automations/engine'
import type { Automation } from '@/types'

/** Read-only dry run: validates configuration and matches a sample event. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireRole('viewer')
    const { id } = await params
    const { data: automation, error } = await supabaseAdmin().from('automations')
      .select('*').eq('id', id).eq('account_id', ctx.accountId).maybeSingle()
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    if (!automation) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const body = await request.json().catch(() => ({})) as Record<string, unknown>
    const sampleText = typeof body.message_text === 'string' ? body.message_text.slice(0, 2000) : ''
    const replyId = typeof body.interactive_reply_id === 'string' ? body.interactive_reply_id.slice(0, 200) : ''
    const steps = await loadStepsTree(id)
    const issues = [
      ...validateTriggerForActivation(automation.trigger_type, automation.trigger_config),
      ...validateStepsForActivation(steps),
    ]
    const matches = issues.length === 0 && triggerMatches(automation as Automation, {
      message_text: sampleText,
      interactive_reply_id: replyId,
    })
    const preview = steps.map((step, index) => ({
      number: index + 1,
      type: step.step_type,
      text: step.step_type === 'send_message' ? String(step.step_config?.text ?? '') : null,
    }))
    return NextResponse.json({
      matches: issues.length === 0 && matches,
      configured: issues.length === 0,
      active: automation.is_active,
      issues,
      steps: preview,
      note: 'Simulação sem envio de mensagens e sem alteração de contatos.',
    })
  } catch (error) {
    return toErrorResponse(error)
  }
}
