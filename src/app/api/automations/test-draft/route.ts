import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { validateStepsForActivation, validateTriggerForActivation } from '@/lib/automations/validate'
import { triggerMatches } from '@/lib/automations/engine'
import { fetchQrConnector } from '@/lib/whatsapp/qr-connector'
import { sendTextMessage } from '@/lib/whatsapp/meta-api'
import { decrypt } from '@/lib/whatsapp/encryption'
import { isValidE164, sanitizePhoneForMeta } from '@/lib/whatsapp/phone-utils'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import type { Automation } from '@/types'

export const runtime = 'nodejs'

type Step = { step_type: string; step_config: Record<string, unknown>; branches?: { yes?: Step[]; no?: Step[] } }

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('agent')
    const { data, error } = await supabase.from('whatsapp_channels')
      .select('channel_key,label,provider').eq('account_id', accountId)
      .in('provider', ['evolution', 'cloud'])
    if (error) throw error
    return NextResponse.json({ channels: [
      ...(data ?? []).map((row) => ({ key: row.channel_key, label: row.label || row.channel_key, provider: row.provider })),
    ] })
  } catch (error) { return toErrorResponse(error) }
}

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const body = await request.json().catch(() => null) as Record<string, unknown> | null
    if (!body || !Array.isArray(body.steps) || body.steps.length > 100)
      return NextResponse.json({ error: 'Etapas inválidas.' }, { status: 400 })
    const steps = body.steps as Step[]
    const triggerType = typeof body.trigger_type === 'string' ? body.trigger_type : ''
    const config = body.trigger_config && typeof body.trigger_config === 'object' ? body.trigger_config : {}
    const messageText = typeof body.message_text === 'string' ? body.message_text.slice(0, 2000) : ''
    const replyId = typeof body.interactive_reply_id === 'string' ? body.interactive_reply_id.slice(0, 200) : ''
    const issues = [
      ...validateTriggerForActivation(triggerType, config),
      ...validateStepsForActivation(steps),
    ]
    const matches = issues.length === 0 && triggerMatches({
      trigger_type: triggerType, trigger_config: config,
    } as Automation, { message_text: messageText, interactive_reply_id: replyId })
    const preview = steps.map((step, index) => ({ number: index + 1, type: step.step_type,
      text: step.step_type === 'send_message' ? String(step.step_config?.text ?? '') : null }))
    const result = { configured: issues.length === 0, matches, issues, steps: preview }
    if (body.mode !== 'send') return NextResponse.json(result)
    if (!matches) return NextResponse.json({ ...result, error: 'O gatilho não corresponde ao exemplo ou a configuração está incompleta.' }, { status: 400 })
    const firstTextStep = steps.find((step) => step.step_type === 'send_message')
    const text = typeof firstTextStep?.step_config?.text === 'string' ? firstTextStep.step_config.text.trim() : ''
    if (!text || text.length > 1000)
      return NextResponse.json({ ...result, error: 'O teste real exige uma etapa de mensagem de texto de até 1.000 caracteres.' }, { status: 400 })
    const phone = sanitizePhoneForMeta(String(body.phone ?? ''))
    if (!isValidE164(phone)) return NextResponse.json({ error: 'Número de teste inválido.' }, { status: 400 })
    const channelKey = typeof body.channel_key === 'string' ? body.channel_key : ''
    if (!channelKey) return NextResponse.json({ error: 'Selecione uma conexão.' }, { status: 400 })
    const limit = checkRateLimit(`automation-test-send:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)
    const testMessage = `[TESTE DE AUTOMAÇÃO]\n${text}`
    let messageId: string
    if (channelKey.startsWith('whatsapp_evolution')) {
      const { data: channel, error } = await supabase.from('whatsapp_channels')
        .select('channel_key,evolution_instance_name').eq('account_id', accountId)
        .eq('provider', 'evolution').eq('channel_key', channelKey).maybeSingle()
      if (error || !channel?.evolution_instance_name) return NextResponse.json({ error: 'Conexão Evolution não encontrada nesta conta.' }, { status: 404 })
      const response = await fetchQrConnector(accountId, 'messages/send', {
        method: 'POST', body: JSON.stringify({ phone, text: testMessage }),
      }, { instanceName: channel.evolution_instance_name, channelKey })
      const payload = await response.json().catch(() => null) as { messageId?: string; error?: string } | null
      if (!response.ok || !payload?.messageId)
        return NextResponse.json({ error: payload?.error ?? 'Falha no envio de teste pela Evolution.' }, { status: 502 })
      messageId = payload.messageId
    } else if (channelKey === 'whatsapp_cloud' || channelKey.startsWith('whatsapp_cloud:')) {
      const { data: channel, error: channelError } = await supabase.from('whatsapp_channels')
        .select('phone_number_id').eq('account_id', accountId).eq('provider', 'cloud')
        .eq('channel_key', channelKey).maybeSingle()
      if (channelError || !channel?.phone_number_id)
        return NextResponse.json({ error: 'Conexão Cloud API não encontrada nesta conta.' }, { status: 404 })
      const phoneId = channel.phone_number_id
      const { data: configRow, error } = await supabase.from('whatsapp_config')
        .select('phone_number_id,access_token').eq('account_id', accountId)
        .eq('phone_number_id', phoneId).maybeSingle()
      if (error || !configRow) return NextResponse.json({ error: 'Conexão Cloud API não encontrada nesta conta.' }, { status: 404 })
      const sent = await sendTextMessage({ phoneNumberId: phoneId, accessToken: decrypt(configRow.access_token), to: phone, text: testMessage })
      messageId = sent.messageId
    } else return NextResponse.json({ error: 'Conexão inválida.' }, { status: 400 })
    return NextResponse.json({ ...result, sent: true, message_id: messageId,
      note: 'Apenas a primeira mensagem de texto foi enviada ao número de teste. Nenhuma outra etapa foi executada.' })
  } catch (error) { return toErrorResponse(error) }
}
