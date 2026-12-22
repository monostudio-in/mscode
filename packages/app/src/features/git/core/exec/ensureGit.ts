// src/features/git/core/exec/ensureGit.ts
// Ensures preferred terminal backend (`proot` or `native`) and `git` binary are installed.

import { Capacitor } from '@capacitor/core';
import { taskManager } from '@/core/extensionAPI/tasks/taskManager';
import { useNotificationStore } from '@/store/notificationStore';
import { useOutputStore } from '@/features/termis/components/output/store/outputStore';
import { useTermisStore } from '@/features/termis/store/termisStore';
import { NativeTerminal } from '@/features/termis/components/terminal/core/TerminalProcess';
import { gitExecMode, verifiedExecModes, type GitExecMode } from './execMode';

/** Mutex promise tracker to prevent concurrent Git installations per backend. */
const installPromises = new Map<GitExecMode, Promise<GitExecMode>>();

export async function ensurePreferredTerminalReady(preferred: GitExecMode): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const notif = useNotificationStore.getState();

  if (preferred === 'proot') {
    const setup = await NativeTerminal.checkSetup?.().catch(() => null);
    const needsSetup = setup ? !setup.isReady : false;
    if (!needsSetup) {
      try {
        await NativeTerminal.ensureProotRootfs?.({});
      } catch {
        // Proceed to check/install below
      }
      return;
    }

    const setupNotifId = notif.addNotification({
      type: 'loading',
      title: 'Alpine Linux Setup',
      source: 'Git',
      message: 'Alpine Linux is not installed yet. Setting up Alpine rootfs before installing Git…',
    });

    try {
      await NativeTerminal.initSetup?.();
      await NativeTerminal.ensureProotRootfs?.({});
      notif.removeNotification(setupNotifId);
      notif.addNotification({
        type: 'success',
        title: 'Alpine Linux Ready',
        source: 'Git',
        message: 'Alpine Linux setup finished. Continuing Git setup…',
      });
    } catch {
      notif.removeNotification(setupNotifId);
      useTermisStore.getState().setActiveView('terminal');
      notif.addNotification({
        type: 'info',
        title: 'Alpine Linux Required',
        source: 'Git',
        message: 'Alpine Linux terminal needs setup before Git can run. Complete setup in Terminal and retry.',
      });
      throw new Error('Alpine Linux terminal setup required');
    }
  } else {
    const setup = await NativeTerminal.checkSetup?.().catch(() => null);
    if (setup && !setup.isReady) {
      const setupNotifId = notif.addNotification({
        type: 'loading',
        title: 'Terminal Setup',
        source: 'Git',
        message: 'Preparing native Android terminal environment…',
      });
      try {
        await NativeTerminal.initSetup?.();
        notif.removeNotification(setupNotifId);
      } catch {
        notif.removeNotification(setupNotifId);
        useTermisStore.getState().setActiveView('terminal');
        throw new Error('Native terminal setup required');
      }
    }
  }
}

export async function ensureGitInstalled(): Promise<GitExecMode> {
  const preferred = gitExecMode();
  if (verifiedExecModes.has(preferred)) return preferred;

  const inflight = installPromises.get(preferred);
  if (inflight) return inflight;

  const promise = (async () => {
    const notif = useNotificationStore.getState();
    let loadingId: string | null = null;
    try {
      const primaryCheck = taskManager.execute('git --version', '/', () => {}, false, preferred);
      const primaryRes = await primaryCheck.result;
      if (primaryRes.exitCode === 0) {
        verifiedExecModes.add(preferred);
        return preferred;
      }

      await ensurePreferredTerminalReady(preferred);

      const postSetupCheck = taskManager.execute('git --version', '/', () => {}, false, preferred);
      const postSetupRes = await postSetupCheck.result;
      if (postSetupRes.exitCode === 0) {
        verifiedExecModes.add(preferred);
        return preferred;
      }

      loadingId = notif.addNotification({
        type: 'loading',
        title: 'Git Setup',
        source: 'Git',
        message:
          preferred === 'proot'
            ? 'Installing Git in Alpine Linux terminal…'
            : 'Installing Git in Android (native) terminal…',
      });

      const outStore = useOutputStore.getState();
      outStore.createChannel('Git Setup');
      outStore.setActiveChannel('Git Setup');

      let installedOk = false;

      if (
        preferred === 'native' &&
        Capacitor.isNativePlatform() &&
        typeof NativeTerminal.pkgInstall === 'function'
      ) {
        outStore.appendLog('Git Setup', '> NativeTerminal.pkgInstall({ packages: ["git"] })\n');
        try {
          const pkgRes = await NativeTerminal.pkgInstall({ packages: ['git'] });
          if (pkgRes?.summary) {
            outStore.appendLog('Git Setup', `${pkgRes.summary}\n`);
          }
          const verify = taskManager.execute(
            '[ -f "$PREFIX/bin/git" ] && git --version',
            '/',
            () => {},
            'Git Setup',
            'native',
          );
          const verifyRes = await verify.result;
          installedOk = verifyRes.exitCode === 0;
        } catch (nativeInstallErr: any) {
          outStore.appendLog(
            'Git Setup',
            `[pkgInstall] ${nativeInstallErr?.message || String(nativeInstallErr)}\n`,
          );
          installedOk = false;
        }
      } else {
        const installCmd =
          preferred === 'proot'
            ? 'apk update || true; apk add --no-cache git ca-certificates && command -v git && git --version'
            : 'pkg install -y git && [ -f "$PREFIX/bin/git" ] && git --version';

        const install = taskManager.execute(
          installCmd,
          '/',
          () => {},
          'Git Setup',
          preferred,
        );

        const { exitCode: code } = await install.result;
        installedOk = code === 0;
      }

      if (loadingId) {
        notif.removeNotification(loadingId);
        loadingId = null;
      }

      if (installedOk) {
        verifiedExecModes.add(preferred);
        notif.addNotification({
          type: 'success',
          title: 'Git Setup',
          source: 'Git',
          message:
            preferred === 'proot'
              ? 'Git installed successfully in Alpine Linux!'
              : 'Git installed successfully in native terminal!',
        });
        return preferred;
      }

      verifiedExecModes.delete(preferred);
      const modeLabel = preferred === 'proot' ? 'Alpine Linux' : 'native';
      notif.addNotification({
        type: 'error',
        title: 'Git Setup Failed',
        source: 'Git',
        message: `Could not install Git in ${modeLabel} terminal. Check the "Git Setup" Output channel or run setup in Terminal.`,
      });
      throw new Error(`Git is not installed in ${modeLabel} terminal`);
    } catch (e) {
      if (loadingId) {
        notif.removeNotification(loadingId);
        loadingId = null;
      }
      throw e;
    } finally {
      installPromises.delete(preferred);
    }
  })();

  installPromises.set(preferred, promise);
  return promise;
}
