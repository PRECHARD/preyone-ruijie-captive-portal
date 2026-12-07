/**
 * Optional LLM backends. If neither Gemini nor Ollama is configured, callers
 * fall back to quoting the retrieved records. A missing key must never cause
 * the assistant to invent an answer.
 */

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

export function llmConfigured(): boolean {
  const provider = (process.env.AI_PROVIDER || '').toLowerCase();
  if (provider === 'extractive' || provider === 'none') return false;
  if (provider === 'gemini') return Boolean(process.env.GEMINI_API_KEY);
  if (provider === 'ollama') return Boolean(process.env.OLLAMA_URL);
  return Boolean(process.env.GEMINI_API_KEY || process.env.OLLAMA_URL);
}

function useGemini(): boolean {
  const provider = (process.env.AI_PROVIDER || '').toLowerCase();
  if (provider === 'ollama' || provider === 'extractive' || provider === 'none') return false;
  return Boolean(process.env.GEMINI_API_KEY);
}

function useOllama(): boolean {
  const provider = (process.env.AI_PROVIDER || '').toLowerCase();
  if (provider === 'gemini' || provider === 'extractive' || provider === 'none') return false;
  if (provider === 'ollama') return Boolean(process.env.OLLAMA_URL);
  return !process.env.GEMINI_API_KEY && Boolean(process.env.OLLAMA_URL);
}

function ollamaBase(): string {
  return (process.env.OLLAMA_URL || '').replace(/\/+$/, '');
}

export async function generateGrounded(system: string, user: string): Promise<string> {
  if (useGemini()) return geminiGenerate(system, user);
  if (useOllama()) return ollamaGenerate(system, user);
  throw new Error('No LLM provider configured');
}

async function geminiGenerate(system: string, user: string): Promise<string> {
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const key = process.env.GEMINI_API_KEY || '';
  const response = await fetch(`${GEMINI_URL}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { temperature: 0.1, maxOutputTokens: 600 },
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new Error(`Gemini request failed (${response.status})`);
  }
  const body = await response.json() as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = body.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('').trim();
  if (!text) throw new Error('Gemini returned an empty reply');
  return text;
}

async function ollamaGenerate(system: string, user: string): Promise<string> {
  const response = await fetch(`${ollamaBase()}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: process.env.OLLAMA_MODEL || 'llama3.2',
      stream: false,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      options: { temperature: 0.1 },
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) throw new Error(`Ollama request failed (${response.status})`);
  const body = await response.json() as { message?: { content?: string } };
  const text = body.message?.content?.trim();
  if (!text) throw new Error('Ollama returned an empty reply');
  return text;
}

/** Best-effort embedding. Returns null when no provider is configured or the call fails. */
export async function embedText(text: string): Promise<number[] | null> {
  const clipped = text.slice(0, 8_000);
  try {
    if (useGemini()) return await geminiEmbed(clipped);
    if (useOllama() && process.env.OLLAMA_EMBED_MODEL) return await ollamaEmbed(clipped);
  } catch (err) {
    console.warn('Knowledge embedding skipped:', (err as Error).message);
  }
  return null;
}

async function geminiEmbed(text: string): Promise<number[] | null> {
  const model = process.env.GEMINI_EMBED_MODEL || 'text-embedding-004';
  const key = process.env.GEMINI_API_KEY || '';
  const response = await fetch(`${GEMINI_URL}/${encodeURIComponent(model)}:embedContent?key=${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: { parts: [{ text }] } }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) return null;
  const body = await response.json() as { embedding?: { values?: number[] } };
  const values = body.embedding?.values;
  return Array.isArray(values) && values.length > 8 ? values : null;
}

async function ollamaEmbed(text: string): Promise<number[] | null> {
  const response = await fetch(`${ollamaBase()}/api/embeddings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.OLLAMA_EMBED_MODEL, prompt: text }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) return null;
  const body = await response.json() as { embedding?: number[] };
  return Array.isArray(body.embedding) && body.embedding.length > 8 ? body.embedding : null;
}
