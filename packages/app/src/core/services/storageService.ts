// src/core/services/storageService.ts
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';

export const getWorkspaceHash = async (path: string | null): Promise<string> => {
  if (!path || path === '/') return 'default_workspace';
  const msgUint8 = new TextEncoder().encode(path);
  const hashBuffer = await crypto.subtle.digest('SHA-1', msgUint8);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
};

//  LAYER 1: USER SETTINGS (Global Configuration)
const USER_SETTINGS_FILE = 'storage/user/settings.json';
let settingsWriteChain: Promise<void> = Promise.resolve();

export const saveUserSettingsText = async (jsoncText: string) => {
  const runWrite = async () => {
    try {
      await Filesystem.writeFile({
        path: USER_SETTINGS_FILE,
        data: jsoncText,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
        recursive: true,
      });
    } catch (e: any) {
      const msg = String(e?.message || e || '');
      if (msg.includes('already exist')) {
        try {
          await Filesystem.writeFile({
            path: USER_SETTINGS_FILE,
            data: jsoncText,
            directory: Directory.Data,
            encoding: Encoding.UTF8,
            recursive: false,
          });
          return;
        } catch (retryErr) {
          console.error('Failed to save user settings:', retryErr);
          return;
        }
      }
      console.error('Failed to save user settings:', e);
    }
  };
  settingsWriteChain = settingsWriteChain.then(runWrite, runWrite);
  return settingsWriteChain;
};

export const loadUserSettingsText = async (): Promise<string | null> => {
  try {
    const contents = await Filesystem.readFile({ path: USER_SETTINGS_FILE, directory: Directory.Data, encoding: Encoding.UTF8 });
    return contents.data as string;
  } catch (e) { return null; }
};

// LAYER 2: USER KEYBINDINGS (Global Custom Shortcuts)
const USER_KEYBINDINGS_FILE = 'storage/user/keybindings.json';

export const saveUserKeybindingsText = async (jsoncText: string) => {
  try {
    await Filesystem.writeFile({
      path: USER_KEYBINDINGS_FILE, data: jsoncText, directory: Directory.Data,
      encoding: Encoding.UTF8, recursive: true
    });
  } catch (e) { console.error("Failed to save user keybindings:", e); }
};

export const loadUserKeybindingsText = async (): Promise<string | null> => {
  try {
    const contents = await Filesystem.readFile({ 
      path: USER_KEYBINDINGS_FILE, directory: Directory.Data, encoding: Encoding.UTF8 
    });
    return contents.data as string;
  } catch (e) { return null; }
};

//  LAYER 3: GLOBAL STATE (UI Layout, Sidebar, Active Panels)
const GLOBAL_STATE_FILE = 'storage/globalState.json';

export const saveGlobalState = async (data: any) => {
  try {
    await Filesystem.writeFile({
      path: GLOBAL_STATE_FILE, data: JSON.stringify(data, null, 2), directory: Directory.Data,
      encoding: Encoding.UTF8, recursive: true
    });
  } catch (e) { console.error("Failed to save global state:", e); }
};

const isPlainObject = (v: unknown): v is Record<string, any> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export const loadGlobalState = async () => {
  try {
    const contents = await Filesystem.readFile({ path: GLOBAL_STATE_FILE, directory: Directory.Data, encoding: Encoding.UTF8 });
    const parsed = JSON.parse(contents.data as string);
    return isPlainObject(parsed) ? parsed : {};
  } catch (e) { return {}; }
};

// LAYER 4: WORKSPACE STATE (Open Tabs, Active Tab, LRU)
let workspaceStateWriteChain: Promise<void> = Promise.resolve();
let editorViewStateWriteChain: Promise<void> = Promise.resolve();

async function writeJsonWithRetry(path: string, data: any, label: string): Promise<void> {
  const payload = JSON.stringify(data, null, 2);
  try {
    await Filesystem.writeFile({
      path, data: payload, directory: Directory.Data,
      encoding: Encoding.UTF8, recursive: true,
    });
  } catch (e: any) {
    const msg = String(e?.message || e || '');
    if (msg.includes('already exist')) {
      try {
        await Filesystem.writeFile({
          path, data: payload, directory: Directory.Data,
          encoding: Encoding.UTF8, recursive: false,
        });
        return;
      } catch (retryErr) {
        console.error(`Failed to save ${label}:`, retryErr);
        return;
      }
    }
    console.error(`Failed to save ${label}:`, e);
  }
}

export const saveWorkspaceState = async (workspacePath: string | null, data: any) => {
  const runWrite = async () => {
    const hash = await getWorkspaceHash(workspacePath);
    const path = `storage/workspaces/${hash}/state.json`;
    await writeJsonWithRetry(path, data, 'workspace state');
  };
  workspaceStateWriteChain = workspaceStateWriteChain.then(runWrite, runWrite);
  return workspaceStateWriteChain;
};

export const loadWorkspaceState = async (workspacePath: string | null) => {
  try {
    const hash = await getWorkspaceHash(workspacePath);
    const path = `storage/workspaces/${hash}/state.json`;

    const contents = await Filesystem.readFile({ path, directory: Directory.Data, encoding: Encoding.UTF8 });
    const parsed = JSON.parse(contents.data as string);
    return isPlainObject(parsed) ? parsed : null;
  } catch (e) { return null; }
};

// LAYER 5: EDITOR VIEW STATE (Cursor, Scroll, Folds per file)
export const saveEditorViewState = async (workspacePath: string | null, data: any) => {
  const runWrite = async () => {
    const hash = await getWorkspaceHash(workspacePath);
    const path = `storage/workspaces/${hash}/editorState.json`;
    await writeJsonWithRetry(path, data, 'editor view state');
  };
  editorViewStateWriteChain = editorViewStateWriteChain.then(runWrite, runWrite);
  return editorViewStateWriteChain;
};

export const loadEditorViewState = async (workspacePath: string | null) => {
  try {
    const hash = await getWorkspaceHash(workspacePath);
    const path = `storage/workspaces/${hash}/editorState.json`;

    const contents = await Filesystem.readFile({ path, directory: Directory.Data, encoding: Encoding.UTF8 });
    const parsed = JSON.parse(contents.data as string);
    return isPlainObject(parsed) ? parsed : null;
  } catch (e) { return null; }
};



// LAYER 6: HOT EXIT / DIRTY FILES BACKUP SYSTEM
export const getFileSafeName = async (filePath: string): Promise<string> => {
  const msgUint8 = new TextEncoder().encode(filePath);
  const hashBuffer = await crypto.subtle.digest('SHA-1', msgUint8);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
};

export interface DirtyBackupEntry {
  filePath: string;
  updatedAt: number;
}

type DirtyManifestMap = Record<string, DirtyBackupEntry>;

const readDirtyManifest = async (wHash: string): Promise<DirtyManifestMap> => {
  try {
    const path = `storage/workspaces/${wHash}/dirtyManifest.json`;
    const contents = await Filesystem.readFile({ path, directory: Directory.Data, encoding: Encoding.UTF8 });
    const parsed = JSON.parse(contents.data as string);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

const writeDirtyManifest = async (wHash: string, manifest: DirtyManifestMap): Promise<void> => {
  try {
    const path = `storage/workspaces/${wHash}/dirtyManifest.json`;
    await Filesystem.writeFile({
      path,
      data: JSON.stringify(manifest, null, 2),
      directory: Directory.Data,
      encoding: Encoding.UTF8,
      recursive: true,
    });
  } catch (e) {
    console.warn('[Backup] Failed to update dirtyManifest.json:', e);
  }
};

export const saveFileBackup = async (workspacePath: string | null, filePath: string, content: string) => {
  try {
    const wHash = await getWorkspaceHash(workspacePath);
    const fName = await getFileSafeName(filePath);
    const path = `storage/workspaces/${wHash}/backups/${fName}.bak`;
    
    await Filesystem.writeFile({
      path, data: content, directory: Directory.Data,
      encoding: Encoding.UTF8, recursive: true
    });

    const manifest = await readDirtyManifest(wHash);
    manifest[fName] = { filePath, updatedAt: Date.now() };
    await writeDirtyManifest(wHash, manifest);
  } catch (e) { console.error("[Backup] Failed to save hot-exit draft:", e); }
};

export const loadFileBackup = async (workspacePath: string | null, filePath: string): Promise<string | null> => {
  try {
    const wHash = await getWorkspaceHash(workspacePath);
    const fName = await getFileSafeName(filePath);
    const path = `storage/workspaces/${wHash}/backups/${fName}.bak`;
    
    const contents = await Filesystem.readFile({ path, directory: Directory.Data, encoding: Encoding.UTF8 });
    return contents.data as string;
  } catch (e) { return null; } 
};

export const deleteFileBackup = async (workspacePath: string | null, filePath: string) => {
  try {
    const wHash = await getWorkspaceHash(workspacePath);
    const fName = await getFileSafeName(filePath);
    const path = `storage/workspaces/${wHash}/backups/${fName}.bak`;
    
    await Filesystem.deleteFile({ path, directory: Directory.Data }).catch(() => {});

    const manifest = await readDirtyManifest(wHash);
    if (manifest[fName]) {
      delete manifest[fName];
      await writeDirtyManifest(wHash, manifest);
    }
  } catch (e) {}
};

export const getBackupFilesList = async (workspacePath: string | null): Promise<string[]> => {
  try {
    const wHash = await getWorkspaceHash(workspacePath);
    const dirPath = `storage/workspaces/${wHash}/backups`;
    
    const result = await Filesystem.readdir({ path: dirPath, directory: Directory.Data });
    return result.files.map(f => f.name);
  } catch (e) { return []; }
};

/**
 * Returns all files that still have an active hot-exit `.bak` backup on disk.
 */
export const getDirtyBackupFiles = async (workspacePath: string | null): Promise<DirtyBackupEntry[]> => {
  try {
    const wHash = await getWorkspaceHash(workspacePath);
    const [manifest, bakFiles] = await Promise.all([
      readDirtyManifest(wHash),
      getBackupFilesList(workspacePath),
    ]);
    const existingSet = new Set(bakFiles);
    const result: DirtyBackupEntry[] = [];
    for (const [hash, entry] of Object.entries(manifest)) {
      if (entry?.filePath && existingSet.has(`${hash}.bak`)) {
        result.push(entry);
      }
    }
    return result;
  } catch {
    return [];
  }
};

// LAYER 7: SAFE MODE ONE-SHOT LAUNCH FLAG & BOOT LOOP HELPERS
const SAFE_MODE_FLAG_FILE = 'storage/safe_mode.flag';
const SAFE_MODE_LOCAL_KEY = 'mscode.safeMode';
const BOOT_PENDING_KEY = 'mscode.bootPendingCount';

export type SafeModeTriggerSource = 'shortcut' | 'crash-loop' | null;

interface WindowWithSafeMode extends Window {
  MsSafeModeNative?: {
    isSafeMode?: () => boolean;
    consumeSafeMode?: () => boolean;
  };
  __MS_SAFE_MODE__?: boolean;
}

export const setSafeModePendingFlag = (enabled: boolean): void => {
  if (typeof localStorage === 'undefined') return;
  try {
    if (enabled) localStorage.setItem(SAFE_MODE_LOCAL_KEY, '1');
    else localStorage.removeItem(SAFE_MODE_LOCAL_KEY);
  } catch {
    /* ignore storage errors */
  }
};

export const readBootPendingCount = (): number => {
  if (typeof localStorage === 'undefined') return 0;
  try {
    return parseInt(localStorage.getItem(BOOT_PENDING_KEY) || '0', 10) || 0;
  } catch {
    return 0;
  }
};

export const clearBootPendingCount = (): void => {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(BOOT_PENDING_KEY);
  } catch {
    /* ignore */
  }
};

/**
 * Checks synchronously whether early boot (URL param, native Android intent bridge,
 * localStorage flag, or boot crash loop) marked this session for Safe Mode.
 */
export const detectEarlySafeModeSource = (): SafeModeTriggerSource => {
  if (typeof window === 'undefined') return null;

  try {
    const nativeBridge = (window as WindowWithSafeMode).MsSafeModeNative;
    if (nativeBridge && typeof nativeBridge.isSafeMode === 'function' && nativeBridge.isSafeMode()) {
      return 'shortcut';
    }
  } catch {
    /* ignore */
  }

  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('safeMode') === '1' || params.get('safeMode') === 'true') {
      return 'shortcut';
    }
  } catch {
    /* ignore */
  }

  try {
    if (localStorage.getItem(SAFE_MODE_LOCAL_KEY) === '1') {
      return 'shortcut';
    }
  } catch {
    /* ignore */
  }

  if (readBootPendingCount() >= 2) {
    return 'crash-loop';
  }

  if ((window as WindowWithSafeMode).__MS_SAFE_MODE__ === true) {
    return 'shortcut';
  }

  return null;
};

/**
 * Checks whether Android's "Open as Safe Mode" app shortcut, web `?safeMode=1`,
 * `mscode.safeMode`, or boot crash-loop guard requested Safe Mode for this launch,
 * and consumes the one-shot flags so subsequent normal launches behave normally.
 */
export const consumeSafeModeFlag = async (): Promise<boolean> => {
  let triggered = Boolean(detectEarlySafeModeSource());

  try {
    await Filesystem.readFile({
      path: SAFE_MODE_FLAG_FILE,
      directory: Directory.Data,
      encoding: Encoding.UTF8,
    });
    triggered = true;
    await Filesystem.deleteFile({ path: SAFE_MODE_FLAG_FILE, directory: Directory.Data }).catch(() => {});
  } catch {
    // Flag file absent — normal launch
  }

  if (typeof window !== 'undefined') {
    try {
      const nativeBridge = (window as WindowWithSafeMode).MsSafeModeNative;
      if (nativeBridge && typeof nativeBridge.consumeSafeMode === 'function' && nativeBridge.consumeSafeMode()) {
        triggered = true;
      }
    } catch {
      /* ignore native bridge errors */
    }
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('safeMode') === '1' || params.get('safeMode') === 'true') {
        triggered = true;
        params.delete('safeMode');
        const nextSearch = params.toString();
        const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
        window.history.replaceState(null, '', nextUrl);
      }
    } catch {
      /* ignore URL parse issues */
    }
    try {
      if (localStorage.getItem(SAFE_MODE_LOCAL_KEY) === '1') {
        triggered = true;
        localStorage.removeItem(SAFE_MODE_LOCAL_KEY);
      }
    } catch {
      /* ignore storage errors */
    }
  }

  return triggered;
};