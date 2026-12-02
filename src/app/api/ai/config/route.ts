import { NextResponse } from 'next/server';
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { encrypt, decrypt } from '@/lib/whatsapp/encryption';
import { validateAiCredentials } from '@/lib/ai/validate';
import { embedTexts } from '@/lib/ai/embeddings';
import { AiError, type AiProvider } from '@/lib/ai/types';
import {
  aiChannelsOverlap,
  normalizeAiAgentSettings,
  validateAiAgentSettings,
} from '@/lib/ai/agent-settings';

function bad(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

/**
 * GET /api/ai/config
 *
 * Any member may read the config so the inbox/settings can reflect
 * whether AI is set up. The encrypted key is NEVER returned — only a
 * `has_key` flag; the settings form shows a masked placeholder.
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount();

    const { data, error } = await supabase
      .from('ai_configs')
      // `api_key` is selected only to derive `has_key` — it is stripped
      // out below and never returned to the client.
      .select(
        'provider, model, system_prompt, is_active, auto_reply_enabled, auto_reply_max_per_conversation, handoff_agent_id, api_key, embeddings_api_key, agent_settings'
      )
      .eq('account_id', accountId)
      .maybeSingle();

    if (error) {
      console.error('[ai/config GET] fetch error:', error);
      return NextResponse.json(
        { error: 'Failed to load AI configuration' },
        { status: 500 }
      );
    }

    const agentId = new URL(request.url).searchParams.get('agent_id');
    let profile: Record<string, unknown> | null = null;
    if (agentId) {
      const { data: agent, error: agentError } = await supabase
        .from('ai_agents')
        .select('id, name, system_prompt, is_active, auto_reply_enabled, auto_reply_max_per_conversation, handoff_agent_id, settings, channel_keys')
        .eq('account_id', accountId)
        .eq('id', agentId)
        .maybeSingle();
      if (agentError) return NextResponse.json({ error: agentError.message }, { status: 500 });
      if (agent) profile = agent as unknown as Record<string, unknown>;
    }
    if (!data) return NextResponse.json({ configured: false, agent: profile });
    // The keys are selected only to derive the has_* flags; neither is
    // returned to the client.
    const { api_key, embeddings_api_key, ...safe } = data;
    return NextResponse.json({
      configured: true,
      has_key: !!api_key,
      has_embeddings_key: !!embeddings_api_key,
      ...safe,
      ...(profile ? {
        agent_id: profile.id,
        agent_name: profile.name,
        system_prompt: profile.system_prompt,
        is_active: profile.is_active,
        auto_reply_enabled: profile.auto_reply_enabled,
        auto_reply_max_per_conversation: profile.auto_reply_max_per_conversation,
        handoff_agent_id: profile.handoff_agent_id,
        agent_settings: {
          ...(profile.settings && typeof profile.settings === 'object' ? profile.settings : {}),
          enabledChannels: Array.isArray(profile.channel_keys) ? profile.channel_keys : [],
        },
      } : {}),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * POST /api/ai/config  (admin+)
 *
 * Upsert the account's AI config. Validates the key with the provider
 * before persisting (mirrors the WhatsApp config verifying with Meta
 * first), then stores the key AES-256-GCM-encrypted. When `api_key` is
 * omitted the existing stored key is reused (the form sends it only
 * when the user re-enters it).
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin');

    const limit = checkRateLimit(
      `ai-config:${userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') return bad('Invalid request body');

    const provider = body.provider as AiProvider;
    if (provider !== 'openai' && provider !== 'anthropic') {
      return bad('provider must be "openai" or "anthropic"');
    }
    const model = typeof body.model === 'string' ? body.model.trim() : '';
    if (!model) return bad('model is required');

    const systemPrompt =
      typeof body.system_prompt === 'string' && body.system_prompt.trim()
        ? body.system_prompt.trim()
        : null;
    const isActive = body.is_active === true;
    const autoReplyEnabled = body.auto_reply_enabled === true;
    const agentSettingsProvided = 'agent_settings' in body;
    const agentSettings = normalizeAiAgentSettings(body.agent_settings);
    const agentSettingsError = validateAiAgentSettings(agentSettings);
    if (agentSettingsProvided && agentSettingsError)
      return bad(agentSettingsError);
    const agentId = typeof body.agent_id === 'string' ? body.agent_id : '';
    let selectedAgent: { id: string } | null = null;
    if (agentId) {
      const { data, error } = await supabase.from('ai_agents')
        .select('id').eq('id', agentId).eq('account_id', accountId).maybeSingle();
      if (error) throw error;
      if (!data) return NextResponse.json({ error: 'Agente não encontrado.' }, { status: 404 });
      selectedAgent = data;
      const channelKeys = agentSettings.enabledChannels;
      const { data: peers, error: peersError } = await supabase.from('ai_agents')
        .select('id, name, channel_keys').eq('account_id', accountId).neq('id', agentId);
      if (peersError) throw peersError;
      const conflict = (peers ?? []).find((agent) => channelKeys.some((channel) => (agent.channel_keys ?? []).some((peerChannel: string) => aiChannelsOverlap(channel, peerChannel))));
      if (conflict) return NextResponse.json({ error: `${conflict.name} já está conectado a esse WhatsApp. Desconecte-o antes de atribuir o canal.` }, { status: 409 });
    }

    let maxPer = Number(body.auto_reply_max_per_conversation);
    if (!Number.isFinite(maxPer)) maxPer = 3;
    maxPer = Math.min(20, Math.max(1, Math.floor(maxPer)));

    // Handoff routing target for auto-reply. A non-empty string must be a
    // member of this account (else the conversation would be assigned to a
    // stranger); an empty string / null means "leave unassigned" (the
    // shared queue). Absent → left unchanged on update below.
    const rawHandoff =
      typeof body.handoff_agent_id === 'string'
        ? body.handoff_agent_id.trim()
        : '';
    const handoffProvided = 'handoff_agent_id' in body;
    let handoffAgentId: string | null = null;
    if (rawHandoff) {
      const { data: member } = await supabase
        .from('profiles')
        .select('user_id')
        .eq('account_id', accountId)
        .eq('user_id', rawHandoff)
        .maybeSingle();
      if (!member)
        return bad('handoff_agent_id must be a member of this account');
      handoffAgentId = rawHandoff;
    }

    const rawKey = typeof body.api_key === 'string' ? body.api_key.trim() : '';

    // Embeddings key (optional, for semantic KB search): a non-empty
    // string sets/replaces it; an explicit null clears it; absent leaves
    // it unchanged. The form only sends it when the admin edits it.
    const rawEmbeddingsKey =
      typeof body.embeddings_api_key === 'string'
        ? body.embeddings_api_key.trim()
        : '';
    const clearEmbeddingsKey = body.embeddings_api_key === null;

    // Reuse the stored key when the form didn't send a fresh one.
    const { data: existing } = await supabase
      .from('ai_configs')
      .select('id, provider, model, api_key, local_enabled')
      .eq('account_id', accountId)
      .maybeSingle();

    let apiKeyPlain = '';
    if (rawKey) {
      apiKeyPlain = rawKey;
    } else if (existing?.api_key) {
      try {
        apiKeyPlain = decrypt(existing.api_key);
      } catch {
        return bad(
          'Stored API key could not be decrypted — re-enter your key.'
        );
      }
    } else if (!existing?.local_enabled) {
      return bad('api_key is required');
    }

    // Only spend a provider round-trip when the credentials that affect
    // reachability actually changed. A save that just flips a toggle or
    // edits the system prompt on an existing, already-validated config
    // skips the call — no wasted token/latency on the account's key.
    const credentialsChanged =
      !existing ||
      rawKey !== '' ||
      provider !== existing.provider ||
      model !== existing.model;

    if (credentialsChanged && apiKeyPlain) {
      try {
        await validateAiCredentials({
          provider,
          model,
          apiKey: apiKeyPlain,
          systemPrompt,
          isActive,
          autoReplyEnabled,
          autoReplyMaxPerConversation: maxPer,
          handoffAgentId: null,
          embeddingsApiKey: null,
          agentSettings,
        });
      } catch (err) {
        if (err instanceof AiError) {
          return NextResponse.json(
            { error: err.message, code: err.code },
            { status: 400 }
          );
        }
        console.error('[ai/config POST] validation error:', err);
        return bad('Could not validate the API key with the provider.');
      }
    }

    // Validate a new embeddings key before storing (a cheap 1-input
    // embed), same "verify before save" discipline as the chat key.
    if (rawEmbeddingsKey) {
      try {
        await embedTexts(rawEmbeddingsKey, ['ping']);
      } catch (err) {
        if (err instanceof AiError) {
          return NextResponse.json(
            { error: `Embeddings key: ${err.message}`, code: err.code },
            { status: 400 }
          );
        }
        console.error('[ai/config POST] embeddings validation error:', err);
        return bad('Could not validate the embeddings key.');
      }
    }

    const encryptedKey = rawKey ? encrypt(rawKey) : null;
    const shared: Record<string, unknown> = {
      provider,
      model,
      system_prompt: systemPrompt,
      is_active: isActive,
      auto_reply_enabled: autoReplyEnabled,
      auto_reply_max_per_conversation: maxPer,
    };
    if (agentSettingsProvided) shared.agent_settings = agentSettings;
    // Only touch the handoff target when the form actually sent the field,
    // so a partial save (e.g. flipping a toggle) doesn't wipe it.
    if (handoffProvided) shared.handoff_agent_id = handoffAgentId;
    if (rawEmbeddingsKey) {
      shared.embeddings_api_key = encrypt(rawEmbeddingsKey);
    } else if (clearEmbeddingsKey) {
      shared.embeddings_api_key = null;
    }

    if (existing) {
      const { error: upErr } = await supabase
        .from('ai_configs')
        .update(encryptedKey ? { ...shared, api_key: encryptedKey } : shared)
        .eq('account_id', accountId);
      if (upErr) {
        console.error('[ai/config POST] update error:', upErr);
        return NextResponse.json(
          { error: 'Failed to save AI configuration' },
          { status: 500 }
        );
      }
    } else {
      const { error: insErr } = await supabase.from('ai_configs').insert({
        account_id: accountId,
        created_by: userId,
        api_key: encryptedKey, // guaranteed non-null: rawKey required when no existing row
        ...shared,
      });
      if (insErr) {
        console.error('[ai/config POST] insert error:', insErr);
        return NextResponse.json(
          { error: 'Failed to save AI configuration' },
          { status: 500 }
        );
      }
    }

    if (selectedAgent) {
      const { error: profileError } = await supabase.from('ai_agents').update({
        name: agentSettings.name,
        system_prompt: systemPrompt,
        is_active: isActive,
        auto_reply_enabled: autoReplyEnabled,
        auto_reply_max_per_conversation: maxPer,
        handoff_agent_id: handoffAgentId || null,
        settings: agentSettings,
        channel_keys: agentSettings.enabledChannels,
      }).eq('id', selectedAgent.id).eq('account_id', accountId);
      if (profileError) {
        console.error('[ai/config POST] agent profile update error:', profileError);
        return NextResponse.json({ error: 'A configuração geral foi salva, mas não foi possível atualizar este agente.' }, { status: 500 });
      }
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * DELETE /api/ai/config  (admin+)
 *
 * Removes the account's AI config (turns everything off and forgets the
 * key). Also used to recover from a corrupted encrypted key.
 */
export async function DELETE() {
  try {
    const { supabase, accountId } = await requireRole('admin');
    const { error } = await supabase
      .from('ai_configs')
      .delete()
      .eq('account_id', accountId);
    if (error) {
      console.error('[ai/config DELETE] error:', error);
      return NextResponse.json(
        { error: 'Failed to delete AI configuration' },
        { status: 500 }
      );
    }
    return NextResponse.json({ success: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
