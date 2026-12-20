// Built-in lazy extension entry for Mono AI (`mono.ai`).
// Registers sidebar panel, commands, public AI API v0 (commands), and v1 typed exports.

import React from 'react';
import type { BuiltinExtensionEntry } from '../extensions/builtin/types';
import { MONO_AI_EXT_ID, MONO_AI_MANIFEST, MONO_AI_SETTINGS_PROPERTIES } from './manifest';
import { useMonoAiStore } from './store';
import { MonoAiPublicApiService } from './api/publicApi';
import { MonoAiChatView } from './ui/ChatView';

const SPARKLE_ICON_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#8b949e" stroke-width="1.6"><path d="M12 3l2.2 6.2L20 11.5l-5.8 2.3L12 20l-2.2-6.2L4 11.5l5.8-2.3L12 3z"/></svg>',
  );

export function createMonoAiBuiltinEntry(): BuiltinExtensionEntry {
  let publicApi: MonoAiPublicApiService | null = null;

  return {
    id: MONO_AI_EXT_ID,
    storeDir: `builtin://${MONO_AI_EXT_ID}`,
    manifest: MONO_AI_MANIFEST,
    iconUrl: SPARKLE_ICON_SVG,
    jsonFiles: {
      'manifest.json': MONO_AI_MANIFEST,
      'settings.json': { properties: MONO_AI_SETTINGS_PROPERTIES },
    },
    textFiles: {
      'README.md':
        '# Mono AI\n\nLazy-activated multi-provider coding agent with rail timeline UI, Tavily web search pool, checkpoints, and public AI API.\n',
      'CHANGELOG.md': '# Changelog\n\n## 0.1.0\n- Initial built-in extension release.\n',
      'LICENSE.txt': 'Mono Studio Mono AI Extension — Pi referenced (MIT) design only; no vendor SDKs bundled.',
    },
    activate(context, api) {
      const store = useMonoAiStore.getState();
      store.bindApi(api);

      publicApi = new MonoAiPublicApiService({
        getSettings: () => useMonoAiStore.getState().getSettings(),
        getApiKey: async (provider) => useMonoAiStore.getState().getApiKey(provider),
        requestPermission: async (callerId, purpose) => {
          const picked = await api.window?.showQuickPick?.(
            [
              { id: 'allow', label: `Allow '${callerId}' to use Mono AI`, description: purpose },
              { id: 'deny', label: `Deny '${callerId}'`, description: 'Block API access for this extension' },
            ],
            { placeHolder: `Allow extension "${callerId}" to call Mono AI (${purpose})?` },
          );
          return picked?.id === 'allow' ? 'allow' : 'deny';
        },
      });

      const panelDisp = api.window.sidebar.registerPanel({
        activityBarId: MONO_AI_EXT_ID,
        header: { title: 'Mono AI' },
        sections: [
          {
            id: 'chat',
            title: '',
            fillHeight: true,
            permanent: true,
            showGuideLine: false,
            content: React.createElement(MonoAiChatView),
          },
        ],
      });
      context.subscriptions.push(panelDisp);

      const openView = () => {
        const loc = api.window.sidebar.getLocation?.(MONO_AI_EXT_ID, 'left') || 'left';
        api.window.sidebar.setLocation?.(MONO_AI_EXT_ID, loc, true);
      };

      const cmd = (id: string, handler: (...args: any[]) => any, meta?: any) => {
        const d = api.commands.registerCommand(id, handler, meta);
        context.subscriptions.push(d);
      };

      cmd('monoAi.open', openView);
      cmd('monoAi.focus', openView);
      cmd('monoAi.newChat', () => { useMonoAiStore.getState().newSession(); openView(); });
      cmd('monoAi.moveToLeft', () => api.window.sidebar.setLocation?.(MONO_AI_EXT_ID, 'left', true));
      cmd('monoAi.moveToRight', () => api.window.sidebar.setLocation?.(MONO_AI_EXT_ID, 'right', true));
      cmd('monoAi.stop', () => useMonoAiStore.getState().stop());
      cmd('monoAi.compact', () => useMonoAiStore.getState().compactActive());
      cmd('monoAi.exportChat', () => useMonoAiStore.getState().exportActive('md'));
      cmd('monoAi.openSettings', () => api.commands.executeCommand('workbench.action.openSettings', 'mono-ai'));
      cmd('monoAi.addKey', () => { useMonoAiStore.getState().setShowKeyModal(true); openView(); });
      cmd('monoAi.about', () => { useMonoAiStore.getState().setShowAbout(true); openView(); });
      cmd('monoAi.clearHistory', () => useMonoAiStore.getState().clearHistory());
      cmd('monoAi.selectMode', (m?: 'ask' | 'plan' | 'agent') => {
        if (m) useMonoAiStore.getState().setMode(m);
        openView();
      });
      cmd('monoAi.selectModel', (id?: string) => {
        if (id) useMonoAiStore.getState().setSelectedModelId(id);
        openView();
      });
      cmd('monoAi.explainSelection', () => {
        const ed = api.window?.activeTextEditor;
        const sel = ed?.selection ? ed.document?.getText?.(ed.selection) : '';
        openView();
        void useMonoAiStore.getState().sendMessage(sel ? `Explain this selection:\n\`\`\`\n${sel}\n\`\`\`` : 'Explain the active file.');
      });
      cmd('monoAi.fixDiagnostics', () => {
        openView();
        void useMonoAiStore.getState().sendMessage('Inspect current diagnostics and fix any errors.');
      });
      cmd('monoAi.generateCommit', () => {
        openView();
        void useMonoAiStore.getState().sendMessage('Inspect git diff and suggest a concise commit message.');
      });

      // Public API v0 (commands returning Promises)
      cmd('monoAi.api.complete', (req: any) => publicApi!.complete(req));
      cmd('monoAi.api.structured', (req: any) => publicApi!.structured(req));
      cmd('monoAi.api.chat', (req: any) => publicApi!.complete(req));
      cmd('monoAi.api.listModels', () => publicApi!.models.list());
      cmd('monoAi.api.usage', (purpose?: string) => publicApi!.usage.get(purpose));

      // Public API v1 (typed extension exports on extensions.getExtension('mono.ai').exports)
      return {
        isAvailable: () => publicApi!.isAvailable(),
        onDidChangeAvailability: (h: (a: boolean) => void) => publicApi!.onDidChangeAvailability(h),
        complete: (req: any) => publicApi!.complete(req),
        structured: (req: any) => publicApi!.structured(req),
        chat: (req: any) => publicApi!.complete(req),
        models: publicApi!.models,
        usage: publicApi!.usage,
      };
    },
    deactivate() {
      useMonoAiStore.getState().stop();
      publicApi = null;
    },
  };
}
