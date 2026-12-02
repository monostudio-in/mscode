// src/features/extensions/services/extensionHost.ts

import { createMSCodeAPI } from '@/core/extensionAPI/mscode';
import { executeSandboxed } from '@/core/extensionAPI/sandbox/createSandbox';
import { loadManifestSafely } from './extensionLoader';
import { fs } from '@/core/fileSystem';
import { createOutputAPI } from '@/core/extensionAPI/modules/window/outputAPI';
import { formatTime } from '@/core/l10n';
import {
  isBuiltinStoreDir,
  getBuiltinExtension,
} from '../builtin/builtinExtensions';

interface ActiveExtension {
  subscriptions: Array<{ dispose: () => void }>;
  extensionId: string;
  extensionPath: string;
  manifest?: any;
  deactivate: (() => void | Promise<void>) | undefined;
}

const activeMap = new Map<string, ActiveExtension>();

// Lazy Loading Output Channel
// To prevent Zustand from crashing during app initialization, the channel is created only when the first log is emitted.
let hostOutputChannel: ReturnType<ReturnType<typeof createOutputAPI>['createOutputChannel']> | null = null;

const getHostChannel = () => {
  if (!hostOutputChannel) {
    hostOutputChannel = createOutputAPI().createOutputChannel('Extension Host');
  }
  return hostOutputChannel;
};

/**
 * Pipes execution metrics and tracking states directly into the development console 
 * and the application's native dedicated shared output panel channel workspace.
 */
const logHost = (msg: string, isError = false) => {
  const time = formatTime(new Date());
  const formatted = `[${time}] ${msg}`;
  
  if (isError) {
    console.error(formatted);
  } else {
    console.log(formatted);
  }
  
  try {
    getHostChannel().appendLine(formatted);
  } catch (e) {
    // Fail silently if output channel layer is uninitialized during boots
  }
};

/**
 * Service orchestrator handling lifecycle initialization, isolated runtime sandboxing, 
 * activation states, and disposal tracking routines for all system extensions.
 */
export const ExtensionHost = {
  
  /**
   * Activates an extension by loading its manifest, executing its main script inside a sandbox
   * (or directly for bundled built-in extensions), and registering its lifecycle hooks.
   */
  activateExtension: async (extId: string, storeDir: string): Promise<void> => {
    if (activeMap.has(extId)) {
      logHost(`[Warning] Already active: ${extId}`);
      return;
    }

    try {
      logHost(`Booting up extension: ${extId}`);

      // Bundled built-in extension (e.g. packages/extensions/ts)
      if (isBuiltinStoreDir(storeDir)) {
        const builtin = getBuiltinExtension(storeDir) ?? getBuiltinExtension(extId);
        if (!builtin) {
          throw new Error(`Built-in extension not found: ${extId}`);
        }
        const mscodeAPI = createMSCodeAPI(extId);
        const context = {
          subscriptions: [] as Array<{ dispose: () => void }>,
          extensionId: extId,
          extensionPath: builtin.storeDir,
          extension: {
            id: extId,
            extensionPath: builtin.storeDir,
            isActive: true,
            manifestJSON: builtin.manifest,
          },
        };
        activeMap.set(extId, { ...context, manifest: builtin.manifest, deactivate: builtin.deactivate });
        try {
          await builtin.activate(context, mscodeAPI);
        } catch (activationError) {
          activeMap.delete(extId);
          throw activationError;
        }
        logHost(`✅ Activated (Built-in): ${extId}`);
        return;
      }

      const manifest = await loadManifestSafely(storeDir);
      const extensionPath = (storeDir.startsWith('/') || storeDir.startsWith('file://'))
        ? storeDir
        : `ms-storage://${storeDir}`;

      // Data-only extensions (like themes or snippets) don't have a main script
      if (!manifest.main && !manifest.source) {
        activeMap.set(extId, { 
          subscriptions: [], 
          extensionId: extId, 
          extensionPath: extensionPath, 
          deactivate: undefined 
        });
        logHost(`Activated (Data-only): ${extId}`);
        return;
      }

      const mainEntry = (manifest.main || manifest.source).replace(/^\.\//, '');
      let scriptPath = `${extensionPath}/${mainEntry}`;
      let code: string;
      try {
        code = await fs.readFile(scriptPath);
      } catch (mainErr) {
        if (manifest.source && manifest.source !== manifest.main) {
          scriptPath = `${extensionPath}/${String(manifest.source).replace(/^\.\//, '')}`;
          code = await fs.readFile(scriptPath);
        } else {
          throw mainErr;
        }
      }
      
      // css inject
      try {
        const cssPath = scriptPath.replace(/\.js$/, '.css');
        const cssContent = await fs.readFile(cssPath);
        
        if (cssContent) {
          const styleId = `ms-ext-css-${extId}`;
          if (!document.getElementById(styleId)) {
            const styleElement = document.createElement('style');
            styleElement.id = styleId;
            styleElement.textContent = cssContent;
            document.head.appendChild(styleElement);
            logHost(`🎨 Auto-injected CSS for: ${extId}`);
          }
        }
      } catch (cssErr) {
        // Fail silently. Not all extensions have a CSS file.
      }

      const baseUrl = `${extensionPath}/`;
      const mscodeAPI = createMSCodeAPI(extId);  
      
      const { activate, deactivate } = executeSandboxed(code, mscodeAPI, baseUrl, storeDir, extId);
      
      const context = { 
        subscriptions: [], 
        extensionId: extId,
        extensionPath: extensionPath,
        extension: {
            id: extId,
            extensionPath: extensionPath,
            isActive: true,
            manifestJSON: manifest
        }
      };

      activeMap.set(extId, { ...context, manifest, deactivate });

      if (activate) {
        try {
          await activate(context);
        } catch (activationError) {
          activeMap.delete(extId);
          throw activationError; 
        }
      }
      logHost(`✅ Activated: ${extId}`);

    } catch (err: any) {
      logHost(`❌ Failed: ${extId} - ${err.message || err}`, true);
    }
  },

  /**
   * Deactivates a running extension, triggering its deactivate hook and disposing of all active subscriptions.
   * @param extId The unique identifier of the extension to deactivate.
   */
  deactivateExtension: async (extId: string): Promise<void> => {
    const ext = activeMap.get(extId);
    if (!ext) return;

    try {
      if (ext.deactivate) {
        await ext.deactivate();
      }
      
      ext.subscriptions.forEach(s => { 
        try { 
          s.dispose(); 
        } catch {
          // Guard against broken inner disposers throwing loops out of alignment
        } 
      });
      
      // Remove the injected styles when the extension is deactivated to prevent leaks.
      const styleId = `ms-ext-css-${extId}`;
      const styleElement = document.getElementById(styleId);
      if (styleElement) {
        styleElement.remove();
        logHost(`🧹 Cleaned up CSS for: ${extId}`);
      }

      activeMap.delete(extId);
      logHost(`🛑 Deactivated: ${extId}`);
    } catch (err: any) {
      logHost(`❌ Deactivation error: ${extId} - ${err.message || err}`, true);
    }
  },

  /**
   * Initializes and boots up all extensions marked as 'installed-enabled' in the system records.
   * @param records A dictionary of extension states and installation paths.
   */
  initAllEnabledExtensions: async (records: Record<string, { state: string, installedFrom: string }>): Promise<void> => {
    const toActivate = Object.entries(records).filter(([, r]) => r.state === 'installed-enabled');

    logHost(`Booting ${toActivate.length} extension(s)…`);
    
    await Promise.all(toActivate.map(([id, record]) => {
      const storeDir = record.installedFrom?.replace('store/', '') || '';
      return ExtensionHost.activateExtension(id, storeDir);
    }));
    
    logHost('Startup complete.');
  },

  /**
   * Checks whether a specific extension is currently active in the runtime map.
   * @param extId The unique identifier of the extension.
   * @returns true if the extension is running, false otherwise.
   */
  isActive: (extId: string): boolean => activeMap.has(extId),
  getExtensionManifest: (extId: string): any => activeMap.get(extId)?.manifest,
};