// src/features/lsp/LspProcessManager.ts
//
// Boots language servers: install packages → postInstall → spawn via ProcessServer path.
// Respects terminal.defaultExecMode (native vs proot/Alpine).
// On native CANNOT LINK / node failure → confirm switch to Alpine (proot).

import { Capacitor, registerPlugin } from '@capacitor/core';
import type { LspServerConfig } from '@/core/extensionAPI/modules/lspModule';
import { taskManager } from '@/core/extensionAPI/tasks/taskManager';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useModalStore } from '@/store/modalStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useOutputStore } from '@/features/termis/components/output/store/outputStore';
import {
  registerOwnerHooksByPrefix,
  unregisterOwnerHooksByPrefix,
} from '@/core/processes/processRegistryStore';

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

  getEffectiveExecMode(lang: string): ExecMode | null {
    return this.ports[lang]?.execMode ?? null;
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
        unregisterOwnerHooksByPrefix(`lsp_${cached.port}_`);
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

  private resolveCmd(
    cmd: LspServerConfig['checkCmd'] | LspServerConfig['serverCmd'] | undefined,
    execMode: ExecMode,
  ): string {
    if (!cmd) return '';
    if (typeof cmd === 'function') {
      const settings = (useSettingsStore.getState().settings ?? {}) as Record<string, unknown>;
      const resolved = cmd(settings, execMode);
      return typeof resolved === 'string' ? resolved.trim() : '';
    }
    return typeof cmd === 'string' ? cmd.trim() : '';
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
            onClick: () => {
              finish(false);
              useNotificationStore.getState().removeNotification(notifId);
            },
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
      const resolvedServerCmd = this.resolveCmd(config.serverCmd, execMode);
      const basePackages =
        execMode === 'proot' && config.prootPackages?.length
          ? [...config.prootPackages]
          : [...(config.packages || [])];
      const posts = config.postInstall || [];
      if (execMode === 'proot' && posts.some((cmd) => /\bcurl\b/.test(cmd))) {
        if (!basePackages.includes('curl')) basePackages.push('curl');
        if (!basePackages.includes('ca-certificates')) basePackages.push('ca-certificates');
      }
      const isClangdTarget =
        lang === 'c' ||
        lang === 'cpp' ||
        basePackages.some((p) => /^clang(\d*)$/i.test(p)) ||
        /\bclangd\b/.test(resolvedServerCmd);
      if (execMode === 'proot' && isClangdTarget) {
        if (!basePackages.some((p) => /^clang(\d*)$/i.test(p))) basePackages.push('clang');
        if (!basePackages.some((p) => /clang.*extra-tools|clangd/i.test(p))) {
          basePackages.push('clang-extra-tools');
        }
      }
      const packages = basePackages;

      // 1) checkCmd
      let resolvedCheckCmd = this.resolveCmd(config.checkCmd, execMode);
      if (execMode === 'proot' && isClangdTarget && resolvedCheckCmd && !/\bclangd\b/.test(resolvedCheckCmd)) {
        // Base Alpine images already ship /usr/include without clangd; verify clangd binary too.
        resolvedCheckCmd = `(${resolvedCheckCmd}) && command -v clangd >/dev/null 2>&1`;
      }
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
          const { requestCommandPermission } = await import('@/core/security/terminalCommandPermissionStore');
          const nativePkgCmd = `pkg install ${packages.join(' ')}`;
          const allowed = await requestCommandPermission(nativePkgCmd, {
            source: 'installer',
            sourceLabel: `${lang.toUpperCase()} Language Server`,
            execType: 'native',
          });
          if (!allowed) {
            throw new Error('EACCES: Cancelled language server package installation.');
          }
          this.log(channel, `> pkgInstall: ${packages.join(', ')}`);
          reportInstallChunk(`${nativePkgCmd}\n`, 14, 50, true);
          try {
            const installRes = await NativeTerminal.pkgInstall({ packages });
            const summary = installRes?.summary || 'dependencies ready';
            this.log(channel, `[pkg] ${summary}`);
            reportInstallChunk(`[pkg] ${summary}\n`, 55, 60, true);
          } catch (e: any) {
            const msg = String(e?.message || e);
            this.log(channel, `[pkg] install failed: ${msg}`);
            reportInstallChunk(`[pkg] install failed: ${msg}\n`, 55, 60, true);
            const err = new Error(msg);
            (err as any).failureCode = this.extractFailureCode(msg);
            (err as any).output = logTail;
            throw err;
          }
          // Verify runtime via 4-step Toolchain Doctor (readelf/LD_DEBUG, version, hello-world, child-exec)
          await this.verifyNativeRuntimeWithDoctor(lang, packages, channel);
        } else {
          // Alpine: refresh apk index if empty, then install
          const apk = `apk update || true; apk add --no-cache ${packages.join(' ')}`;
          const { requestCommandPermission } = await import('@/core/security/terminalCommandPermissionStore');
          const allowed = await requestCommandPermission(apk, {
            source: 'installer',
            sourceLabel: `${lang.toUpperCase()} Language Server`,
            execType: 'proot',
          });
          if (!allowed) {
            throw new Error('EACCES: Cancelled language server Alpine installation.');
          }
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
        const { requestCommandPermission } = await import('@/core/security/terminalCommandPermissionStore');
        const allowed = await requestCommandPermission(cmd, {
          source: 'installer',
          sourceLabel: `${lang.toUpperCase()} Language Server`,
          execType: execMode,
        });
        if (!allowed) {
          throw new Error(`EACCES: Cancelled setup command (${cmd}).`);
        }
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

  private mapLangToRuntimeId(lang: string, packages?: string[]): string {
    const l = (lang || '').toLowerCase();
    if (['javascript', 'typescript', 'javascriptreact', 'typescriptreact', 'jsx', 'tsx', 'json', 'html', 'css', 'scss', 'vue', 'svelte'].includes(l)) {
      return 'js-ts';
    }
    if (['python', 'py'].includes(l)) return 'python';
    if (['sql', 'sqlite', 'postgresql', 'mysql'].includes(l)) return 'sql';
    if (['c', 'cpp', 'c++', 'objc', 'cmake'].includes(l)) return 'cpp';
    if (['java', 'kotlin', 'kt', 'groovy'].includes(l)) return 'java-kotlin';
    if (['android', 'gradle', 'smali'].includes(l)) return 'android-build';
    if (l === 'dart' || packages?.some((p) => /^dart\b/i.test(p))) return 'dart';
    if (l === 'rust' || l === 'rs' || packages?.some((p) => /^rust/i.test(p))) return 'rust';
    if (packages?.some((p) => /node|npm/i.test(p))) return 'js-ts';
    if (packages?.some((p) => /python/i.test(p))) return 'python';
    if (l === 'php' || packages?.some((p) => /\bphp\b/i.test(p))) return 'php';
    return 'js-ts';
  }

  private runtimeLabel(runtimeId: string): string {
    switch (runtimeId) {
      case 'js-ts': return 'JS / TS (Node.js)';
      case 'python': return 'Python';
      case 'sql': return 'SQL / SQLite';
      case 'cpp': return 'C / C++ (Clang)';
      case 'java-kotlin': return 'Java / Kotlin';
      case 'android-build': return 'Android Build Tools';
      case 'php': return 'PHP';
      case 'dart': return 'Dart SDK';
      case 'rust': return 'Rust';
      default: return runtimeId;
    }
  }

  private extractFailureCode(text: string): string {
    const m = /\[(LINKER_FAIL|CHILD_EXEC_FAIL|MISSING_PACKAGE|MISSING_DEPENDENCY|SHA256_MISMATCH|NETWORK_ERROR|PATH_MISMATCH|W_XOR_X_BLOCKED)\]/.exec(text);
    if (m) return m[1];
    if (/CANNOT LINK EXECUTABLE|cannot locate symbol|LINKER_FAIL/i.test(text)) return 'LINKER_FAIL';
    if (/SHA256_MISMATCH/i.test(text)) return 'SHA256_MISMATCH';
    if (/Permission denied|EACCES/i.test(text)) return 'W_XOR_X_BLOCKED';
    if (/HTTP \d+|NETWORK_ERROR|Unable to resolve host/i.test(text)) return 'NETWORK_ERROR';
    return 'UNKNOWN_FAIL';
  }

  private async resolveEffectiveExecMode(lang: string, defaultMode: ExecMode): Promise<ExecMode> {
    if (defaultMode === 'proot' || !Capacitor.isNativePlatform()) {
      return defaultMode;
    }
    if (typeof NativeTerminal.getRuntimeOverrides !== 'function') {
      return defaultMode;
    }
    try {
      const runtimeId = this.mapLangToRuntimeId(lang, this.dynamicConfigs[lang]?.packages);
      const res = await NativeTerminal.getRuntimeOverrides();
      const ov = res?.overrides?.[runtimeId];
      if (ov && ov.backend === 'proot') {
        return 'proot';
      }
    } catch { /* fallback to defaultMode */ }
    return defaultMode;
  }

  /**
   * Verify native runtime via 4-step Toolchain Doctor (readelf -d + LD_DEBUG=libs,
   * version, hello-world, child-process exec). On LINKER_FAIL / MISSING_PACKAGE,
   * attempts ONE snapshot-synced core-lib + package reinstall before failing.
   */
  private async verifyNativeRuntimeWithDoctor(
    lang: string,
    packages: string[],
    channel: string,
  ): Promise<void> {
    const runtimeId = this.mapLangToRuntimeId(lang, packages);
    const doctorSupported = new Set([
      'js-ts',
      'python',
      'sql',
      'cpp',
      'java-kotlin',
      'android-build',
    ]);
    if (!doctorSupported.has(runtimeId)) {
      this.log(channel, `[doctor] skipping native 4-step check for ${runtimeId}`);
      return;
    }
    const runDoctor = async () => {
      if (typeof NativeTerminal.runToolchainDoctor === 'function') {
        const res = await NativeTerminal.runToolchainDoctor({ toolchain: runtimeId });
        return res?.report || res?.reports?.[0] || null;
      }
      return null;
    };

    let report = await runDoctor();
    if (report && report.healthy) {
      this.log(channel, `[doctor] ${runtimeId} passed all 4 native checks`);
      return;
    }

    // Attempt one snapshot-synced core-lib repair (primary suspect: stale libc++_shared.so)
    if (report && (report.failureCode === 'LINKER_FAIL' || report.failureCode === 'MISSING_PACKAGE')) {
      const repairPkgs = runtimeId === 'js-ts'
        ? ['libc++', 'nodejs', 'npm']
        : ['libc++', ...packages];
      this.log(channel, `[doctor] ${runtimeId} failed (${report.failureCode}) — attempting snapshot-synced repair: ${repairPkgs.join(', ')}`);
      try {
        await NativeTerminal.pkgInstall({ packages: repairPkgs, forceReinstall: true });
      } catch (e: any) {
        this.log(channel, `[doctor] repair install error: ${e?.message || e}`);
      }
      report = await runDoctor();
      if (report && report.healthy) {
        this.log(channel, `[doctor] ${runtimeId} recovered natively after snapshot repair`);
        return;
      }
    }

    if (report) {
      const ldSample = report.forensicCapture?.ldDebugLibs
        ? `\nLD_DEBUG=libs:\n${String(report.forensicCapture.ldDebugLibs).slice(0, 400)}`
        : '';
      const readelfSample = report.forensicCapture?.readelfDynamic
        ? `\nreadelf -d:\n${String(report.forensicCapture.readelfDynamic).slice(0, 300)}`
        : '';
      const detail = `[${report.failureCode}] ${report.summary}${readelfSample}${ldSample}`;
      this.log(channel, `[doctor] FAIL ${detail}`);
      const err = new Error(`${report.failureCode}: ${report.summary}`);
      (err as any).failureCode = report.failureCode;
      (err as any).linkerFail = report.prootRecommended || report.failureCode === 'LINKER_FAIL' || report.failureCode === 'CHILD_EXEC_FAIL' || report.failureCode === 'W_XOR_X_BLOCKED';
      (err as any).runtimeId = runtimeId;
      (err as any).output = detail;
      throw err;
    }
  }

  /**
   * Ask user to enable Alpine (proot) ONLY for the failing runtime — never flipping
   * the global terminal backend. Persisted on Java side keyed by app version.
   */
  private async confirmPerRuntimeAlpine(
    runtimeId: string,
    failureCode: string,
    detail: string,
  ): Promise<boolean> {
    const label = this.runtimeLabel(runtimeId);
    const otherExamples = [
      { id: 'js-ts', name: 'JS/TS' },
      { id: 'python', name: 'Python' },
      { id: 'cpp', name: 'C/C++' },
      { id: 'sql', name: 'SQL' },
    ]
      .filter((x) => x.id !== runtimeId)
      .slice(0, 3)
      .map((x) => x.name)
      .join(', ');
    const choice = await useModalStore.getState().showModal({
      title: `Native ${label} failed (${failureCode})`,
      message:
        `${label} failed the native 4-step health check.\n\n` +
        `Use Linux Alpine (proot) ONLY for ${label}?\n` +
        `• Other toolchains (${otherExamples}, etc.) stay Native.\n` +
        `• Native execution will be automatically re-tested after the next app update.\n` +
        `• You can reset overrides anytime in Settings → Terminal → Reset fallbacks.\n\n` +
        detail.slice(0, 360),
      iconName: 'warning',
      buttons: [`Use Alpine for ${label}`, 'Stay on Native'],
    });
    return choice === `Use Alpine for ${label}`;
  }

  /**
   * Ensure Alpine rootfs exists (proot path). Uses native plugin if available.
   */
  private async ensureAlpineReady(channel: string): Promise<void> {
    this.log(channel, '[Alpine] Ensuring proot rootfs…');
    try {
      const onboarding = await import('@/features/termis/components/terminal/onboarding/terminalOnboardingStore');
      if (!onboarding.hasCompletedTerminalOnboarding()) {
        await onboarding.waitForTerminalOnboarding();
      }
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

    const preferredMode = await this.resolveEffectiveExecMode(lang, this.preferredExecMode());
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
    this.log(channel, `Starting ${lang} (effective backend: ${execMode})`);

    try {
      await this.ensureInstalled(lang, config, execMode, channel, options);
    } catch (e: any) {
      if (e?.declined || e?.message === 'LSP_INSTALL_DECLINED') {
        this.log(channel, `[INFO] ${lang} language server installation declined by user.`);
        return null;
      }

      const failureCode = String(e?.failureCode || this.extractFailureCode(String(e?.message || '')));
      const runtimeId = String(e?.runtimeId || this.mapLangToRuntimeId(lang));
      const fallbackEligible = !!(
        e?.linkerFail ||
        failureCode === 'LINKER_FAIL' ||
        failureCode === 'CHILD_EXEC_FAIL' ||
        failureCode === 'W_XOR_X_BLOCKED'
      );
      this.log(channel, `[ERROR] [${failureCode}] ${e?.message || e}`);

      if (execMode === 'native' && fallbackEligible) {
        this.log(channel, `[native] ${runtimeId} failed (${failureCode}) — offering per-runtime Alpine fallback`);
        const ok = await this.confirmPerRuntimeAlpine(
          runtimeId,
          failureCode,
          String(e?.output || e?.message || ''),
        );
        if (ok) {
          if (typeof NativeTerminal.setRuntimeOverride === 'function') {
            await NativeTerminal.setRuntimeOverride({
              runtimeId,
              backend: 'proot',
              failureCode,
              diagnosticSummary: String(e?.output || e?.message || '').slice(0, 400),
            });
          }
          useNotificationStore.getState().addNotification({
            type: 'info',
            title: `Alpine enabled for ${this.runtimeLabel(runtimeId)}`,
            source: 'LSP',
            message: `Using Linux Alpine (proot) for ${this.runtimeLabel(runtimeId)} only. Other toolchains stay native.`,
          });
          await this.ensureAlpineReady(channel);
          execMode = 'proot';
          await this.ensureInstalled(lang, config, 'proot', channel, { ...options, skipInstallPrompt: true });
        } else {
          useNotificationStore.getState().addNotification({
            id: notifId,
            type: 'error',
            title: `Native ${this.runtimeLabel(runtimeId)} failed (${failureCode})`,
            source: 'LSP',
            progress: undefined,
            fullMessage: e?.output ? String(e.output) : undefined,
            message: `${failureCode}: Native check failed. Run Settings → Terminal → Run Doctor to inspect diagnostics.`,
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
      const resolvedServerCmd = this.resolveCmd(config.serverCmd, execMode);
      if (!resolvedServerCmd) {
        throw new Error(`Resolved serverCmd is empty for ${lang}`);
      }
      this.log(channel, `spawnLsp command="${resolvedServerCmd}" execType=${execMode}`);
      const ret = await NativeTerminal.spawnLsp({
        command: resolvedServerCmd,
        execType: execMode,
      });
      const port = ret?.port ?? null;
      if (port != null && port > 0) {
        this.ports[lang] = { port, execMode };
        this.activeLanguage = lang;
        registerOwnerHooksByPrefix(`lsp_${port}_`, {
          ownerKey: lang,
          onOwnerRestart: () => {
            if (typeof window !== 'undefined') {
              window.dispatchEvent(
                new CustomEvent('ms-lsp-restart', { detail: { language: lang } }),
              );
            }
          },
          onOwnerStop: () => {
            if (typeof window !== 'undefined') {
              window.dispatchEvent(
                new CustomEvent('ms-lsp-stop', { detail: { language: lang } }),
              );
            }
          },
        });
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
