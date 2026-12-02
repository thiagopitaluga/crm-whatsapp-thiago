/* Organizap outbound-only Ollama connector. No inbound ports or cloud keys. */
'use strict';
const server = new URL(
  process.env.ORGANIZAP_SERVER || 'https://organizap.tpxdigital.com'
);
const token = process.env.ORGANIZAP_CONNECTOR_TOKEN;
if (server.protocol !== 'https:' || !/^[a-f0-9]{64}$/.test(token || ''))
  throw new Error('Invalid connector configuration');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let stopped = false,
  models = [],
  busy = false;
async function report(body) {
  const r = await fetch(new URL('/api/ai/local/worker', server), {
    method: 'POST',
    redirect: 'error',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (r.status === 401) {
    stopped = true;
    // Tell the launcher not to reconnect a deliberately revoked credential.
    process.exitCode = 78;
    throw new Error('Connection revoked');
  }
  if (!r.ok) throw new Error('Connector request failed');
  return r.json();
}
async function listModels() {
  const response = await fetch('http://127.0.0.1:11434/api/tags', {
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error('Ollama offline');
  const data = await response.json();
  models = (data.models || [])
    .filter(
      (m) =>
        typeof m.name === 'string' &&
        !m.name.endsWith('-cloud') &&
        !m.remote_host
    )
    .slice(0, 30)
    .map((m) => ({ name: m.name }));
}
async function execute(job) {
  const payload = job.payload;
  if (
    !payload ||
    !models.some((m) => m.name === payload.model) ||
    !Array.isArray(payload.messages) ||
    JSON.stringify(payload).length > 180000
  )
    throw new Error('Invalid job payload');
  if (
    payload.messages.some(
      (m) =>
        !m ||
        !['system', 'user', 'assistant'].includes(m.role) ||
        typeof m.content !== 'string'
    )
  )
    throw new Error('Invalid messages');
  const remaining = Math.min(
    120000,
    Date.parse(job.expires_at) - Date.now() - 1000
  );
  if (!(remaining > 0)) throw new Error('Job expired');
  const response = await fetch('http://127.0.0.1:11434/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: payload.model,
      messages: payload.messages,
      stream: false,
      think: false,
      keep_alive: '5m',
      options: {
        num_ctx: 8192,
        num_predict: Math.max(
          1,
          Math.min(8192, Number(payload.max_tokens) || 500)
        ),
        temperature: Math.max(
          0,
          Math.min(1, Number(payload.temperature) || 0.2)
        ),
      },
    }),
    signal: AbortSignal.timeout(remaining),
  });
  if (!response.ok) throw new Error('Ollama generation failed');
  const data = await response.json();
  if (
    typeof data.message?.content !== 'string' ||
    !data.message.content.trim() ||
    data.done_reason === 'length'
  )
    throw new Error('Incomplete generation');
  return {
    text: data.message.content,
    prompt_tokens: data.prompt_eval_count,
    completion_tokens: data.eval_count,
  };
}
const heartbeat = setInterval(() => {
  if (busy && !stopped)
    void report({ action: 'heartbeat', models }).catch(() => {});
}, 20000);
async function main() {
  while (!stopped) {
    try {
      await listModels();
      const { job } = await report({ action: 'poll', models });
      if (!job) {
        await sleep(4000);
        continue;
      }
      busy = true;
      let result = null;
      try {
        result = await execute(job);
      } catch {
        /* Never log conversation contents. */
      }
      try {
        await report({
          action: 'complete',
          id: job.id,
          lease_token: job.lease_token,
          result,
        });
      } catch {
        /* Expired requests cannot be applied. */
      }
      busy = false;
    } catch {
      busy = false;
      await sleep(8000);
    }
  }
  clearInterval(heartbeat);
}
process.on('SIGTERM', () => {
  stopped = true;
  clearInterval(heartbeat);
});
process.on('SIGINT', () => {
  stopped = true;
  clearInterval(heartbeat);
});
main().catch(() => {
  clearInterval(heartbeat);
  process.exitCode = 1;
});
