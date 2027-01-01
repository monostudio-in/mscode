// packages/app/tests/debugRuntimeFixes.test.ts
import { describe, expect, test } from 'bun:test';
import {
  bindDebugStore,
  BreakpointManager,
  debugPathsEqual,
  debugSessionManager,
  DebugSessionManager,
  useDebugStore,
  type DapMessage,
  type DapRequest,
  type InlineDebugAdapter,
} from '@/core/debug';
import { isWorkspaceLaunchFilePath } from '@/features/debug/launchConfigSync';
import { revealDebugLocation } from '@/features/debug/revealDebugLocation';
import { bindDebugLifecycleSync } from '@/features/debug/debugLifecycleSync';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useTabStore } from '@/store/tabStore';
import { useStatusBarStore } from '@/features/statusbar/store/statusBarStore';

function createStepRaceAdapter(): InlineDebugAdapter {
  const listeners = new Set<(msg: DapMessage) => void>();
  let seq = 1;
  let stepCount = 0;

  const send = (msg: DapMessage) => {
    for (const l of listeners) l(msg);
  };

  const respond = (req: DapRequest, body?: Record<string, unknown>) => {
    send({
      seq: seq++,
      type: 'response',
      request_seq: req.seq,
      command: req.command,
      success: true,
      body,
    });
  };

  const emit = (event: string, body?: Record<string, unknown>) => {
    send({
      seq: seq++,
      type: 'event',
      event,
      body,
    });
  };

  return {
    onDidSendMessage(listener) {
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
    handleMessage(message) {
      if (message.type !== 'request') return;
      const req = message as DapRequest;

      switch (req.command) {
        case 'initialize':
          respond(req, { supportsConfigurationDoneRequest: true });
          setTimeout(() => emit('initialized'), 0);
          break;
        case 'setBreakpoints':
          respond(req, { breakpoints: [{ id: 1, verified: true, line: 5 }] });
          break;
        case 'setExceptionBreakpoints':
        case 'configurationDone':
          respond(req, {});
          break;
        case 'launch':
          respond(req, {});
          setTimeout(() => emit('stopped', { reason: 'breakpoint', threadId: 7 }), 5);
          break;
        case 'threads':
          // Return empty threads to verify fallback thread guarantee
          respond(req, { threads: [] });
          break;
        case 'stackTrace':
          respond(req, {
            stackFrames: [
              {
                id: 100 + stepCount,
                name: 'runStep',
                source: { name: 'app.js', path: '/sdcard/proj/app.js' },
                line: 5 + stepCount,
                column: 1,
              },
            ],
            totalFrames: 1,
          });
          break;
        case 'scopes':
          // Intentionally reuse constant variablesReference (500) across steps
          respond(req, {
            scopes: [{ name: 'Locals', variablesReference: 500, expensive: false }],
          });
          break;
        case 'variables':
          respond(req, {
            variables: [{ name: 'step', value: String(stepCount), variablesReference: 0 }],
          });
          break;
        case 'next':
          stepCount++;
          // Emit stopped synchronously BEFORE responding to `next` (common Node/DAP race)
          emit('stopped', { reason: 'step', threadId: 7 });
          setTimeout(() => respond(req, {}), 5);
          break;
        case 'disconnect':
        case 'terminate':
          respond(req, {});
          emit('terminated', {});
          break;
        default:
          respond(req, {});
          break;
      }
    },
    dispose() {},
  };
}

describe('Runtime DAP & Debugger UI regression fixes', () => {
  test('debugPathsEqual equates Android/proot/URI path aliases and preserves __global__ breakpoints on workspace set', () => {
    expect(debugPathsEqual('/storage/emulated/0/proj/app.js', '/sdcard/proj/app.js')).toBe(true);
    expect(debugPathsEqual('file:///storage/emulated/0/proj/app.js', '/sdcard/proj/app.js')).toBe(true);
    expect(debugPathsEqual('/storage/self/primary/proj/app.js', '/sdcard/proj/app.js')).toBe(true);
    expect(debugPathsEqual('ms-storage://projects/demo/index.js', '/root/projects/demo/index.js')).toBe(true);
    expect(
      debugPathsEqual(
        'ms-storage://projects/demo/index.js',
        '/data/user/0/com.editor.monostudio/files/projects/demo/index.js',
      ),
    ).toBe(true);
    expect(
      debugPathsEqual(
        '/root/projects/demo/index.js',
        '/data/user/0/com.editor.monostudio/files/projects/demo/index.js',
      ),
    ).toBe(true);
    expect(debugPathsEqual('/sdcard/proj/a.js', '/sdcard/proj/b.js')).toBe(false);

    const mgr = new BreakpointManager();
    mgr.toggleSourceBreakpoint('/storage/emulated/0/proj/app.js', 12);
    expect(mgr.getSourceBreakpoints('/sdcard/proj/app.js')).toHaveLength(1);

    mgr.setWorkspace('/sdcard/proj');
    const afterWs = mgr.getSourceBreakpoints('/sdcard/proj/app.js');
    expect(afterWs).toHaveLength(1);
    expect(afterWs[0]?.line).toBe(12);
  });

  test('isWorkspaceLaunchFilePath matches .mscode and .vscode launch files across Android path aliases', () => {
    expect(isWorkspaceLaunchFilePath('/sdcard/proj/.mscode/launch.json', '/storage/emulated/0/proj')).toBe(true);
    expect(isWorkspaceLaunchFilePath('/storage/emulated/0/proj/.vscode/launch.json', '/sdcard/proj')).toBe(true);
    expect(isWorkspaceLaunchFilePath('/sdcard/proj/.mscode', '/sdcard/proj')).toBe(true);
    expect(isWorkspaceLaunchFilePath('/sdcard/proj/.vscode', '/sdcard/proj')).toBe(true);
    expect(isWorkspaceLaunchFilePath('/sdcard/proj/src/launch.json', '/sdcard/proj')).toBe(false);
    expect(isWorkspaceLaunchFilePath('/sdcard/proj/package.json', '/sdcard/proj')).toBe(false);
    expect(isWorkspaceLaunchFilePath('', '/sdcard/proj')).toBe(false);
    expect(isWorkspaceLaunchFilePath(null, '/sdcard/proj')).toBe(false);
  });

  test('revealDebugLocation waits for newly opened tab editor mount and reveals execution position', async () => {
    useTabStore.getState().clearTabs();
    const targetPath = '/sdcard/proj/reveal-test.ts';
    const calls: string[] = [];
    const fakeEditor = {
      revealLineInCenter: (line: number) => calls.push(`reveal:${line}`),
      setPosition: (pos: { lineNumber: number; column: number }) =>
        calls.push(`pos:${pos.lineNumber}:${pos.column}`),
      focus: () => calls.push('focus'),
    } as unknown as Parameters<ReturnType<typeof useActiveEditorStore.getState>['registerEditor']>[1];

    const revealPromise = revealDebugLocation({ path: targetPath, name: 'reveal-test.ts' }, 14, 3);
    setTimeout(() => {
      useActiveEditorStore.getState().registerEditor(targetPath, fakeEditor);
    }, 25);

    await revealPromise;
    expect(calls).toEqual(['reveal:14', 'pos:14:3', 'focus']);

    useActiveEditorStore.getState().unregisterEditor(targetPath, fakeEditor);
    useTabStore.getState().clearTabs();
  });

  test('bindDebugLifecycleSync does not recurse on setPhoneSheetSnap when stopping with debug.mobile.sheet=always and keeps stack/scopes/reveal working', async () => {
    bindDebugStore();
    const prevSettings = useSettingsStore.getState().settings;
    useSettingsStore.setState({
      settings: {
        ...prevSettings,
        'debug.mobile.sheet': 'always',
        'debug.openDebug': 'openOnDebugBreak',
      },
    });
    useDebugStore.setState({ phoneSheetSnap: 'closed', isPanelMinimized: false });

    const unbind = bindDebugLifecycleSync(debugSessionManager, { loadInitialLaunchConfigs: false });
    const revealed: number[] = [];
    debugSessionManager.setHostHooks({
      revealLocation: async (_source, line) => {
        revealed.push(line);
      },
    });

    const adapter = createStepRaceAdapter();
    const unregFactory = debugSessionManager.registerDebugAdapterDescriptorFactory('node-sheet-loop-test', {
      createDebugAdapterDescriptor: () => ({
        type: 'inline',
        implementation: adapter,
      }),
    });

    try {
      const started = await debugSessionManager.startDebugging('/sdcard/proj', {
        name: 'Sheet Loop Test',
        type: 'node-sheet-loop-test',
        request: 'launch',
        program: '/sdcard/proj/app.js',
      });
      expect(started).toBe(true);

      await new Promise((r) => setTimeout(r, 50));

      // Pause must open the sheet without RangeError AND populate stack, scopes, and revealLocation
      const state = useDebugStore.getState();
      expect(state.debugState).toBe('stopped');
      expect(state.phoneSheetSnap).toBe('half');
      expect(state.activeStackItem?.frame?.line).toBe(5);
      expect(state.activeScopes).toHaveLength(1);
      expect(revealed).toEqual([5]);

      // Subsequent sheet tab switches, close, and breakpoint toggles while stopped must not trigger RangeError
      useDebugStore.getState().setPhoneSheetTab('callstack');
      expect(useDebugStore.getState().phoneSheetTab).toBe('callstack');
      useDebugStore.getState().closePanel();
      expect(useDebugStore.getState().phoneSheetSnap).toBe('closed');
      debugSessionManager.breakpoints.toggleSourceBreakpoint('/sdcard/proj/app.js', 9);
      debugSessionManager.breakpoints.toggleSourceBreakpoint('/sdcard/proj/app.js', 9);
      expect(useDebugStore.getState().phoneSheetSnap).toBe('closed');
    } finally {
      await debugSessionManager.stopAll();
      unregFactory();
      unbind();
      useSettingsStore.setState({ settings: prevSettings });
      useStatusBarStore.getState().removeItem('debug.status');
    }
  });

  test('stepOver does not overwrite stopped state back to running when stopped event arrives before response, and updates threads/stack/scopes', async () => {
    const manager = new DebugSessionManager();
    manager.setHostHooks({
      revealLocation: async () => {
        throw new Error('simulated revealLocation delay/failure');
      },
    });

    const adapter = createStepRaceAdapter();
    manager.registerDebugAdapterDescriptorFactory('node-race-test', {
      createDebugAdapterDescriptor: () => ({
        type: 'inline',
        implementation: adapter,
      }),
    });

    const started = await manager.startDebugging('/sdcard/proj', {
      name: 'Race Test',
      type: 'node-race-test',
      request: 'launch',
      program: '/sdcard/proj/app.js',
    });
    expect(started).toBe(true);

    // Wait for initial stop
    await new Promise((r) => setTimeout(r, 40));
    const session = manager.getActiveSession()!;
    expect(session).toBeTruthy();
    expect(session.state).toBe('stopped');
    // Fallback thread ensured even when `threads` returned []
    expect(session.threads.length).toBe(1);
    expect(session.threads[0]?.id).toBe(7);
    expect(manager.getCachedStackTrace(session.id, 7).frames).toHaveLength(1);
    expect(manager.getActiveScopes()).toHaveLength(1);
    const initialScopesVer = manager.getScopesVersion();

    // Perform stepOver where adapter emits `stopped` before `next` response resolves
    await session.stepOver(7);
    await new Promise((r) => setTimeout(r, 40));

    expect(session.state).toBe('stopped');
    expect(manager.getActiveStackItem()?.frame?.line).toBe(6);
    expect(manager.getActiveScopes()).toHaveLength(1);
    expect(manager.getScopesVersion()).toBeGreaterThan(initialScopesVer);

    await manager.stopAll();
  });

  test('statusBarStore.updateItem is a referential no-op on identical patches and PhoneDebugSheet supports breakpoints tab safely', () => {
    const fn = () => {};
    useStatusBarStore.getState().registerItem({
      id: 'test.debug.item',
      alignment: 'left',
      priority: 1,
      label: 'Test',
      onClick: fn,
    });
    const refBefore = useStatusBarStore.getState().items;
    useStatusBarStore.getState().updateItem('test.debug.item', {
      label: 'Test',
      onClick: fn,
    });
    expect(useStatusBarStore.getState().items).toBe(refBefore);
    useStatusBarStore.getState().removeItem('test.debug.item');

    let listenerCalls = 0;
    const unsub = useDebugStore.subscribe(() => {
      listenerCalls++;
    });

    useDebugStore.setState({
      inDebugMode: true,
      phoneSheetSnap: 'half',
      isPanelMinimized: false,
      phoneSheetTab: 'variables',
    });
    listenerCalls = 0;

    useDebugStore.getState().setPhoneSheetTab('breakpoints');
    expect(useDebugStore.getState().phoneSheetTab).toBe('breakpoints');
    expect(listenerCalls).toBe(1);

    // Repeating same tab should be a strict no-op
    useDebugStore.getState().setPhoneSheetTab('breakpoints');
    expect(listenerCalls).toBe(1);

    useDebugStore.getState().setPhoneSheetTab('callstack');
    expect(useDebugStore.getState().phoneSheetTab).toBe('callstack');
    unsub();
  });
});
