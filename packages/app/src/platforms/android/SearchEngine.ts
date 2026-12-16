// src/platforms/android/SearchEngine.ts

import { registerPlugin } from '@capacitor/core';
import type { ISearchEngine, SearchOptions, SearchResponse } from '@/core/services/searchService';

interface NativeSearchPlugin {
  search(options: Omit<SearchOptions, 'signal'>): Promise<SearchResponse & { cancelled?: boolean }>;
  cancelSearch(): Promise<void>;
}

const CapacitorNativeSearch = registerPlugin<NativeSearchPlugin>('NativeSearch');

export class AndroidSearchEngine implements ISearchEngine {
  private latestRequestId = 0;

  async search(options: SearchOptions): Promise<SearchResponse> {
    const { signal, ...nativeOptions } = options;
    const requestId = ++this.latestRequestId;

    if (signal?.aborted) {
      void CapacitorNativeSearch.cancelSearch().catch(() => {});
      return { results: [], truncated: false, totalMatches: 0 };
    }

    const onAbort = () => {
      void CapacitorNativeSearch.cancelSearch().catch(() => {});
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const response = await CapacitorNativeSearch.search(nativeOptions);
      if (signal?.aborted || requestId !== this.latestRequestId || response?.cancelled) {
        return { results: [], truncated: false, totalMatches: 0 };
      }
      return {
        results: response?.results ?? [],
        truncated: Boolean(response?.truncated),
        totalMatches: typeof response?.totalMatches === 'number' ? response.totalMatches : undefined,
      };
    } catch (error) {
      if (!signal?.aborted) {
        console.error('[AndroidSearchEngine] Search execution failed:', error);
      }
      return { results: [], truncated: false, totalMatches: 0 };
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }
}
