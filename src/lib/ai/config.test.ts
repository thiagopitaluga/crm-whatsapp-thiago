import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

// decrypt is identity in tests so we don't depend on real ciphertext.
vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (v: string) => `plain:${v}`,
}))

import { loadAiConfig } from './config'

function dbReturning(row: Record<string, unknown> | null, profiles: Record<string, unknown>[] = []): SupabaseClient {
  const chain = {
    from: (table: string) => table === 'ai_agents' ? agents : chain,
    select: () => chain,
    eq: () => chain,
    maybeSingle: () => Promise.resolve({ data: row, error: null }),
  }
  const agents = {
    select: () => agents,
    eq: () => agents,
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: profiles, error: null }).then(resolve),
  }
  return chain as unknown as SupabaseClient
}

const ROW = {
  provider: 'openai',
  model: 'gpt-x',
  api_key: 'enc-key',
  system_prompt: null,
  is_active: false,
  auto_reply_enabled: false,
  auto_reply_max_per_conversation: 3,
  embeddings_api_key: null,
}

describe('loadAiConfig requireActive', () => {
  it('loads an independently configured local engine without a cloud key',async()=>{
    const result=await loadAiConfig(dbReturning({...ROW,api_key:null,local_enabled:true,local_connection_id:'pc',local_model:'qwen3:1.7b',local_fallback_enabled:false}),'acct',{requireActive:false});
    expect(result?.localConnection).toEqual({accountId:'acct',id:'pc',model:'qwen3:1.7b',fallbackEnabled:false});
    expect(result?.apiKey).toBe('');
  });
  it('keeps CRM decisions on the configured cloud provider until the local CRM scope is explicitly enabled',async()=>{
    const row={...ROW,local_enabled:true,local_connection_id:'pc',local_model:'qwen3:1.7b'};
    const cloud=await loadAiConfig(dbReturning(row),'acct',{requireActive:false,automationScope:'crm'});
    expect(cloud?.localConnection).toBeUndefined();
    const local=await loadAiConfig(dbReturning({...row,local_crm_enabled:true}),'acct',{requireActive:false,automationScope:'crm'});
    expect(local?.localConnection?.id).toBe('pc');
  });
  it('preserves cloud credentials and independent pause controls in local mode',async()=>{
    const row={...ROW,is_active:true,chat_paused:true,crm_paused:false,local_enabled:true,local_connection_id:'pc',local_model:'qwen3:1.7b',local_fallback_enabled:true};
    expect(await loadAiConfig(dbReturning(row),'acct')).toBeNull();
    const result=await loadAiConfig(dbReturning(row),'acct',{requireActive:false});
    expect(result?.apiKey).toBe('plain:enc-key');expect(result?.localConnection?.fallbackEnabled).toBe(true);
  });
  it('keeps CRM analysis running while chat replies are paused',async()=>{
    const row={...ROW,is_active:true,chat_paused:true,crm_paused:false,agent_settings:{crmActionsEnabled:true,enabledChannels:['whatsapp_evolution']}};
    expect(await loadAiConfig(dbReturning(row),'acct')).toBeNull();
    expect(await loadAiConfig(dbReturning(row),'acct',{requireActive:false,requireAutomation:true,automationScope:'crm'})).not.toBeNull();
    expect(await loadAiConfig(dbReturning(row),'acct',{purpose:'crm',channel:'whatsapp_evolution'})).not.toBeNull();
    const mixed=await loadAiConfig(dbReturning(row),'acct',{requireActive:false,requireAutomation:true,automationScope:'any'});
    expect(mixed?.isActive).toBe(false);expect(mixed?.agentSettings.crmActionsEnabled).toBe(true);
  });
  it('keeps chat replies running while CRM automation is paused',async()=>{
    const row={...ROW,is_active:true,chat_paused:false,crm_paused:true,agent_settings:{crmActionsEnabled:true}};
    expect((await loadAiConfig(dbReturning(row),'acct'))?.isActive).toBe(true);
    expect(await loadAiConfig(dbReturning(row),'acct',{requireActive:false,requireAutomation:true,automationScope:'crm'})).toBeNull();
    const mixed=await loadAiConfig(dbReturning(row),'acct',{requireActive:false,requireAutomation:true,automationScope:'any'});
    expect(mixed?.agentSettings.crmActionsEnabled).toBe(false);
    expect(await loadAiConfig(dbReturning(row),'acct',{automationScope:'both'})).toBeNull();
  });
  it('pauses all automatic AI paths without disabling agents or manual transcription', async () => {
    const row = {...ROW, is_active: true, automation_paused: true, agent_settings: {crmActionsEnabled: true}};
    const profiles = [{id: 'active-agent', is_active: true, is_default: true, settings: {crmActionsEnabled: true}}];
    expect(await loadAiConfig(dbReturning(row, profiles), 'acct')).toBeNull();
    expect(await loadAiConfig(dbReturning(row, profiles), 'acct', {purpose: 'crm'})).toBeNull();
    expect(await loadAiConfig(dbReturning(row, profiles), 'acct', {requireActive: false, requireAutomation: true})).toBeNull();
    expect(await loadAiConfig(dbReturning(row, profiles), 'acct', {requireActive: false})).not.toBeNull();
    expect(await loadAiConfig(dbReturning({...row, automation_paused: false}, profiles), 'acct')).not.toBeNull();
  })
  it('returns null for an inactive config by default', async () => {
    expect(await loadAiConfig(dbReturning(ROW), 'acct')).toBeNull()
  })

  it('returns the config when requireActive is false (Playground path)', async () => {
    const config = await loadAiConfig(dbReturning(ROW), 'acct', {
      requireActive: false,
    })
    expect(config).not.toBeNull()
    expect(config!.provider).toBe('openai')
    expect(config!.apiKey).toBe('plain:enc-key')
  })

  it('returns null when there is no row', async () => {
    expect(
      await loadAiConfig(dbReturning(null), 'acct', { requireActive: false }),
    ).toBeNull()
  })

  it('uses an exact channel match ahead of a default and a family match', async () => {
    const profiles = [
      { id: 'default', is_default: true, is_active: true, channel_keys: ['whatsapp_evolution'], settings: {} },
      { id: 'exact', is_active: true, channel_keys: ['whatsapp_evolution:123'], settings: {} },
    ];
    expect((await loadAiConfig(dbReturning(ROW, profiles), 'acct', { channel: 'whatsapp_evolution:123' }))?.agentId).toBe('exact');
    expect((await loadAiConfig(dbReturning(ROW, profiles), 'acct', { channel: 'whatsapp_evolution:456' }))?.agentId).toBe('default');
  })

  it('loads an explicitly selected non-default agent', async () => {
    const config = await loadAiConfig(dbReturning(ROW, [{ id: 'selected', is_default: false, is_active: true, settings: {} }]), 'acct', { agentId: 'selected' });
    expect(config?.agentId).toBe('selected');
  })

  it('does not fall back when an explicitly selected agent is missing', async () => {
    expect(await loadAiConfig(dbReturning({ ...ROW, is_active: true }), 'acct', { agentId: 'missing' })).toBeNull();
  })

  it('allows CRM actions with customer replies disabled, only on authorized channels', async () => {
    const row = { ...ROW, agent_settings: { crmActionsEnabled: true, enabledChannels: ['whatsapp_evolution'] } };
    expect(await loadAiConfig(dbReturning(row), 'acct', { purpose: 'crm', channel: 'whatsapp_evolution:123' })).not.toBeNull();
    expect(await loadAiConfig(dbReturning(row), 'acct', { purpose: 'crm', channel: 'whatsapp_cloud' })).toBeNull();
    expect(await loadAiConfig(dbReturning({ ...row, agent_settings: { crmActionsEnabled: false } }), 'acct', { purpose: 'crm' })).toBeNull();
  })
})
