// packages/app/tests/debugStartFlow.test.ts
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, test } from 'bun:test';

import {
  AdapterTrustManager,
  ConfigurationManager,
  DebugSessionManager,
  selectBestDefaultLaunchConfig,
  useDebugStore,
  type DapMessage,
  type DapRequest,
  type InlineDebugAdapter,
} from '@/core/debug';
import {
  clearWorkspaceTrust,
  isWorkspaceTrusted,
  setWorkspaceTrusted,
} from '@/core/security/workspaceTrustStore';
import { useTabStore } from '@/store/tabStore';
import {
  computeDebugLauncherHeaderState,
  DebugLauncherHeader,
} from '@/features/debug/components/DebugLauncherHeader';
import { DebugOverlays } from '@/features/debug/components/DebugOverlays';

function createInlineMock(options?: { triggerRunInTerminal?: boolean }): InlineDebugAdapter {
  const listeners = new Set<(msg: DapMessage) => void>();
  let seq = 1;
  const send = (msg: DapMessage) => {
    for (const l of listeners) l(msg);
  };
  return {
    handleMessage(message) {
      if (message.type !== 'request') return;
      const req = message as DapRequest;
      if (req.command === 'initialize') {
        send({
          seq: seq++,
          type: 'response',
          request_seq: req.seq,
          command: 'initialize',
          success: true,
          body: { supportsConfigurationDoneRequest: true },
        });
        setTimeout(() => send({ seq: seq++, type: 'event', event: 'initialized' }), 0);
        return;
      }
      if (req.command === 'launch') {
        send({
          seq: seq++,
          type: 'response',
          request_seq: req.seq,
          command: 'launch',
          success: true,
        });
        if (options?.triggerRunInTerminal) {
          send({
            seq: seq++,
            type: 'request',
            command: 'runInTerminal',
            arguments: {
              kind: 'integrated',
              title: 'Run Program',
              cwd: '/workspace/app',
              args: ['node', 'index.js'],
            },
          });
        }
        return;
      }
      send({
        seq: seq++,
        type: 'response',
        request_seq: req.seq,
        command: req.command,
        success: true,
        body: {},
      });
    },
    onDidSendMessage(listener) {
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
  };
}

describe('Debug Start Flow — strict variables, adapter trust, UI states, and starter configs', () => {
  beforeEach(() => {
    clearWorkspaceTrust();
    useDebugStore.setState({
      inDebugMode: false,
      debugState: 'inactive',
      sessions: [],
      activeSessionId: null,
      launchConfigurations: [],
      launchCompounds: [],
      launchInputs: [],
      selectedConfigName: '',
      selectedConfigIsExplicit: false,
      pendingConfirm: null,
    });
    useTabStore.getState().clearTabs();
  });

  // Test 1: ${file} with no active editor -> fail fast before adapter confirm/spawn
  test('fails fast when ${file} is used without an active code editor', async () => {
    const mgr = new DebugSessionManager();
    const events: string[] = [];
    const notifications: Array<{ level: string; title: string; message: string }> = [];

    mgr.configurations.registerContributedDebugger({
      extensionId: 'thirdparty.node-custom',
      type: 'node',
      label: 'Node',
      runtime: 'node',
      program: 'ms-storage://extensions/thirdparty.node-custom/adapter.mjs',
    });

    mgr.setHostHooks({
      getVariableContext: (ws) => ({
        workspaceFolder: ws,
        activeFile: undefined,
      }),
      confirmCommand: async (req) => {
        events.push(`confirm:${req.command}`);
        return true;
      },
      ensureAdapterRuntime: async () => {
        events.push('ensureRuntime');
      },
      notify: (level, title, message) => {
        notifications.push({ level, title, message });
      },
    });

    const started = await mgr.startDebugging('/workspace/app', {
      type: 'node',
      request: 'launch',
      name: 'Launch Program',
      program: '${file}',
    });

    expect(started).toBe(false);
    expect(events).toEqual([]);
    expect(notifications.some((n) => n.level === 'error' && n.message.includes('${file}'))).toBe(true);
    expect(
      mgr.repl
        .getEntries()
        .some((e) => e.kind === 'error' && e.text.includes('Cannot start:') && e.text.includes('${file}')),
    ).toBe(true);
  });

  // Test 2: ${file} when active tab is non-code (e.g. settings tab)
  test('treats non-code active tab (e.g. settings) as no active code editor for ${file}', async () => {
    const mgr = new DebugSessionManager();
    const confirmCalls: string[] = [];
    const notifications: Array<{ level: string; message: string }> = [];

    useTabStore.getState().addTab({ id: 'tab-settings', type: 'settings', title: 'Settings' });

    mgr.registerDebugAdapterDescriptorFactory(
      'node',
      {
        createDebugAdapterDescriptor: () => ({
          type: 'executable',
          command: 'node',
          args: ['/extensions/custom/adapter.mjs'],
        }),
      },
      'custom.ext',
    );

    mgr.setHostHooks({
      getVariableContext: (ws) => {
        const { tabs, activeTabId } = useTabStore.getState();
        const activeTab = tabs.find((t) => t.id === activeTabId);
        return {
          workspaceFolder: ws,
          activeFile: activeTab?.type === 'code' ? activeTab.filePath : undefined,
        };
      },
      confirmCommand: async (req) => {
        confirmCalls.push(req.command);
        return true;
      },
      notify: (level, _title, message) => {
        notifications.push({ level, message });
      },
    });

    const started = await mgr.startDebugging('/workspace/app', {
      type: 'node',
      request: 'launch',
      name: 'Launch Program',
      program: '${file}',
    });

    expect(started).toBe(false);
    expect(confirmCalls).toEqual([]);
    expect(notifications[0]?.message).toContain('Please open an editor');
  });

  // Test 3: ${workspaceFolder} with no workspace -> open folder error
  test('fails fast when ${workspaceFolder} is used with no workspace folder open', async () => {
    const mgr = new DebugSessionManager();
    const notifications: Array<{ level: string; message: string }> = [];

    mgr.setHostHooks({
      getVariableContext: () => ({
        workspaceFolder: undefined,
        activeFile: '/tmp/foo.js',
      }),
      notify: (level, _title, message) => {
        notifications.push({ level, message });
      },
    });

    const started = await mgr.startDebugging(undefined, {
      type: 'node',
      request: 'launch',
      name: 'Launch Program',
      program: '${workspaceFolder}/index.js',
    });

    expect(started).toBe(false);
    expect(notifications[0]?.message).toBe(
      'Variable ${workspaceFolder} can not be resolved. Please open a folder.',
    );
  });

  // Test 4: ${env:MISSING} -> empty string, no error
  test('resolves missing ${env:MISSING} to empty string without throwing an unresolved error', async () => {
    const cm = new ConfigurationManager();
    const result = await cm.substituteVariablesWithResult(
      {
        type: 'node',
        request: 'launch',
        name: 'Env Test',
        program: '/workspace/index.js',
        env: { TOKEN: '${env:MISSING_ENV_VAR_123}' },
      },
      { workspaceFolder: '/workspace', env: {} },
    );

    expect(result.unresolved).toEqual([]);
    expect(result.cancelled).toBeUndefined();
    expect((result.config.env as Record<string, string>).TOKEN).toBe('');
  });

  // Test 5: ${input:x} cancelled -> cancels start cleanly
  test('cancels launch cleanly when ${input:x} prompt returns undefined', async () => {
    const mgr = new DebugSessionManager();
    let confirmCalled = false;
    const notifications: string[] = [];

    mgr.registerDebugAdapterDescriptorFactory(
      'node',
      {
        createDebugAdapterDescriptor: () => ({
          type: 'inline',
          implementation: createInlineMock(),
        }),
      },
      'custom.ext',
    );

    mgr.setHostHooks({
      getVariableContext: (ws) => ({
        workspaceFolder: ws,
        activeFile: '/workspace/index.js',
        inputs: [{ id: 'targetArg', type: 'promptString', description: 'Arg?' }],
        promptInput: async () => undefined,
      }),
      confirmCommand: async () => {
        confirmCalled = true;
        return true;
      },
      notify: (_level, _t, msg) => notifications.push(msg),
    });

    const started = await mgr.startDebugging('/workspace', {
      type: 'node',
      request: 'launch',
      name: 'Input Launch',
      program: '${input:targetArg}',
    });

    expect(started).toBe(false);
    expect(confirmCalled).toBe(false);
    expect(notifications).toEqual([]);
  });

  // Test 6: launch.json[0] uses ${file} while another concrete config exists -> prefers concrete if not explicitly chosen; errors if all use ${file}
  test('selectBestDefaultLaunchConfig skips file-dependent default config when a concrete config exists, and falls back when all require active file', () => {
    const mixedConfigs = [
      { type: 'node', request: 'launch', name: 'Launch Current File', program: '${file}' },
      { type: 'node', request: 'launch', name: 'Launch Server', program: '${workspaceFolder}/server.js' },
    ];
    expect(
      selectBestDefaultLaunchConfig(mixedConfigs, 'Launch Current File', false, false)?.name,
    ).toBe('Launch Server');
    // Explicit user choice is respected (and will fail fast with variable error)
    expect(
      selectBestDefaultLaunchConfig(mixedConfigs, 'Launch Current File', false, true)?.name,
    ).toBe('Launch Current File');

    const onlyFileConfigs = [
      { type: 'node', request: 'launch', name: 'Launch Current File', program: '${file}' },
    ];
    expect(
      selectBestDefaultLaunchConfig(onlyFileConfigs, 'Launch Current File', false, false)?.name,
    ).toBe('Launch Current File');
  });

  // Test 7: Built-in adapter inside extension directory -> confirmCommand NOT called
  test('skips confirmCommand for built-in language-support.* adapter inside extension directory', async () => {
    const mgr = new DebugSessionManager();
    const confirmCalls: string[] = [];
    let ensureCalled = false;

    mgr.configurations.registerContributedDebugger({
      extensionId: 'language-support.typescript',
      type: 'node',
      label: 'Node Debug',
      runtime: 'node',
      program: 'ms-storage://extensions/language-support.typescript/adapters/mono-node-debug.mjs',
    });

    mgr.setHostHooks({
      getExtensionTrustMetadata: () => ({
        isBuiltIn: true,
        extensionDir: '/root/extensions/language-support.typescript',
      }),
      confirmCommand: async (req) => {
        confirmCalls.push(req.command);
        return true;
      },
      ensureAdapterRuntime: async () => {
        ensureCalled = true;
        throw new Error('stop after ensure');
      },
    });

    await mgr.startDebugging('/workspace/app', {
      type: 'node',
      request: 'launch',
      name: 'Launch Server',
      program: '/workspace/app/server.js',
    });

    expect(confirmCalls).toEqual([]);
    expect(ensureCalled).toBe(true);
  });

  // Test 8: Third-party adapter first launch prompts; Always allow persists trust so subsequent launches skip prompt
  test('prompts on third-party adapter first launch and skips subsequent prompts after Always allow', async () => {
    const mgr = new DebugSessionManager();
    let confirmCount = 0;

    mgr.registerDebugAdapterDescriptorFactory(
      'custom-dbg',
      {
        createDebugAdapterDescriptor: () => ({
          type: 'executable',
          command: 'python3',
          args: ['/root/extensions/thirdparty.pydbg/adapter.py'],
          options: { cwd: '/workspace/app' },
        }),
      },
      'thirdparty.pydbg',
    );

    mgr.setHostHooks({
      getExtensionTrustMetadata: () => ({
        isBuiltIn: false,
        extensionDir: '/root/extensions/thirdparty.pydbg',
        version: '1.2.0',
      }),
      confirmCommand: async (req) => {
        confirmCount++;
        expect(req.configName).toBe('Python App');
        expect(req.resolvedProgram).toBe('/workspace/app/main.py');
        expect(req.extensionId).toBe('thirdparty.pydbg');
        expect(req.extensionVersion).toBe('1.2.0');
        expect(req.canAlwaysAllow).toBe(true);
        return { allowed: true, alwaysAllowForExtension: true };
      },
      ensureAdapterRuntime: async () => ({
        type: 'inline',
        implementation: createInlineMock(),
      }),
    });

    const started1 = await mgr.startDebugging('/workspace/app', {
      type: 'custom-dbg',
      request: 'launch',
      name: 'Python App',
      program: '/workspace/app/main.py',
    });
    expect(started1).toBe(true);
    expect(confirmCount).toBe(1);
    await mgr.stopAll();

    const started2 = await mgr.startDebugging('/workspace/app', {
      type: 'custom-dbg',
      request: 'launch',
      name: 'Python App',
      program: '/workspace/app/main.py',
    });
    expect(started2).toBe(true);
    expect(confirmCount).toBe(1);
    await mgr.stopAll();
  });

  // Test 9: Adapter command hash change prompts again
  test('re-prompts when adapter command, args, cwd-out-of-root, or extension version changes', async () => {
    const mgr = new DebugSessionManager();
    let version = '1.0.0';
    let adapterArg = '/root/extensions/thirdparty.pydbg/v1.py';
    let confirmCount = 0;

    mgr.registerDebugAdapterDescriptorFactory(
      'custom-dbg',
      {
        createDebugAdapterDescriptor: () => ({
          type: 'executable',
          command: 'python3',
          args: [adapterArg],
          options: { cwd: '/outside/root' },
        }),
      },
      'thirdparty.pydbg',
    );

    mgr.setHostHooks({
      getExtensionTrustMetadata: () => ({
        isBuiltIn: false,
        extensionDir: '/root/extensions/thirdparty.pydbg',
        version,
      }),
      confirmCommand: async () => {
        confirmCount++;
        return { allowed: true, alwaysAllowForExtension: true };
      },
      ensureAdapterRuntime: async () => ({
        type: 'inline',
        implementation: createInlineMock(),
      }),
    });

    await mgr.startDebugging('/workspace/app', {
      type: 'custom-dbg',
      request: 'launch',
      name: 'Run',
      program: '/workspace/app/a.py',
    });
    await mgr.stopAll();
    expect(confirmCount).toBe(1);

    version = '1.1.0';
    adapterArg = '/root/extensions/thirdparty.pydbg/v2.py';
    await mgr.startDebugging('/workspace/app', {
      type: 'custom-dbg',
      request: 'launch',
      name: 'Run',
      program: '/workspace/app/a.py',
    });
    await mgr.stopAll();
    expect(confirmCount).toBe(2);
  });

  // Test 10: confirmAdapterLaunch: 'always' -> prompts even for built-in/trusted adapters
  test('prompts even for built-in adapters when debug.confirmAdapterLaunch is always', async () => {
    const mgr = new DebugSessionManager();
    let confirmCount = 0;

    mgr.configurations.registerContributedDebugger({
      extensionId: 'language-support.typescript',
      type: 'node',
      label: 'Node Debug',
      runtime: 'node',
      program: 'ms-storage://extensions/language-support.typescript/adapters/mono-node-debug.mjs',
    });

    mgr.setHostHooks({
      getConfirmAdapterLaunchPolicy: () => 'always',
      getExtensionTrustMetadata: () => ({
        isBuiltIn: true,
        extensionDir: '/root/extensions/language-support.typescript',
      }),
      confirmCommand: async (req) => {
        confirmCount++;
        expect(req.canAlwaysAllow).toBe(false);
        return { allowed: true };
      },
      ensureAdapterRuntime: async () => ({
        type: 'inline',
        implementation: createInlineMock(),
      }),
    });

    const started = await mgr.startDebugging('/workspace/app', {
      type: 'node',
      request: 'launch',
      name: 'Launch App',
      program: '/workspace/app/app.js',
    });
    expect(started).toBe(true);
    expect(confirmCount).toBe(1);
    await mgr.stopAll();
  });

  // Test 11: Cancel clears pendingConfirm and starts no session
  test('cancelling confirm dialog clears pendingConfirm and leaves zero active sessions', async () => {
    const reqPromise = useDebugStore.getState().requestCommandConfirm({
      title: 'Start "App" (node) debugger',
      command: 'node /ext/adapter.mjs',
      reason: 'adapter',
      configName: 'App',
      debugType: 'node',
      resolvedProgram: '/ws/app.js',
      extensionId: 'thirdparty.ext',
      canAlwaysAllow: true,
    });

    expect(useDebugStore.getState().pendingConfirm).not.toBeNull();
    useDebugStore.getState().resolveCommandConfirm({ allowed: false });

    const res = await reqPromise;
    expect(res.allowed).toBe(false);
    expect(useDebugStore.getState().pendingConfirm).toBeNull();
    expect(useDebugStore.getState().sessions.length).toBe(0);

    // Ensure AdapterTrustManager does not store trust on cancel
    const trust = new AdapterTrustManager(false);
    expect(trust.isExtensionTrusted('thirdparty.ext', 'hash')).toBe(false);
    expect(isWorkspaceTrusted('/ws')).toBe(true);
    setWorkspaceTrusted('/ws', false);
    expect(isWorkspaceTrusted('/ws')).toBe(false);
    void DebugOverlays;
  });

  // Test 12: runInTerminal reverse request skips prompt for trusted adapter, prompts for untrusted adapter
  test('runInTerminal skips prompt for trusted built-in adapter and prompts for untrusted inline adapter', async () => {
    // 1) Built-in trusted inline adapter -> NO runInTerminal prompt
    const trustedMgr = new DebugSessionManager();
    const trustedPrompts: string[] = [];
    const terminalCalls: string[] = [];

    trustedMgr.registerDebugAdapterDescriptorFactory(
      'trusted-node',
      {
        createDebugAdapterDescriptor: () => ({
          type: 'inline',
          implementation: createInlineMock({ triggerRunInTerminal: true }),
        }),
      },
      'language-support.typescript',
    );
    trustedMgr.setHostHooks({
      getExtensionTrustMetadata: () => ({ isBuiltIn: true }),
      confirmCommand: async (req) => {
        trustedPrompts.push(`${req.reason}:${req.command}`);
        return true;
      },
      runInTerminal: async (args) => {
        terminalCalls.push((args.args || []).join(' '));
        return { processId: 100 };
      },
    });

    await trustedMgr.startDebugging('/workspace/app', {
      type: 'trusted-node',
      request: 'launch',
      name: 'Trusted Inline',
      program: '/workspace/app/index.js',
    });
    await new Promise((r) => setTimeout(r, 40));
    expect(trustedPrompts).toEqual([]);
    expect(terminalCalls).toEqual(['node index.js']);
    await trustedMgr.stopAll();

    // 2) Untrusted third-party inline adapter -> prompts for runInTerminal
    const untrustedMgr = new DebugSessionManager();
    const untrustedPrompts: string[] = [];
    const untrustedTerminalCalls: string[] = [];

    untrustedMgr.registerDebugAdapterDescriptorFactory(
      'custom-inline',
      {
        createDebugAdapterDescriptor: () => ({
          type: 'inline',
          implementation: createInlineMock({ triggerRunInTerminal: true }),
        }),
      },
      'thirdparty.untrusted',
    );
    untrustedMgr.setHostHooks({
      getExtensionTrustMetadata: () => ({ isBuiltIn: false }),
      confirmCommand: async (req) => {
        untrustedPrompts.push(`${req.reason}:${req.command}`);
        return true;
      },
      runInTerminal: async (args) => {
        untrustedTerminalCalls.push((args.args || []).join(' '));
        return { processId: 200 };
      },
    });

    await untrustedMgr.startDebugging('/workspace/app', {
      type: 'custom-inline',
      request: 'launch',
      name: 'Untrusted Inline',
      program: '/workspace/app/index.js',
    });
    await new Promise((r) => setTimeout(r, 40));
    expect(untrustedPrompts).toEqual(['runInTerminal:node index.js']);
    expect(untrustedTerminalCalls).toEqual(['node index.js']);
    await untrustedMgr.stopAll();
  });

  // Test 13: Run view with no launch.json and no active code file -> button disabled + hint + dropdown marker
  test('DebugLauncherHeader disables Run and Debug button without active code file and marks file-dependent configs', () => {
    // 1) Initial SSR markup checks default disabled button + open-file hint
    const htmlNoFile = renderToStaticMarkup(React.createElement(DebugLauncherHeader));
    expect(htmlNoFile).toContain('disabled=""');
    expect(htmlNoFile).toContain('Open a file to debug the active file');

    // 2) View model with no active code file vs active code file vs launch.json with ${file}
    const vmNoFile = computeDebugLauncherHeaderState({
      tabs: [{ id: 'settings', type: 'settings', title: 'Settings' }],
      activeTabId: 'settings',
      launchConfigurations: [],
      launchCompounds: [],
      selectedConfigName: '',
      selectedConfigIsExplicit: false,
    });
    expect(vmNoFile.isZeroConfigDisabled).toBe(true);
    expect(vmNoFile.zeroConfigHelperText).toContain('Open a file');

    const vmWithFile = computeDebugLauncherHeaderState({
      tabs: [{ id: '/ws/app.js', type: 'code', title: 'app.js', filePath: '/ws/app.js' }],
      activeTabId: '/ws/app.js',
      launchConfigurations: [],
      launchCompounds: [],
      selectedConfigName: '',
      selectedConfigIsExplicit: false,
    });
    expect(vmWithFile.isZeroConfigDisabled).toBe(false);
    expect(vmWithFile.zeroConfigHelperText).toContain('Debug the active file');

    const vmWithConfigs = computeDebugLauncherHeaderState({
      tabs: [],
      activeTabId: null,
      launchConfigurations: [
        { type: 'node', request: 'launch', name: 'Launch Current File', program: '${file}' },
        { type: 'node', request: 'launch', name: 'Launch Program', program: '${workspaceFolder}/index.js' },
      ],
      launchCompounds: [],
      selectedConfigName: 'Launch Current File',
      selectedConfigIsExplicit: false,
    });
    expect(vmWithConfigs.options[0]?.label).toContain('needs open file');
    expect(vmWithConfigs.selectedValue).toBe('Launch Program');
  });

  // Test 14: buildStarterLaunchJson generates Launch Current File + concrete entry
  test('buildStarterLaunchJson outputs Launch Current File (${file}) and concrete Launch Program when entry point is detected', () => {
    const cm = new ConfigurationManager();
    const json = cm.buildStarterLaunchJson([], 'index.js');
    const parsed = JSON.parse(json) as {
      version: string;
      configurations: Array<{ name: string; program: string }>;
    };

    expect(parsed.version).toBe('0.2.0');
    expect(parsed.configurations).toHaveLength(2);
    expect(parsed.configurations[0]).toMatchObject({
      name: 'Launch Current File',
      program: '${file}',
    });
    expect(parsed.configurations[1]).toMatchObject({
      name: 'Launch Program',
      program: '${workspaceFolder}/index.js',
    });
  });
});
