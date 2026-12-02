import { supabaseAdmin } from './admin-client';
import {
  AiError,
  type AiConfig,
  type ProviderResult,
  type ChatMessage,
} from './types';

export const LOCAL_CONTEXT_CHARS = 18000;
export async function generateLocalReply(args: {
  connection: NonNullable<AiConfig['localConnection']>;
  systemPrompt: string;
  messages: ChatMessage[];
  maxTokens: number;
  creativity: number;
  timeoutMs?: number;
}): Promise<ProviderResult> {
  const { connection } = args;
  const size =
    args.systemPrompt.length +
    args.messages.reduce((sum, m) => sum + m.content.length, 0);
  if (size > LOCAL_CONTEXT_CHARS)
    throw new AiError(
      'Este histórico é grande demais para o perfil local deste computador. Use a alternativa na nuvem ou reduza o histórico.',
      { code: 'local_context_limit', status: 422 }
    );
  const db = supabaseAdmin();
  const timeout = Math.min(120000, Math.max(5000, args.timeoutMs ?? 90000));
  const { data: id, error } = await db.rpc('enqueue_local_ai', {
    p_account: connection.accountId,
    p_connection: connection.id,
    p_timeout: Math.ceil(timeout / 1000),
    p_payload: {
      model: connection.model,
      messages: [
        { role: 'system', content: args.systemPrompt },
        ...args.messages,
      ],
      max_tokens: Math.min(8192, Math.max(1, args.maxTokens)),
      temperature: args.creativity,
    },
  });
  if (error)
    throw new AiError(
      error.message.includes('local_busy')
        ? 'O computador está ocupado. Tente novamente em instantes.'
        : 'O conector Ollama está offline ou o modelo não está disponível.',
      {
        code: error.message.includes('local_busy')
          ? 'local_busy'
          : 'local_offline',
        status: 503,
      }
    );
  if (!id)
    throw new AiError('Não foi possível iniciar a geração local.', {
      code: 'local_offline',
      status: 503,
    });
  try {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const { data: job, error: readError } = await db
        .from('ai_local_jobs')
        .select('status,result,error')
        .eq('id', id)
        .eq('account_id', connection.accountId)
        .eq('connection_id', connection.id)
        .maybeSingle();
      if (readError)
        throw new AiError('Não foi possível acompanhar a geração local.', {
          code: 'local_network',
          status: 503,
        });
      if (!job || job.status === 'failed')
        throw new AiError(
          'O Ollama não conseguiu concluir a resposta. Verifique o computador e o modelo.',
          { code: 'local_generation', status: 503 }
        );
      if (job.status === 'done') {
        const result = job.result;
        if (!result || typeof result.text !== 'string' || !result.text.trim())
          throw new AiError('O modelo local devolveu uma resposta vazia.', {
            code: 'local_empty',
            status: 502,
          });
        const tokens = (v: unknown) =>
          typeof v === 'number' && Number.isFinite(v)
            ? Math.max(0, Math.floor(v))
            : 0;
        const prompt = tokens(result.prompt_tokens),
          completion = tokens(result.completion_tokens);
        return {
          text: result.text,
          usage: {
            promptTokens: prompt,
            completionTokens: completion,
            totalTokens: prompt + completion,
            provider: 'ollama',
            model: connection.model,
          },
        };
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    throw new AiError(
      'O computador demorou para responder. A geração local foi cancelada.',
      { code: 'local_timeout', status: 504 }
    );
  } finally {
    // Conversation snippets and results are temporary transport, not another
    // copy of CRM history. Expired orphan jobs are also removed on polling.
    await db
      .from('ai_local_jobs')
      .delete()
      .eq('id', id)
      .eq('account_id', connection.accountId);
  }
}
