// Browser client for the Hush AI endpoints (Amazon Bedrock behind /api/ai/*).
const config = () => (typeof window !== 'undefined' && window.HUSH_CONFIG) || {};

export function aiAvailable() {
  return typeof config().aiApiBase === 'string';
}

export async function callAi(path, body, { timeoutMs = 20000 } = {}) {
  if (!aiAvailable()) throw new Error('AI is unavailable locally.');
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  let response;
  try {
    response = await fetch(`${config().aiApiBase.replace(/\/$/, '')}/api/ai/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: abort.signal,
    });
  } catch (error) {
    throw new Error(error?.name === 'AbortError' ? 'AI took too long. Try again.' : 'Could not reach the AI service. Check your connection.');
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try { data = await response.json(); } catch { /* handled below */ }
  if (response.status === 429) throw new Error('Too many AI requests. Wait a moment and try again.');
  if (!response.ok || !data?.result) throw new Error(data?.error || 'AI is unavailable right now. Try again later.');
  return data;
}

export const formatGeneratedAt = iso => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('en-MY', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
};
