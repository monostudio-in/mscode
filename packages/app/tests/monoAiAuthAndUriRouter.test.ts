import { describe, expect, test, beforeEach } from 'bun:test';
import {
  parseExtensionDeepLink,
  uriHandlerRegistry,
} from '../src/core/extensionAPI/registry/uriHandlerRegistry';
import {
  buildOpenRouterAuthUrl,
  computeCodeChallengeS256,
  consumePendingOAuthRecord,
  exchangeOpenRouterCode,
  loadPendingOAuthRecord,
  parseOpenRouterCallbackQuery,
  PENDING_OAUTH_STORAGE_KEY,
  PENDING_OAUTH_TTL_MS,
  savePendingOAuthRecord,
} from '../../external/monoai/providers/openrouterAuth';
import {
  PROVIDER_REGISTRY,
  getProviderDef,
  isProviderLocal,
} from '../../external/monoai/providers/registry';
import {
  fetchOpenRouterCatalog,
  isFreeModel,
  OPENROUTER_CATALOG_CACHE_KEY,
  parseOpenRouterModelsPayload,
} from '../../external/monoai/providers/catalog';
import {
  LEGACY_SECRETS_KEY,
  MIGRATION_DONE_KEY,
  migrateLegacyKeysToSecrets,
  writeLegacyLocalKeys,
  type SecretsLike,
} from '../../external/monoai/providers/secretsBridge';
import { redactSecrets } from '../../external/monoai/providers/redact';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

function createMemorySecrets(): SecretsLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    async get(key) {
      return data.get(key);
    },
    async store(key, value) {
      data.set(key, value);
    },
    async delete(key) {
      data.delete(key);
    },
  };
}

describe('Mono AI OpenRouter PKCE & Auth helpers', () => {
  test('computeCodeChallengeS256 matches RFC 7636 Appendix B test vector', async () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const expected = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
    expect(await computeCodeChallengeS256(verifier)).toBe(expected);
  });

  test('buildOpenRouterAuthUrl handles scheme and paste modes', () => {
    const schemeUrl = new URL(
      buildOpenRouterAuthUrl({
        codeChallenge: 'abc123',
        state: 'st1',
        mode: 'scheme',
      }),
    );
    expect(schemeUrl.origin + schemeUrl.pathname).toBe('https://openrouter.ai/auth');
    expect(schemeUrl.searchParams.get('callback_url')).toBe('mscode://auth/ext/mono.ai/openrouter');
    expect(schemeUrl.searchParams.get('code_challenge')).toBe('abc123');
    expect(schemeUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(schemeUrl.searchParams.get('state')).toBe('st1');

    const pasteUrl = new URL(
      buildOpenRouterAuthUrl({
        codeChallenge: 'abc123',
        state: 'st2',
        mode: 'paste',
      }),
    );
    expect(pasteUrl.searchParams.get('callback_url')).toBeNull();
    expect(pasteUrl.searchParams.get('code_challenge_method')).toBe('S256');
  });

  test('parseOpenRouterCallbackQuery parses code, state, and errors', () => {
    const ok = parseOpenRouterCallbackQuery('?code=temp_code_1&state=nonce_1');
    expect(ok.code).toBe('temp_code_1');
    expect(ok.state).toBe('nonce_1');
    expect(ok.error).toBeUndefined();

    const err = parseOpenRouterCallbackQuery('error=access_denied&error_description=User+canceled');
    expect(err.error).toBe('access_denied');
    expect(err.errorDescription).toBe('User canceled');
  });

  test('pending OAuth record enforces TTL, single-use, and state mismatch check', () => {
    const storage = createMemoryStorage();
    const now = 1_700_000_000_000;

    savePendingOAuthRecord(
      {
        provider: 'openrouter',
        verifier: 'verifier-1',
        state: 'state-1',
        mode: 'scheme',
        createdAt: now,
      },
      storage,
    );

    // State mismatch keeps record intact and rejects
    const mismatch = consumePendingOAuthRecord('wrong-state', now + 1000, storage);
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.reason).toBe('state_mismatch');
    expect(storage.getItem(PENDING_OAUTH_STORAGE_KEY)).not.toBeNull();

    // Matching state consumes record once
    const first = consumePendingOAuthRecord('state-1', now + 2000, storage);
    expect(first.ok).toBe(true);
    if (first.ok) expect(first.record.verifier).toBe('verifier-1');
    expect(storage.getItem(PENDING_OAUTH_STORAGE_KEY)).toBeNull();

    // Second consume fails (single-use)
    const second = consumePendingOAuthRecord('state-1', now + 3000, storage);
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.reason).toBe('missing_or_expired');

    // Expired record is cleared and rejected
    savePendingOAuthRecord(
      {
        provider: 'openrouter',
        verifier: 'verifier-old',
        state: 'state-old',
        mode: 'scheme',
        createdAt: now,
      },
      storage,
    );
    expect(loadPendingOAuthRecord(now + PENDING_OAUTH_TTL_MS + 1, storage)).toBeNull();
    expect(storage.getItem(PENDING_OAUTH_STORAGE_KEY)).toBeNull();
  });

  test('exchangeOpenRouterCode handles success, invalid code, and CORS error', async () => {
    const okRes = await exchangeOpenRouterCode({
      code: 'c_1',
      verifier: 'v_1',
      fetchImpl: async (url, init) => {
        expect(url).toBe('https://openrouter.ai/api/v1/auth/keys');
        const body = JSON.parse(String(init?.body));
        expect(body).toEqual({
          code: 'c_1',
          code_verifier: 'v_1',
          code_challenge_method: 'S256',
        });
        return new Response(JSON.stringify({ key: 'sk-or-v1-test-key-000000000000', user_id: 'u_1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.key).toBe('sk-or-v1-test-key-000000000000');
      expect(okRes.userId).toBe('u_1');
    }

    const badRes = await exchangeOpenRouterCode({
      code: 'bad',
      verifier: 'v_1',
      fetchImpl: async () => new Response('invalid code', { status: 401 }),
    });
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) expect(badRes.kind).toBe('invalid_code');

    const corsRes = await exchangeOpenRouterCode({
      code: 'c_2',
      verifier: 'v_2',
      fetchImpl: async () => {
        throw new Error('Blocked by CORS policy');
      },
    });
    expect(corsRes.ok).toBe(false);
    if (!corsRes.ok) expect(corsRes.kind).toBe('cors');
  });
});

describe('URI Handler Registry & Deep-link Router', () => {
  beforeEach(() => {
    uriHandlerRegistry._resetForTests();
  });

  test('parseExtensionDeepLink parses auth/ext and ext formats and rejects auth/callback', () => {
    const authExt = parseExtensionDeepLink('mscode://auth/ext/mono.ai/openrouter?code=abc&state=xyz');
    expect(authExt?.extensionId).toBe('mono.ai');
    expect(authExt?.uri.path).toBe('/openrouter');
    expect(authExt?.uri.query).toBe('code=abc&state=xyz');

    const directExt = parseExtensionDeepLink('mscode://ext/mono.ai/openrouter?code=123');
    expect(directExt?.extensionId).toBe('mono.ai');
    expect(directExt?.uri.path).toBe('/openrouter');
    expect(directExt?.uri.query).toBe('code=123');

    // Existing Supabase auth callback MUST NOT be intercepted as an extension deep link
    expect(parseExtensionDeepLink('mscode://auth/callback?code=supabase_code')).toBeNull();
    expect(parseExtensionDeepLink('https://example.com/auth/ext/mono.ai/openrouter')).toBeNull();
  });

  test('queues cold-start URIs, wakes extension, flushes on register, and dedupes duplicates', async () => {
    const woken: string[] = [];
    const received: string[] = [];
    const url = 'mscode://auth/ext/mono.ai/openrouter?code=cold_1&state=s1';

    const first = uriHandlerRegistry.dispatch(url, (evt) => {
      woken.push(evt);
    });
    expect(first).toEqual({ handled: true, extensionId: 'mono.ai', queued: true });
    expect(woken).toContain('onUri:mono.ai');
    expect(woken).toContain('onUri');

    // Duplicate delivery is ignored
    const dup = uriHandlerRegistry.dispatch(url);
    expect(dup).toEqual({ handled: true, extensionId: 'mono.ai', duplicate: true });

    // Registering flushes queued URI once
    const disp = uriHandlerRegistry.register('mono.ai', {
      handleUri(uri) {
        received.push(uri.raw);
      },
    });
    expect(received).toEqual([url]);
    disp.dispose();
  });
});

describe('Provider Registry completeness', () => {
  test('includes all major requested AI providers and local runtimes', () => {
    const required = [
      'openrouter',
      'openai',
      'anthropic',
      'gemini',
      'xai',
      'deepseek',
      'mistral',
      'meta-llama',
      'huggingface',
      'github-models',
      'groq',
      'together',
      'fireworks',
      'cerebras',
      'perplexity',
      'cohere',
      'qwen',
      'moonshot',
      'zhipu',
      'nvidia',
      'siliconflow',
      'sambanova',
      'nebius',
      'ollama',
      'lmstudio',
      'vllm',
      'llamacpp',
      'custom',
    ];
    for (const id of required) {
      expect(getProviderDef(id), `Missing provider: ${id}`).toBeDefined();
    }
    expect(PROVIDER_REGISTRY.length).toBeGreaterThanOrEqual(required.length);
    expect(isProviderLocal('ollama')).toBe(true);
    expect(isProviderLocal('lmstudio')).toBe(true);
    expect(isProviderLocal('vllm')).toBe(true);
    expect(isProviderLocal('llamacpp')).toBe(true);
    expect(isProviderLocal('openrouter')).toBe(false);
  });
});

describe('Secrets bridge one-time migration', () => {
  test('migrates legacy localStorage keys into mscode.secrets and removes legacy entry', async () => {
    const storage = createMemoryStorage();
    const secrets = createMemorySecrets();

    writeLegacyLocalKeys(
      {
        openai: 'sk-test-openai-0000000000000000',
        anthropic: 'sk-ant-test-0000000000000000',
      },
      storage,
    );
    expect(storage.getItem(LEGACY_SECRETS_KEY)).not.toBeNull();

    const first = await migrateLegacyKeysToSecrets(secrets, ['openai', 'anthropic', 'openrouter'], storage);
    expect(first.migratedCount).toBe(2);
    expect(first.keys.openai).toBe('sk-test-openai-0000000000000000');
    expect(first.keys.anthropic).toBe('sk-ant-test-0000000000000000');
    expect(secrets.data.get('key:openai')).toBe('sk-test-openai-0000000000000000');
    expect(storage.getItem(LEGACY_SECRETS_KEY)).toBeNull();
    expect(storage.getItem(MIGRATION_DONE_KEY)).toBe('1');

    // Second run is idempotent and reads from mscode.secrets
    const second = await migrateLegacyKeysToSecrets(secrets, ['openai', 'anthropic', 'openrouter'], storage);
    expect(second.migratedCount).toBe(0);
    expect(second.keys.openai).toBe('sk-test-openai-0000000000000000');
  });
});

describe('OpenRouter live model catalog & free filter', () => {
  test('parses OpenRouter models payload and identifies free models', () => {
    const parsed = parseOpenRouterModelsPayload({
      data: [
        {
          id: 'google/gemini-2.5-flash',
          name: 'Gemini 2.5 Flash',
          context_length: 1000000,
          pricing: { prompt: '0.0000003', completion: '0.0000025' },
          supported_parameters: ['tools'],
          architecture: { input_modalities: ['text', 'image'] },
        },
        {
          id: 'meta-llama/llama-3.3-70b-instruct:free',
          name: 'Llama 3.3 70B (Free)',
          context_length: 131072,
          pricing: { prompt: '0', completion: '0' },
          supported_parameters: ['tools'],
        },
      ],
    });
    expect(parsed.length).toBe(2);
    const paid = parsed.find((m) => m.id === 'google/gemini-2.5-flash')!;
    const free = parsed.find((m) => m.id === 'meta-llama/llama-3.3-70b-instruct:free')!;
    expect(paid.vision).toBe(true);
    expect(paid.tools).toBe(true);
    expect(isFreeModel(paid)).toBe(false);
    expect(isFreeModel(free)).toBe(true);
  });

  test('fetchOpenRouterCatalog uses TTL cache and falls back offline', async () => {
    const storage = createMemoryStorage();
    const t0 = 1_700_000_000_000;
    let calls = 0;

    const fetchMock = async () => {
      calls++;
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 'openrouter/free',
              name: 'Free Router',
              context_length: 128000,
              pricing: { prompt: '0', completion: '0' },
            },
          ],
        }),
        { status: 200, headers: { ETag: '"v1"' } },
      );
    };

    const first = await fetchOpenRouterCatalog({ fetchImpl: fetchMock, storage, now: t0, ttlHours: 12 });
    expect(first.fromCache).toBe(false);
    expect(first.models.length).toBe(1);
    expect(calls).toBe(1);
    expect(storage.getItem(OPENROUTER_CATALOG_CACHE_KEY)).not.toBeNull();

    // Within TTL uses cache without hitting network
    const second = await fetchOpenRouterCatalog({ fetchImpl: fetchMock, storage, now: t0 + 1000, ttlHours: 12 });
    expect(second.fromCache).toBe(true);
    expect(calls).toBe(1);

    // Offline after TTL falls back to stale cache
    const offline = await fetchOpenRouterCatalog({
      fetchImpl: async () => {
        throw new Error('Network offline');
      },
      storage,
      now: t0 + 13 * 60 * 60 * 1000,
      ttlHours: 12,
    });
    expect(offline.fromCache).toBe(true);
    expect(offline.models.length).toBe(1);
  });
});

describe('Secret & OAuth parameter redaction', () => {
  test('redacts provider keys and OAuth query parameters', () => {
    const sample = [
      'key1=sk-or-v1-1234567890abcdef1234567890',
      'key2=hf_abcdefghijklmnopqrstuvwxyz123456',
      'key3=github_pat_1234567890abcdefghijklmno',
      'key4=xai-1234567890abcdef1234567890',
      'url=mscode://auth/ext/mono.ai/openrouter?code=my_secret_code&code_verifier=my_verifier_val',
    ].join(' ');
    const out = redactSecrets(sample);
    expect(out).not.toContain('sk-or-v1-1234567890abcdef1234567890');
    expect(out).not.toContain('hf_abcdefghijklmnopqrstuvwxyz123456');
    expect(out).not.toContain('github_pat_1234567890abcdefghijklmno');
    expect(out).not.toContain('xai-1234567890abcdef1234567890');
    expect(out).not.toContain('my_secret_code');
    expect(out).not.toContain('my_verifier_val');
    expect(out).toContain('[REDACTED]');
  });
});
