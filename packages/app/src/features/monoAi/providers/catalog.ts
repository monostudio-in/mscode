// Bundled model catalog + user override merge + model class routing.

import type { ModelClass, ModelSpec } from '../types';

export const BUNDLED_MODEL_CATALOG: ModelSpec[] = [
  // OpenAI
  {
    id: 'gpt-4.1',
    provider: 'openai',
    label: 'GPT-4.1',
    contextWindow: 1000000,
    maxOutput: 16384,
    tools: true,
    vision: true,
    reasoning: false,
    caching: true,
    priceInPerM: 2.0,
    priceOutPerM: 8.0,
    priceCachedPerM: 0.5,
    classHint: 'balanced',
  },
  {
    id: 'gpt-4o-mini',
    provider: 'openai',
    label: 'GPT-4o mini',
    contextWindow: 128000,
    maxOutput: 16384,
    tools: true,
    vision: true,
    reasoning: false,
    caching: true,
    priceInPerM: 0.15,
    priceOutPerM: 0.6,
    priceCachedPerM: 0.075,
    classHint: 'fast',
  },
  {
    id: 'o4-mini',
    provider: 'openai',
    label: 'o4-mini',
    contextWindow: 200000,
    maxOutput: 32768,
    tools: true,
    vision: true,
    reasoning: true,
    caching: true,
    priceInPerM: 1.1,
    priceOutPerM: 4.4,
    priceCachedPerM: 0.275,
    classHint: 'smart',
  },

  // Anthropic
  {
    id: 'claude-sonnet-4-20250514',
    provider: 'anthropic',
    label: 'Claude Sonnet 4',
    contextWindow: 200000,
    maxOutput: 16384,
    tools: true,
    vision: true,
    reasoning: true,
    caching: true,
    priceInPerM: 3.0,
    priceOutPerM: 15.0,
    priceCachedPerM: 0.3,
    classHint: 'balanced',
  },
  {
    id: 'claude-3-5-haiku-20241022',
    provider: 'anthropic',
    label: 'Claude 3.5 Haiku',
    contextWindow: 200000,
    maxOutput: 8192,
    tools: true,
    vision: true,
    reasoning: false,
    caching: true,
    priceInPerM: 0.8,
    priceOutPerM: 4.0,
    priceCachedPerM: 0.08,
    classHint: 'fast',
  },

  // Google Gemini
  {
    id: 'gemini-2.5-flash',
    provider: 'gemini',
    label: 'Gemini 2.5 Flash',
    contextWindow: 1000000,
    maxOutput: 16384,
    tools: true,
    vision: true,
    reasoning: true,
    caching: true,
    priceInPerM: 0.3,
    priceOutPerM: 2.5,
    priceCachedPerM: 0.075,
    classHint: 'fast',
  },
  {
    id: 'gemini-2.5-pro',
    provider: 'gemini',
    label: 'Gemini 2.5 Pro',
    contextWindow: 1000000,
    maxOutput: 32768,
    tools: true,
    vision: true,
    reasoning: true,
    caching: true,
    priceInPerM: 1.25,
    priceOutPerM: 10.0,
    priceCachedPerM: 0.31,
    classHint: 'smart',
  },

  // OpenAI-compatible presets (OpenRouter / Groq / DeepSeek / Ollama / LM Studio)
  {
    id: 'deepseek/deepseek-chat',
    provider: 'openai-compat',
    label: 'DeepSeek Chat (Compat)',
    contextWindow: 128000,
    maxOutput: 8192,
    tools: true,
    vision: false,
    reasoning: false,
    caching: false,
    priceInPerM: 0.27,
    priceOutPerM: 1.1,
    classHint: 'balanced',
  },
  {
    id: 'llama-3.3-70b-versatile',
    provider: 'openai-compat',
    label: 'Llama 3.3 70B (Compat)',
    contextWindow: 128000,
    maxOutput: 8192,
    tools: true,
    vision: false,
    reasoning: false,
    caching: false,
    priceInPerM: 0.59,
    priceOutPerM: 0.79,
    classHint: 'fast',
  },
];

export function mergeModelCatalog(customModels?: Partial<ModelSpec>[]): ModelSpec[] {
  const byKey = new Map<string, ModelSpec>();
  for (const m of BUNDLED_MODEL_CATALOG) {
    byKey.set(`${m.provider}:${m.id}`, m);
  }
  if (Array.isArray(customModels)) {
    for (const raw of customModels) {
      if (!raw || typeof raw.id !== 'string' || !raw.id.trim()) continue;
      const provider = (raw.provider || 'openai-compat') as ModelSpec['provider'];
      const key = `${provider}:${raw.id}`;
      const existing = byKey.get(key);
      byKey.set(key, {
        id: raw.id.trim(),
        provider,
        label: raw.label || existing?.label || raw.id.trim(),
        contextWindow: raw.contextWindow ?? existing?.contextWindow ?? 128000,
        maxOutput: raw.maxOutput ?? existing?.maxOutput ?? 8192,
        tools: raw.tools ?? existing?.tools ?? true,
        vision: raw.vision ?? existing?.vision ?? false,
        reasoning: raw.reasoning ?? existing?.reasoning ?? false,
        caching: raw.caching ?? existing?.caching ?? false,
        priceInPerM: raw.priceInPerM ?? existing?.priceInPerM ?? 0,
        priceOutPerM: raw.priceOutPerM ?? existing?.priceOutPerM ?? 0,
        priceCachedPerM: raw.priceCachedPerM ?? existing?.priceCachedPerM,
        classHint: raw.classHint ?? existing?.classHint,
        baseUrl: raw.baseUrl ?? existing?.baseUrl,
      });
    }
  }
  return Array.from(byKey.values());
}

export function resolveModelByClass(
  modelOrClass: string | ModelClass,
  settings: Record<string, any>,
  catalog?: ModelSpec[],
): ModelSpec {
  const list = catalog ?? mergeModelCatalog(settings['mono-ai.customModels']);
  const defaultProvider = (settings['mono-ai.provider.default'] || 'openai') as string;
  let targetId = modelOrClass;
  if (modelOrClass === 'fast' || modelOrClass === 'balanced' || modelOrClass === 'smart') {
    targetId = settings[`mono-ai.model.${modelOrClass}`] || '';
  }

  const exact = list.find((m) => m.id === targetId);
  if (exact) return exact;

  const byHint =
    (modelOrClass === 'fast' || modelOrClass === 'balanced' || modelOrClass === 'smart')
      ? list.find((m) => m.provider === defaultProvider && m.classHint === modelOrClass)
      : undefined;
  if (byHint) return byHint;

  const fallbackByProvider = list.find((m) => m.provider === defaultProvider);
  if (targetId) {
    return {
      id: targetId,
      provider: defaultProvider,
      label: targetId,
      contextWindow: 128000,
      maxOutput: 8192,
      tools: true,
      vision: false,
      reasoning: false,
      caching: false,
      priceInPerM: 0,
      priceOutPerM: 0,
    };
  }
  return fallbackByProvider ?? list[0]!;
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

export function estimateCostUsd(
  model: ModelSpec,
  inputTokens: number,
  outputTokens: number,
  cachedTokens = 0,
): number {
  const uncachedIn = Math.max(0, inputTokens - cachedTokens);
  const cachedRate = model.priceCachedPerM ?? model.priceInPerM * 0.25;
  const cost =
    (uncachedIn / 1_000_000) * model.priceInPerM +
    (cachedTokens / 1_000_000) * cachedRate +
    (outputTokens / 1_000_000) * model.priceOutPerM;
  return Math.max(0, Number(cost.toFixed(6)));
}
