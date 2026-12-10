// src/features/lsp/LspProcessManager.ts
//
// Boots language servers: install packages → postInstall → spawn via ProcessServer path.
// Respects terminal.defaultExecMode (native vs proot/Alpine).
// On native CANNOT LINK / node failure → confirm switch to Alpine (proot).

import { Capacitor, registerPlugin } from '@capacitor/core';
import { resolveLspServerCommand, type LspServerConfig } from '@/core/extensionAPI/modules/lspModule';
import { taskManager } from '@/core/extensionAPI/tasks/taskManager';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useModalStore } from '@/store/modalStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useOutputStore } from '@/features/termis/components/output/store/outputStore';

const NativeTerminal = registerPlugin<any>('NativeTerminal');

export type ExecMode = 'native' | 'proot';

export interface LspServerConfigExt extends LspServerConfig {
  /** Optional Alpine/apk package names when exec mode is proot. */
  prootPackages?: string[];
}

export interface StartServerOptions {
  notificationId?: string;
  skipInstallPrompt?: boolean;
}

type PortCache = { port: number; execMode: ExecMode };

class LspProcessManager {
  /** languageId → config from extensions */
  dynamicConfigs: Record<string, LspServerConfigExt> = {};
  private ports: Record<string, PortCache> = {};
  private activeLanguage: string | null = null;
  private installLocks: Record<string, Promise<void>> = {};
  private startLocks: Record<string, Promise<number | null>> = {};
  private declinedLanguages = new Set<string>();

  registerDynamicConfig(lang: string, config: LspServerConfigExt): void {
    this.dynamicConfigs[lang] = config;
  }

  removeDynamicConfig(lang: string): void {
    delete this.dynamicConfigs[lang];
  }

  wasDeclined(lang: string): boolean {
    return this.declinedLanguages.has(lang);
  }

  clearDeclined(lang?: string): void {
    if (lang) {
      this.declinedLanguages.delete(lang);
    } else {
      this.declinedLanguages.clear();
    }
  }

  getActiveLanguage(): string | null {
    return this.activeLanguage;
  }

  invalidatePort(lang: string): void {
    delete this.ports[lang];
  }

  stopServer(lang?: string): void {
    if (lang) {
      const cached = this.ports[lang];
      delete this.ports[lang];
      if (this.activeLanguage === lang) this.activeLanguage = null;
      if (cached?.port) {
        try {
          Promise.resolve(NativeTerminal.killLsp?.({ port: cached.port })).catch(() => {
            /* optional */
          });
        } catch { /* optional */ }
      }
      return;
    }
    Object.keys(this.ports).forEach((l) => this.stopServer(l));
    this.activeLanguage = null;
  }

  private preferredExecMode(): ExecMode {
    const mode = useSettingsStore.getState().settings?.['terminal.defaultExecMode'];
    return mode === 'native' ? 'native' : 'proot';
  }

  private stripAnsi(input: string): string {
    const esc = String.fromCharCode(27);
    const bel = String.fromCharCode(7);
    const ansiRe = new RegExp(`${esc}\\[[0-9;?]*[ -/]*[@-~]`, 'g');
    const oscRe = new RegExp(`${esc}\\][^${bel}]*${bel}`, 'g');
    return input
      .replace(ansiRe, '')
      .replace(oscRe, '')
      .replace(/\r/g, '');
  }

  private appendTail(prev: string, chunk: string, maxChars = 3600): string {
    const cleaned = this.stripAnsi(chunk);
    if (!cleaned) return prev;
    const next = prev + cleaned;
    return next.length > maxChars ? next.slice(next.length - maxChars) : next;
  }

  private async promptUserToInstall(
    lang: string,
    config: LspServerConfigExt,
    notifId: string,
  ): Promise<boolean> {
    const promptCfg = config.installPrompt ?? {
      title: `Install ${lang.toUpperCase()} Language Server`,
      message:
        lang === 'php'
          ? 'Install Intelephense (recommended) for PHP completions, error checking & navigation?'
          : `Install the ${lang} language server for completions and diagnostics?`,
      confirmLabel: 'Install',
      cancelLabel: 'Not Now',
      progressTitle: `Installing ${lang.toUpperCase()} Language Server`,
    };

    return await new Promise<boolean>((resolve) => {
      let settled = false;
      let unsub: (() => void) | null = null;
      const finish = (accepted: boolean) => {
        if (settled) return;
        settled = true;
        try {
          unsub?.();
        } catch { /* ignore */ }
        resolve(accepted);
      };

      unsub = useNotificationStore.subscribe((state) => {
        if (!state.notifications.some((n) => n.id === notifId)) {
          finish(false);
        }
      });

      useNotificationStore.getState().addNotification({
        id: notifId,
        type: 'confirmation',
        title: promptCfg.title,
        source: 'MS Code LSP',
        message: promptCfg.message,
        collapsed: false,
        progress: undefined,
        fullMessage: undefined,
        actions: [
          {
            label: promptCfg.confirmLabel || 'Install',
            variant: 'type1',
            onClick: () => finish(true),
          },
          {
            label: promptCfg.cancelLabel || 'Not Now',
            variant: 'type2',
            onClick: () => finish(false),
          },
        ],
      });
    });
  }

  private log(channel: string, line: string): void {
    try {
      useOutputStore.getState().createChannel(channel);
      useOutputStore.getState().appendLog(channel, line.endsWith('\n') ? line : `${line}\n`);
    } catch { /* ignore */ }
  }

  /**
   * Ensure packages + postInstall for this language under the given exec mode.
   */
  /** Copy a live port mapping so TS/JS family tabs share one process. */
  sharePort(fromLang: string, toLang: string): void {
    const src = this.ports[fromLang];
    if (!src) return;
    this.ports[toLang] = { ...src };
  }

  /** Mark language as currently healthy (used by useLspSync after connect). */
  markAlive(lang: string): void {
    if (this.ports[lang] || this.dynamicConfigs[lang]) {
      this.activeLanguage = lang;
    }
  }

  private async ensureInstalled(
    lang: string,
    config: LspServerConfigExt,
    execMode: ExecMode,
    channel: string,
    options?: StartServerOptions,
  ): Promise<void> {
    const lockKey = `${lang}:${execMode}`;
    const existing = this.installLocks[lockKey];
    if (existing !== undefined) return existing;

    this.installLocks[lockKey] = (async () => {
      const notifId = options?.notificationId || `lsp-boot-${lang}`;
      const basePackages =
        execMode === 'proot' && config.prootPackages?.length
          ? [...config.prootPackages]
          : [...(config.packages || [])];
      const posts = config.postInstall || [];
      if (execMode === 'proot' && posts.some((cmd) => /\bcurl\b/.test(cmd))) {
        if (!basePackages.includes('curl')) basePackages.push('curl');
        if (!basePackages.includes('ca-certificates')) basePackages.push('ca-certificates');
      }
      const packages = basePackages;

      // 1) checkCmd
      const resolvedCheckCmd = resolveLspServerCommand(
        config.checkCmd,
        useSettingsStore.getState().settings || {},
      );
      if (resolvedCheckCmd) {
        this.log(channel, `> checkCmd (${execMode}): ${resolvedCheckCmd}`);
        const check = taskManager.execute(
          resolvedCheckCmd,
          '/',
          (d) => this.log(channel, d),
          channel,
          execMode,
        );
        const { exitCode } = await check.result;
        this.log(channel, `> checkCmd exitCode=${exitCode}`);
        if (exitCode === 0) return;
      }

      // 1.5) Confirm installation when configured (e.g. PHP recommended Intelephense server)
      if (!options?.skipInstallPrompt && (config.installPrompt || lang === 'php')) {
        const confirmed = await this.promptUserToInstall(lang, config, notifId);
        if (!confirmed) {
          this.declinedLanguages.add(lang);
          useNotificationStore.getState().removeNotification(notifId);
          const err = new Error('LSP_INSTALL_DECLINED');
          (err as any).declined = true;
          throw err;
        }
      }

      this.declinedLanguages.delete(lang);

      let logTail = `[LSP] Installing ${lang} language server (${execMode})…\n`;
      let progressPct = 8;
      let lastReportAt = 0;

      const progressTitle =
        config.installPrompt?.progressTitle || `Installing ${lang.toUpperCase()} Language Server`;

      useNotificationStore.getState().addNotification({
        id: notifId,
        type: 'loading',
        title: progressTitle,
        source: 'MS Code LSP',
        message: 'Installing required packages…',
        fullMessage: logTail,
        progress: progressPct,
        collapsed: true,
        actions: undefined,
      });

      const reportInstallChunk = (chunk: string, floorPct: number, ceilingPct: number, force = false) => {
        logTail = this.appendTail(logTail, chunk);
        const apkMatch = /\((\d+)\s*\/\s*(\d+)\)/.exec(chunk);
        if (apkMatch) {
          const cur = Number(apkMatch[1]);
          const total = Math.max(1, Number(apkMatch[2]));
          progressPct = Math.max(
            progressPct,
            Math.min(ceilingPct, floorPct + Math.round((cur / total) * (ceilingPct - floorPct))),
          );
        } else {
          progressPct = Math.max(progressPct, Math.min(ceilingPct, Math.max(floorPct, progressPct + 2)));
        }
        const now = Date.now();
        if (!force && now - lastReportAt < 180) return;
        lastReportAt = now;
        const lines = logTail.trim().split('\n');
        const lastLine = (lines[lines.length - 1] || '').trim().slice(0, 72);
        useNotificationStore.getState().updateNotification(notifId, {
          type: 'loading',
          title: progressTitle,
          message: lastLine || 'Installing packages…',
          fullMessage: logTail,
          progress: progressPct,
          actions: undefined,
        });
      };

      // 2) packages
      if (packages.length) {
        if (execMode === 'native' && Capacitor.isNativePlatform()) {
          this.log(channel, `> pkgInstall: ${packages.join(', ')}`);
          reportInstallChunk(`pkg install ${packages.join(' ')}\n`, 14, 50, true);
          try {
            await NativeTerminal.pkgInstall({ packages });
            this.log(channel, '[pkg] already installed / install done');
            reportInstallChunk('[pkg] dependencies ready\n', 55, 60, true);
          } catch (e: any) {
            this.log(channel, `[pkg] install error: ${e?.message || e}`);
            reportInstallChunk(`[pkg] install error: ${e?.message || e}\n`, 55, 60, true);
          }
          // Probe node — many devices have broken Termux node (libc++ symbol mismatch)
          await this.ensureNativeNodeWorks(channel);
        } else {
          // Alpine: refresh apk index if empty, then install
          const apk = `apk update || true; apk add --no-cache ${packages.join(' ')}`;
          this.log(channel, `> ${apk}`);
          const r = taskManager.execute(
            apk,
            '/',
            (d) => {
              this.log(channel, d);
              reportInstallChunk(d, 12, posts.length ? 60 : 90);
            },
            channel,
            'proot',
          );
          const { exitCode } = await r.result;
          if (exitCode !== 0) {
            const err = new Error(`apk add failed (exit ${exitCode})`);
            (err as any).output = logTail;
            throw err;
          }
        }
      }

      // 3) postInstall (e.g. npm install -g pyright / intelephense)
      for (const cmd of posts) {
        this.log(channel, `> Executing: ${cmd}`);
        reportInstallChunk(`> ${cmd}\n`, posts.length && packages.length ? 62 : 20, 92, true);
        let out = '';
        const job = taskManager.execute(
          cmd,
          '/',
          (d) => {
            out += d;
            this.log(channel, d);
            reportInstallChunk(d, 64, 92);
          },
          channel,
          execMode,
        );
        const { exitCode } = await job.result;
        if (exitCode !== 0) {
          const linkerFail =
            /CANNOT LINK EXECUTABLE/i.test(out) ||
            /cannot locate symbol/i.test(out) ||
            /libnode|nodejs.*not found/i.test(out);
          const err = new Error(
            linkerFail
              ? `LINKER_FAIL: ${cmd}`
              : `Setup command failed: ${cmd}`,
          );
          (err as any).linkerFail = linkerFail;
          (err as any).output = logTail;
          (err as any).step = 'postInstall';
          throw err;
        }
      }

      useNotificationStore.getState().updateNotification(notifId, {
        type: 'loading',
        title: progressTitle,
        message: 'Installation complete. Starting language server…',
        fullMessage: logTail,
        progress: 95,
        actions: undefined,
      });
    })();

    try {
      await this.installLocks[lockKey];
    } finally {
      delete this.installLocks[lockKey];
    }
  }

  /**
   * Verify native $PREFIX node runs. On CANNOT LINK, try libc++ + reinstall nodejs once.
   */
  private async ensureNativeNodeWorks(channel: string): Promise<void> {
    const probe = async (): Promise<{ code: number; out: string }> => {
      let out = '';
      const job = taskManager.execute(
        'node -v 2>&1 || true',
        '/',
        (d) => { out += d; this.log(channel, d); },
        channel,
        'native',
      );
      const { exitCode } = await job.result;
      return { code: exitCode, out };
    };

    let r = await probe();
    const broken = (s: string) =>
      /CANNOT LINK EXECUTABLE/i.test(s) || /cannot locate symbol/i.test(s);

    if (r.code === 0 && !broken(r.out) && /v\d+/i.test(r.out)) {
      this.log(channel, `[native] node OK: ${r.out.trim()}`);
      return;
    }

    this.log(channel, '[native] node broken or missing — trying libc++ + nodejs reinstall');
    try {
      await NativeTerminal.pkgInstall({ packages: ['libc++', 'nodejs', 'npm'] });
    } catch (e: any) {
      this.log(channel, `[native] pkgInstall libc++/nodejs: ${e?.message || e}`);
    }

    r = await probe();
    if (r.code === 0 && !broken(r.out) && /v\d+/i.test(r.out)) {
      this.log(channel, `[native] node recovered: ${r.out.trim()}`);
      return;
    }

    const err = new Error('LINKER_FAIL: native node cannot run (libc++ / NDK mismatch)');
    (err as any).linkerFail = true;
    (err as any).output = r.out;
    throw err;
  }

  /**
   * Ask user to switch terminal backend to Alpine (proot) after native failure.
   */
  private async confirmSwitchToAlpine(detail: string): Promise<boolean> {
    const choice = await useModalStore.getState().showModal({
      title: 'Native terminal failed',
      message:
        'Node/Python tools could not run in the Android (native) terminal.\n\n' +
        'This usually means Termux node cannot load the right C++ libraries on this device.\n\n' +
        'Switch to Linux Alpine (proot) terminal?\n' +
        '• If Alpine is not set up yet, setup will run first.\n' +
        '• Then LSP install will retry inside Alpine.\n\n' +
        detail.slice(0, 280),
      iconName: 'warning',
      buttons: ['Switch to Alpine', 'Stay on Native'],
    });
    return choice === 'Switch to Alpine';
  }

  private async setDefaultExecMode(mode: ExecMode): Promise<void> {
    try {
      const store = useSettingsStore.getState();
      if (typeof store.updateSetting === 'function') {
        store.updateSetting('terminal.defaultExecMode', mode);
      }
    } catch { /* best effort */ }
  }

  /**
   * Ensure Alpine rootfs exists (proot path). Uses native plugin if available.
   */
  private async ensureAlpineReady(channel: string): Promise<void> {
    this.log(channel, '[Alpine] Ensuring proot rootfs…');
    try {
      if (typeof NativeTerminal.ensureProotRootfs === 'function') {
        await NativeTerminal.ensureProotRootfs({});
        this.log(channel, '[Alpine] ensureProotRootfs OK');
        return;
      }
      // Fallback: open a short proot background command that forces rootfs extract
      const probe = taskManager.execute(
        'test -f /etc/alpine-release && cat /etc/alpine-release || echo missing',
        '/',
        (d) => this.log(channel, d),
        channel,
        'proot',
      );
      const { exitCode } = await probe.result;
      if (exitCode !== 0) {
        throw new Error('Alpine rootfs not ready');
      }
      this.log(channel, '[Alpine] rootfs ready');
    } catch (e: any) {
      this.log(channel, `[Alpine] setup error: ${e?.message || e}`);
      throw e;
    }
  }

  /**
   * Install (if needed) and return a local port for the language server.
   * Actual process spawn is still owned by native ProcessServer when present;
   * here we guarantee tools exist under the chosen backend.
   */
  async startServer(lang: string, options?: StartServerOptions): Promise<number | null> {
    const config = this.dynamicConfigs[lang];
    if (!config) {
      console.warn(`[LspProcessManager] No config for ${lang}. Registered: ${Object.keys(this.dynamicConfigs).join(', ') || '(none)'}`);
      return null;
    }

    const preferredMode = this.preferredExecMode();
    const cached = this.ports[lang];
    if (cached && cached.port > 0 && cached.execMode === preferredMode) {
      this.activeLanguage = lang;
      return cached.port;
    }

    if (this.startLocks[lang]) {
      return this.startLocks[lang];
    }

    const startPromise = this.startServerInternal(lang, config, preferredMode, options);
    this.startLocks[lang] = startPromise;
    try {
      return await startPromise;
    } finally {
      delete this.startLocks[lang];
    }
  }

  private async startServerInternal(
    lang: string,
    config: LspServerConfigExt,
    initialMode: ExecMode,
    options?: StartServerOptions,
  ): Promise<number | null> {
    const channel = `LSP: ${lang}`;
    const notifId = options?.notificationId || `lsp-boot-${lang}`;
    useOutputStore.getState().createChannel(channel);

    let execMode = initialMode;
    this.log(channel, `Starting ${lang} (preferred backend: ${execMode})`);

    try {
      await this.ensureInstalled(lang, config, execMode, channel, options);
    } catch (e: any) {
      if (e?.declined || e?.message === 'LSP_INSTALL_DECLINED') {
        this.log(channel, `[INFO] ${lang} language server installation declined by user.`);
        return null;
      }

      const linkerFail = !!(e?.linkerFail || /LINKER_FAIL|CANNOT LINK/i.test(String(e?.message)));
      this.log(channel, `[ERROR] ${e?.message || e}`);

      if (execMode === 'native' && linkerFail) {
        this.log(channel, '[native] Node linker broken on this device — offering Alpine (proot)');
        const ok = await this.confirmSwitchToAlpine(String(e?.output || e?.message || ''));
        if (ok) {
          await this.setDefaultExecMode('proot');
          useNotificationStore.getState().addNotification({
            type: 'info',
            title: 'Terminal backend',
            source: 'LSP',
            message: 'Switched to Linux Alpine (proot). Native node cannot run on this device.',
          });
          await this.ensureAlpineReady(channel);
          execMode = 'proot';
          await this.ensureInstalled(lang, config, 'proot', channel, { ...options, skipInstallPrompt: true });
        } else {
          useNotificationStore.getState().addNotification({
            id: notifId,
            type: 'error',
            title: 'Native node broken',
            source: 'LSP',
            progress: undefined,
            message:
              'Termux node fails with CANNOT LINK (libc++). Use Settings → Terminal → Linux Alpine (proot), or reinstall nodejs/libc++.',
          });
          throw e;
        }
      } else if (execMode === 'proot' && e?.step !== 'postInstall') {
        // First time proot may need rootfs
        try {
          await this.ensureAlpineReady(channel);
          await this.ensureInstalled(lang, config, 'proot', channel, { ...options, skipInstallPrompt: true });
        } catch (e2: any) {
          useNotificationStore.getState().addNotification({
            id: notifId,
            type: 'error',
            title: 'LSP setup failed',
            source: 'LSP',
            progress: undefined,
            fullMessage: e2?.output ? String(e2.output) : undefined,
            message: e2?.message || 'Alpine setup failed',
          });
          throw e2;
        }
      } else {
        useNotificationStore.getState().addNotification({
          id: notifId,
          type: 'error',
          title: 'LSP setup failed',
          source: 'LSP',
          progress: undefined,
          fullMessage: e?.output ? String(e.output) : undefined,
          message: e?.message || 'Setup command failed',
        });
        throw e;
      }
    }

    // Spawn via native ProcessServer (WebSocket ↔ stdio bridge)
    // Plugin method is spawnLsp({ command, execType }) → { port }
    try {
      const resolvedServerCmd = resolveLspServerCommand(
        config.serverCmd,
        useSettingsStore.getState().settings || {},
      );
      this.log(channel, `spawnLsp command="${resolvedServerCmd}" execType=${execMode}`);
      const ret = await NativeTerminal.spawnLsp({
        command: resolvedServerCmd,
        execType: execMode,
      });
      const port = ret?.port ?? null;
      if (port != null && port > 0) {
        this.ports[lang] = { port, execMode };
        this.activeLanguage = lang;
        this.log(channel, `Server listening on ${port} (${execMode})`);
        return port;
      }
      this.log(channel, `spawnLsp returned no port: ${JSON.stringify(ret)}`);
    } catch (e: any) {
      this.log(channel, `spawnLsp failed: ${e?.message || e}`);
      useNotificationStore.getState().addNotification({
        id: notifId,
        type: 'error',
        title: 'LSP spawn failed',
        source: 'LSP',
        progress: undefined,
        message: e?.message || 'Could not start language server process',
      });
      throw e;
    }

    this.ports[lang] = { port: 0, execMode };
    this.activeLanguage = lang;
    this.log(channel, `Tools ready under ${execMode}; waiting for transport bind`);
    return null;
  }
}

export const lspProcessManager = new LspProcessManager();
