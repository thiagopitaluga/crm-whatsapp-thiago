import { supabaseAdmin } from '../src/lib/ai/admin-client';
import { loadAiConfig } from '../src/lib/ai/config';
import { analyzeConversation } from '../src/lib/ai/conversation-analysis';

// Bundle for Node and execute with the same environment as the app.
// This checks analysis only: it never invokes CRM actions or sends messages.
async function main() {
  const [accountId, conversationId] = process.argv.slice(2);
  if (!accountId || !conversationId) throw Error('Provide account ID and conversation ID.');
  const db = supabaseAdmin();
  const { data: conversation, error } = await db.from('conversations')
    .select('id,channel,whatsapp_channel_key').eq('id', conversationId).eq('account_id', accountId).single();
  if (error) throw error;
  const config = await loadAiConfig(db, accountId, { channel: conversation.whatsapp_channel_key || conversation.channel, requireActive: false });
  if (!config) throw Error('AI is not configured for this account.');
  const analysis = await analyzeConversation(db, accountId, conversationId, config);
  console.log(JSON.stringify({ saved: true, temperature: analysis.temperature, quality: analysis.quality,
    summaryCharacters: analysis.summary.length, hasReasoning: Boolean(analysis.reasoning), analyzedAt: analysis.analyzed_at }));
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Analysis check failed.'); process.exitCode = 1; });
