import type { SupabaseClient } from '@supabase/supabase-js';
import { decrypt } from '@/lib/whatsapp/encryption';
import type { AiConfig } from './types';
import { aiChannelsOverlap, normalizeAiAgentSettings } from './agent-settings';
import {aiAutomationScopes,aiScopePaused,type AiAutomationScope} from './automation-scopes';

interface AiConfigRow {
  automation_paused?: boolean;
  chat_paused?:boolean;
  crm_paused?:boolean;
  provider: 'openai' | 'anthropic';
  model: string;
  api_key: string;
  system_prompt: string | null;
  is_active: boolean;
  auto_reply_enabled: boolean;
  auto_reply_max_per_conversation: number;
  handoff_agent_id: string | null;
  embeddings_api_key: string | null;
  agent_settings?: unknown;
  local_enabled?: boolean;
  local_connection_id?: string | null;
  local_model?: string | null;
  local_fallback_enabled?: boolean;
  local_crm_enabled?: boolean;
}

const CONFIG_COLUMNS =
  'provider, model, api_key, system_prompt, is_active, auto_reply_enabled, auto_reply_max_per_conversation, handoff_agent_id, embeddings_api_key, agent_settings, automation_paused, chat_paused, crm_paused, local_enabled, local_connection_id, local_model, local_fallback_enabled, local_crm_enabled';

/**
 * Load and decrypt the account's AI config for *use* (draft or
 * auto-reply). Returns `null` when there's no row or the master switch
 * (`is_active`) is off — both mean "AI is not available", which callers
 * treat identically. Throws only if the stored key can't be decrypted
 * (mismatched `ENCRYPTION_KEY`), so that distinct failure surfaces
 * rather than looking like "not configured".
 *
 * Works with any client: pass the RLS-scoped SSR client from a
 * dashboard route, or the service-role admin client from the webhook.
 */
export async function loadAiConfig(
  db: SupabaseClient,
  accountId: string,
  opts: { requireActive?: boolean; requireAutomation?: boolean; automationScope?:AiAutomationScope; channel?: string; agentId?: string; purpose?: 'crm' } = {}
): Promise<AiConfig | null> {
  const { requireActive = true } = opts;
  const { data, error } = await db
    .from('ai_configs')
    .select(CONFIG_COLUMNS)
    .eq('account_id', accountId)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  const row = data as AiConfigRow;
  // Account-wide pause preserves each agent's settings. Explicit manual tools
  // (drafts, transcription and Playground) remain available while paused.
  const scope=opts.automationScope ?? (opts.purpose==='crm'?'crm':'chat');
  const {chatPaused,crmPaused}=aiAutomationScopes(row);
  if (aiScopePaused(row,scope) && (requireActive || opts.requireAutomation || opts.purpose === 'crm')) return null;
  let agentProfile: Record<string, unknown> | null = null;
  let agentQuery = db
    .from('ai_agents')
    .select('id, name, system_prompt, is_active, auto_reply_enabled, auto_reply_max_per_conversation, handoff_agent_id, settings, channel_keys, is_default')
    .eq('account_id', accountId);
  if (opts.agentId) agentQuery = agentQuery.eq('id', opts.agentId);
  else if (!opts.channel) agentQuery = agentQuery.eq('is_default', true);
  const { data: agentProfiles, error: agentError } = await agentQuery;
  if (agentError) throw agentError;
  if (opts.agentId && !agentProfiles?.length) return null;
  const channelFamily = opts.channel?.split(':', 1)[0];
  const selectedAgent = (opts.agentId ? agentProfiles?.[0] : undefined) ?? (agentProfiles ?? []).find((profile) =>
    (profile.channel_keys ?? []).includes(opts.channel ?? '')
  ) ?? (agentProfiles ?? []).find((profile) =>
    Boolean(channelFamily && (profile.channel_keys ?? []).includes(channelFamily))
  ) ?? (agentProfiles ?? []).find((profile) => profile.is_default === true);
  if (selectedAgent) agentProfile = selectedAgent as unknown as Record<string, unknown>;

  const isActive = !chatPaused && (agentProfile
    ? agentProfile.is_active === true
    : row.is_active);
  // The Playground passes requireActive:false so an admin can test the
  // agent before flipping the master switch on.
  const settings = agentProfile?.settings ?? row.agent_settings;
  const agentSettings = normalizeAiAgentSettings(settings, isActive);
  if (crmPaused) agentSettings.crmActionsEnabled=false;
  if (opts.purpose === 'crm' ? !agentSettings.crmActionsEnabled : requireActive && !isActive) return null;
  // Defensive: the column is NOT NULL, but a partial write / manual DB
  // edit could leave it empty. Treat a missing key as "not configured"
  // rather than letting decrypt() throw on null.
  const crmRequest=opts.purpose==='crm' || ['crm','any','both'].includes(opts.automationScope??'');
  const local = Boolean(row.local_enabled && row.local_connection_id && row.local_model && (!crmRequest || row.local_crm_enabled));
  if (!row.api_key && !local) return null;

  // The embeddings key is optional and independent of the chat key —
  // a corrupt/undecryptable one should downgrade to lexical KB, not
  // take down draft/auto-reply, so decrypt failures are swallowed here.
  let embeddingsApiKey: string | null = null;
  if (row.embeddings_api_key) {
    try {
      embeddingsApiKey = decrypt(row.embeddings_api_key);
    } catch {
      // Not silent — a rotated/mismatched ENCRYPTION_KEY here means
      // semantic search quietly stops working, so leave a breadcrumb.
      console.error(
        `[ai config] embeddings key for account ${accountId} could not be decrypted — check ENCRYPTION_KEY; semantic search is disabled until it is re-entered.`
      );
      embeddingsApiKey = null;
    }
  }

  const channelKeys = agentProfile?.channel_keys;
  if (Array.isArray(channelKeys)) {
    agentSettings.enabledChannels = channelKeys.filter((v): v is string => typeof v === 'string');
  }
  if (opts.purpose === 'crm' && opts.channel && !agentSettings.enabledChannels.some((key) => aiChannelsOverlap(key, opts.channel!))) return null;
  let cloudKey='';
  if(row.api_key){
    try{cloudKey=decrypt(row.api_key);}catch(error){
      if(!local)throw error;
      console.error('[ai config] cloud fallback key unavailable; local engine remains usable');
    }
  }
  return {
    agentId: typeof agentProfile?.id === 'string' ? agentProfile.id : undefined,
    agentName: typeof agentProfile?.name === 'string' ? agentProfile.name : agentSettings.name,
    provider: row.provider,
    model: agentSettings.responseModel || row.model,
    apiKey: cloudKey,
    ...(local ? {localConnection:{accountId,id:row.local_connection_id!,model:row.local_model!,fallbackEnabled:row.local_fallback_enabled === true}} : {}),
    systemPrompt: agentProfile && typeof agentProfile.system_prompt === 'string'
      ? agentProfile.system_prompt
      : row.system_prompt,
    isActive,
    autoReplyEnabled: agentProfile
      ? agentProfile.auto_reply_enabled === true
      : row.auto_reply_enabled,
    autoReplyMaxPerConversation: agentProfile && typeof agentProfile.auto_reply_max_per_conversation === 'number'
      ? agentProfile.auto_reply_max_per_conversation
      : row.auto_reply_max_per_conversation,
    handoffAgentId: agentProfile
      ? (typeof agentProfile.handoff_agent_id === 'string' ? agentProfile.handoff_agent_id : null)
      : row.handoff_agent_id,
    embeddingsApiKey,
    agentSettings,
  };
}

/**
 * Load + decrypt just the embeddings key, independent of `is_active`.
 * Used by the knowledge-base ingest routes so the KB gets embedded (and
 * semantic search works) whenever an embeddings key is present, even if
 * the assistant's master switch is currently off.
 *
 * Returns `{ key, corrupt }`: `key` is null when there's no key OR it
 * can't be decrypted; `corrupt` distinguishes those cases so callers can
 * warn ("a key is set but unusable") rather than silently indexing
 * lexical-only and reporting success.
 */
export async function loadEmbeddingsKey(
  db: SupabaseClient,
  accountId: string
): Promise<{ key: string | null; corrupt: boolean }> {
  const { data, error } = await db
    .from('ai_configs')
    .select('embeddings_api_key')
    .eq('account_id', accountId)
    .maybeSingle();
  if (error || !data?.embeddings_api_key) return { key: null, corrupt: false };
  try {
    return { key: decrypt(data.embeddings_api_key), corrupt: false };
  } catch {
    console.error(
      `[ai config] embeddings key for account ${accountId} could not be decrypted — check ENCRYPTION_KEY.`
    );
    return { key: null, corrupt: true };
  }
}
