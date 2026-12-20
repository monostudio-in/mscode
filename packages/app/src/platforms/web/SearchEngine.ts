// src/platforms/web/SearchEngine.ts
import {
  DEFAULT_BINARY_EXTENSIONS,
  DEFAULT_SEARCH_IGNORE_DIRS,
  DEFAULT_SEARCH_MAX_FILE_BYTES,
  DEFAULT_SEARCH_MAX_RESULTS,
  matchesSearchGlob,
  type ISearchEngine,
  type SearchOptions,
  type SearchResponse,
} from '@/core/services/searchService';
import type { SearchFileResult, SearchMatch } from '@/features/search/store/searchStore';
import { fs } from '@/core/fileSystem';
import { decodeSafDocumentPath, isSafUri } from '@/features/workspace/workspacePathResolver';

function looksBinaryContent(content: string): boolean {
  const sampleLen = Math.min(content.length, 512);
  for (let i = 0; i < sampleLen; i++) {
    if (content.charCodeAt(i) === 0) return true;
  }
  return false;
}

export class WebSearchEngine implements ISearchEngine {
  async search(options: SearchOptions): Promise<SearchResponse> {
    const results: SearchFileResult[] = [];
    const {
      basePath,
      query,
      isRegex,
      matchCase,
      wholeWord,
      ignoreDirs = [...DEFAULT_SEARCH_IGNORE_DIRS],
      ignoreExtensions = [...DEFAULT_BINARY_EXTENSIONS],
      includes = [],
      excludes = [],
      maxResults = DEFAULT_SEARCH_MAX_RESULTS,
      signal,
    } = options;

    if (!query || !query.trim() || signal?.aborted) {
      return { results: [], truncated: false, totalMatches: 0 };
    }

    let regexStr = isRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (wholeWord) regexStr = `\\b${regexStr}\\b`;
    const flags = matchCase ? 'g' : 'gi';
    let regex: RegExp;
    try {
      regex = new RegExp(regexStr, flags);
    } catch {
      return { results: [], truncated: false, totalMatches: 0 };
    }

    const matchLimit = Math.max(50, Math.min(2000, maxResults));
    const ignoreDotNames = ignoreDirs.includes('.*');
    const ignoreDirSet = new Set(ignoreDirs.filter((d) => d !== '.*'));
    const ignoreExtList = ignoreExtensions.map((ext) => ext.toLowerCase());
    let totalMatches = 0;
    let truncated = false;

    const normalizedBase = (isSafUri(basePath) ? decodeSafDocumentPath(basePath) : basePath)
      .replace(/\\/g, '/')
      .replace(/\/+$/, '');

    const toRelativePath = (fullPath: string): string => {
      const normalizedFull = (isSafUri(fullPath) ? decodeSafDocumentPath(fullPath) : fullPath)
        .replace(/\\/g, '/');
      if (normalizedBase && normalizedFull.startsWith(`${normalizedBase}/`)) {
        return normalizedFull.slice(normalizedBase.length + 1);
      }
      return normalizedFull;
    };

    const searchRecursive = async (currentPath: string) => {
      if (signal?.aborted) return;
      if (totalMatches >= matchLimit) {
        truncated = true;
        return;
      }

      try {
        const items = await fs.readDir(currentPath);

        for (const item of items) {
          if (signal?.aborted) return;
          if (totalMatches >= matchLimit) {
            truncated = true;
            return;
          }

          if (item.isDirectory) {
            if (ignoreDotNames && item.name.startsWith('.')) continue;
            if (ignoreDirSet.has(item.name)) continue;
            const relDir = toRelativePath(item.path);
            if (excludes.some((pat) => matchesSearchGlob(relDir, item.name, pat))) continue;
            await searchRecursive(item.path);
            continue;
          }

          if (ignoreDotNames && item.name.startsWith('.')) continue;

          const lowerName = item.name.toLowerCase();
          if (ignoreExtList.some((ext) => lowerName.endsWith(ext))) continue;

          const relPath = toRelativePath(item.path);
          if (excludes.some((pat) => matchesSearchGlob(relPath, item.name, pat))) continue;
          if (includes.length > 0 && !includes.some((pat) => matchesSearchGlob(relPath, item.name, pat))) {
            continue;
          }

          const content = await fs.readFile(item.path);
          if (signal?.aborted) return;
          if (content.length > DEFAULT_SEARCH_MAX_FILE_BYTES || looksBinaryContent(content)) continue;

          const lines = content.split('\n');
          const fileMatches: SearchMatch[] = [];

          for (let i = 0; i < lines.length; i++) {
            if (signal?.aborted) return;
            const line = lines[i] ?? '';
            let match: RegExpExecArray | null;
            regex.lastIndex = 0;

            while ((match = regex.exec(line)) !== null) {
              if (match.index === regex.lastIndex) regex.lastIndex++;

              fileMatches.push({
                id:
                  typeof crypto !== 'undefined' && crypto.randomUUID
                    ? crypto.randomUUID()
                    : Math.random().toString(36).substring(2),
                line: i + 1,
                column: match.index + 1,
                matchStart: match.index,
                matchLength: match[0].length,
                preview: line.length > 150 ? `${line.substring(0, 150)}...` : line,
              });

              totalMatches++;
              if (totalMatches >= matchLimit) {
                truncated = true;
                break;
              }
            }
            if (totalMatches >= matchLimit) break;
          }

          if (fileMatches.length > 0) {
            const decodedItem = isSafUri(item.path) ? decodeSafDocumentPath(item.path) : item.path;
            const slashIdx = decodedItem.lastIndexOf('/');
            let dirPath = slashIdx >= 0 ? decodedItem.substring(0, slashIdx) : '~';
            if (normalizedBase && dirPath.startsWith(normalizedBase)) {
              dirPath = `~${dirPath.slice(normalizedBase.length)}`;
            }
            if (!dirPath || dirPath === normalizedBase) dirPath = '~';

            results.push({
              filePath: item.path,
              fileName: item.name,
              dirPath,
              expanded: true,
              matches: fileMatches,
            });
          }
        }
      } catch (e) {
        if (!signal?.aborted) {
          console.error('Web Search Error reading:', currentPath, e);
        }
      }
    };

    await searchRecursive(basePath);
    if (signal?.aborted) {
      return { results: [], truncated: false, totalMatches: 0 };
    }
    return { results, truncated, totalMatches };
  }
}