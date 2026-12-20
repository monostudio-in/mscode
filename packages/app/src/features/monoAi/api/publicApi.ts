// Public Mono AI API for other extensions (v0 commands + v1 typed extension exports).
// Enforces per-extension permission, daily quotas, priority concurrency queue, and usage ledger.

import type { ModelClass, ModelSpec, TokenUsage } from '../types';
import { estimateTokens, mergeModelCatalog, resolveModelByClass } from '../providers/catalog';
import { streamWithProvider, type FetchLike } from '../providers/adapters';
import { safeJsonParse } from '../providers/sse';

export interface PublicApiCompleteRequest {
  callerId?: string;
  purpose: string;
  model?: ModelClass | string;
  system?: string;
  input: string;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  background?: boolean;
  signal?: AbortSignal;
}

export interface PublicApiStructuredRequest extends PublicApiCompleteRequest {
  schema: Record<string, any>;
}

export interface UsageLedgerEntry {
  purpose: string;
  callerId: string;
  day: string;
  calls: number;
  tokens: number;
  costUsd: number;
}

export interface PublicApiDeps {
  getSettings: () => Record<string, any>;
  getApiKey: (provider: string) => Promise<string | undefined>;
  requestPermission?: (callerId: string, purpose: string) => Promise<'allow' | 'deny'>;
  fetchImpl?: FetchLike;
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export class MonoAiPublicApiService {
  private deps: PublicApiDeps;
  private ledger: UsageLedgerEntry[] = [];
  private activeCount = 0;
  private waitQueue: Array<{ priority: number; run: () => void }> = [];
  private sessionPermissions = new Map<string, 'allow' | 'deny'>();
  private availabilityListeners = new Set<(available: boolean) => void>();

  constructor(deps: PublicApiDeps) {
    this.deps = deps;
  }

  private getConcurrencyLimit(): number {
    return Math.max(1, Number(this.deps.getSettings()['mono-ai.api.concurrency'] || 2));
  }

  private acquireSlot(background: boolean): Promise<void> {
    if (this.activeCount < this.getConcurrencyLimit()) {
      this.activeCount++;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const entry = {
        priority: background ? 1 : 0,
        run: () => {
          this.activeCount++;
          resolve();
        },
      };
      this.waitQueue.push(entry);
      this.waitQueue.sort((a, b) => a.priority - b.priority);
    });
  }

  private releaseSlot(): void {
    this.activeCount = Math.max(0, this.activeCount - 1);
    const next = this.waitQueue.shift();
    if (next && this.activeCount < this.getConcurrencyLimit()) {
      next.run();
    }
  }

  private async checkPermissionAndQuota(callerId: string, purpose: string): Promise<void> {
    const settings = this.deps.getSettings();
    if (settings['mono-ai.api.enabled'] === false) {
      throw new Error('Mono AI public API is disabled in settings.');
    }

    const perExt = (settings['mono-ai.api.perExtension'] || {}) as Record<string, string>;
    const policy = perExt[callerId] || this.sessionPermissions.get(callerId) || settings['mono-ai.api.defaultPermission'] || 'ask';
    if (policy === 'deny') {
      throw new Error(`Extension '${callerId}' is denied access to Mono AI API.`);
    }
    if (policy === 'ask') {
      if (!this.deps.requestPermission) {
        throw new Error(`Permission required for extension '${callerId}' to use Mono AI API.`);
      }
      const decision = await this.deps.requestPermission(callerId, purpose);
      this.sessionPermissions.set(callerId, decision);
      if (decision !== 'allow') {
        throw new Error(`User denied Mono AI API access to '${callerId}'.`);
      }
    }

    const day = todayKey();
    const todayEntries = this.ledger.filter((e) => e.callerId === callerId && e.day === day);
    const calls = todayEntries.reduce((s, e) => s + e.calls, 0);
    const tokens = todayEntries.reduce((s, e) => s + e.tokens, 0);
    const cost = todayEntries.reduce((s, e) => s + e.costUsd, 0);

    const maxCalls = Number(settings['mono-ai.api.quota.callsPerDay'] ?? 120);
    const maxTokens = Number(settings['mono-ai.api.quota.tokensPerDay'] ?? 80000);
    const maxCost = Number(settings['mono-ai.api.quota.costPerDay'] ?? 0.5);

    if (maxCalls > 0 && calls >= maxCalls) {
      throw new Error(`Daily Mono AI API call quota exceeded for '${callerId}' (${calls}/${maxCalls}).`);
    }
    if (maxTokens > 0 && tokens >= maxTokens) {
      throw new Error(`Daily Mono AI API token quota exceeded for '${callerId}' (${tokens}/${maxTokens}).`);
    }
    if (maxCost > 0 && cost >= maxCost) {
      throw new Error(`Daily Mono AI API cost quota exceeded for '${callerId}'.`);
    }
  }

  private recordUsage(callerId: string, purpose: string, usage: TokenUsage): void {
    const day = todayKey();
    const existing = this.ledger.find(
      (e) => e.callerId === callerId && e.purpose === purpose && e.day === day,
    );
    const totalTokens = (usage.inputTokens || 0) + (usage.outputTokens || 0);
    const cost = usage.estimatedCostUsd ?? 0;
    if (existing) {
      existing.calls += 1;
      existing.tokens += totalTokens;
      existing.costUsd = Number((existing.costUsd + cost).toFixed(6));
    } else {
      this.ledger.push({ callerId, purpose, day, calls: 1, tokens: totalTokens, costUsd: cost });
    }
  }

  setPermission(callerId: string, permission: 'allow' | 'deny'): void {
    this.sessionPermissions.set(callerId, permission);
  }

  notifyAvailability(available: boolean): void {
    for (const cb of this.availabilityListeners) cb(available);
  }

  async isAvailable(): Promise<boolean> {
    const settings = this.deps.getSettings();
    if (settings['mono-ai.api.enabled'] === false) return false;
    const provider = settings['mono-ai.provider.default'] || 'openai';
    const key = await this.deps.getApiKey(provider);
    if (provider === 'openai-compat') {
      const baseUrl = String(settings['mono-ai.provider.openai-compat.baseUrl'] || '');
      if (/localhost|127\.0\.0\.1/.test(baseUrl)) return true;
    }
    return Boolean(key);
  }

  onDidChangeAvailability(handler: (available: boolean) => void): { dispose: () => void } {
    this.availabilityListeners.add(handler);
    return { dispose: () => this.availabilityListeners.delete(handler) };
  }

  models = {
    list: (): ModelSpec[] => mergeModelCatalog(this.deps.getSettings()['mono-ai.customModels']),
    resolve: (modelOrClass: ModelClass | string): ModelSpec =>
      resolveModelByClass(modelOrClass, this.deps.getSettings()),
  };

  usage = {
    get: (purpose?: string): UsageLedgerEntry[] =>
      purpose ? this.ledger.filter((e) => e.purpose === purpose) : [...this.ledger],
  };

  async complete(req: PublicApiCompleteRequest): Promise<{ text: string; model: string; usage: TokenUsage }> {
    const callerId = req.callerId || 'external';
    await this.checkPermissionAndQuota(callerId, req.purpose);
    await this.acquireSlot(Boolean(req.background));

    const ctrl = new AbortController();
    const timer = req.timeoutMs ? setTimeout(() => ctrl.abort(), req.timeoutMs) : undefined;
    if (req.signal) {
      req.signal.addEventListener('abort', () => ctrl.abort(), { once: true });
    }

    try {
      const settings = this.deps.getSettings();
      const model = resolveModelByClass(req.model || 'fast', settings);
      const apiKey = await this.deps.getApiKey(String(model.provider));
      const baseUrl = settings[`mono-ai.provider.${model.provider}.baseUrl`];
      let text = '';
      let usage: TokenUsage = { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 };

      for await (const chunk of streamWithProvider(
        {
          model,
          apiKey,
          baseUrl,
          systemPrompt: req.system || '',
          messages: [
            {
              id: `api_${Date.now().toString(36)}`,
              role: 'user',
              parts: [{ type: 'text', text: req.input }],
              meta: { ts: Date.now() },
            },
          ],
          maxOutputTokens: req.maxTokens ?? 512,
          temperature: req.temperature ?? 0.2,
          signal: ctrl.signal,
        },
        { fetchImpl: this.deps.fetchImpl, maxRetries: 1 },
      )) {
        if (chunk.type === 'text' && chunk.text) text += chunk.text;
        if (chunk.type === 'usage' && chunk.usage) usage = chunk.usage;
      }

      if (usage.inputTokens === 0 && usage.outputTokens === 0) {
        usage = {
          inputTokens: estimateTokens((req.system || '') + req.input),
          outputTokens: estimateTokens(text),
          estimatedCostUsd: 0,
        };
      }
      this.recordUsage(callerId, req.purpose, usage);
      return { text, model: model.id, usage };
    } finally {
      if (timer) clearTimeout(timer);
      this.releaseSlot();
    }
  }

  async structured<T = Record<string, any>>(req: PublicApiStructuredRequest): Promise<{ data: T; model: string; usage: TokenUsage }> {
    const schemaInstruction = `${req.system || ''}\nReturn ONLY valid JSON matching this schema:\n${JSON.stringify(req.schema)}`.trim();
    const first = await this.complete({ ...req, system: schemaInstruction });
    const extractJson = (raw: string) => raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
    const parsed1 = safeJsonParse<T | null>(extractJson(first.text), null);
    if (parsed1 && typeof parsed1 === 'object') {
      return { data: parsed1, model: first.model, usage: first.usage };
    }
    // Auto-repair retry once
    const retry = await this.complete({
      ...req,
      system: 'Repair the following output into valid JSON ONLY matching the schema. Do not include markdown fences.',
      input: `Schema: ${JSON.stringify(req.schema)}\nInvalid output:\n${first.text}`,
    });
    const parsed2 = safeJsonParse<T | null>(extractJson(retry.text), null);
    if (!parsed2 || typeof parsed2 !== 'object') {
      throw new Error('Failed to produce valid structured JSON after repair retry.');
    }
    return {
      data: parsed2,
      model: retry.model,
      usage: {
        inputTokens: first.usage.inputTokens + retry.usage.inputTokens,
        outputTokens: first.usage.outputTokens + retry.usage.outputTokens,
        estimatedCostUsd: (first.usage.estimatedCostUsd ?? 0) + (retry.usage.estimatedCostUsd ?? 0),
      },
    };
  }
}
