import { describe, expect, test, beforeEach, mock } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

mock.module('virtual:optional-builtin-extensions', () => ({
  OPTIONAL_TS_BUILTIN: null,
  OPTIONAL_HTML_CSS_BUILTIN: null,
  OPTIONAL_CPP_BUILTIN: null,
}));
mock.module('virtual:ts-lsp-libs', () => ({
  TS_LSP_LIBS: {},
  default: {},
}));

import {
  normalizeBrowserInput,
  matchesHtmlPreviewExtension,
  getSecurityBadgeState,
  getServerRootUrl,
} from '@/features/browser/utils/urlUtils';
import {
  buildVirtualPreviewHtml,
  registerFileServerProvider,
  resolveLocalFilePreview,
} from '@/features/browser/services/localFileResolver';
import { useBrowserStore } from '@/features/browser/store/browserStore';
import { createBrowserAPI } from '@/core/extensionAPI/modules/window/browserAPI';
import { createTabAPI } from '@/core/extensionAPI/modules/window/tabAPI';
import { tabRegistry } from '@/core/extensionAPI/registry/tabRegistry';
import { useMenuStore } from '@/store/menuStore';
import { settingsRegistry, getDefaultSettings } from '@/features/settings/config/settingsSchema';

import {
  buildPhpBuiltInServerCommand,
  buildPhpInitializationOptions,
  buildPhpLspServerConfig,
  normalizePhpSettings,
} from '../../external/php/src/serverConfig';
import {
  buildApacheForegroundCommand,
  buildMariaDbStartCommand,
  buildMariaDbStopCommand,
  buildStackInstallCommand,
  generateUserSpaceApacheConfig,
  resolveShellReadableDocRoot,
} from '../../external/lamp/src/apacheConfig';
import {
  buildSqlExecCommand,
  detectDestructiveSql,
  exportResultAsCsv,
  exportResultAsJson,
  exportResultAsSqlInserts,
  parseTsvSqlOutput,
} from '../../external/lamp/src/sqlService';
import {
  buildAdminerWrapperPhp,
  buildDbGuiInstallCommand,
  buildDbGuiServerCommand,
  buildDbGuiStopCommand,
  buildDbGuiUrl,
  buildDbGuiWriteConfigCommand,
  buildPhpMyAdminConfigPhp,
  getDbGuiCheckCommand,
  normalizeDbGuiSettings,
} from '../../external/lamp/src/dbGuiManager';

const REPO_ROOT = join(import.meta.dir, '../../..');

describe('Editor Active Line Highlight Style setting', () => {
  test('registers editor.lineHighlightStyle with background and border modes and no forbidden editor names', () => {
    const def = settingsRegistry.find((s) => s.id === 'editor.lineHighlightStyle');
    expect(def).toBeDefined();
    expect(def!.defaultValue).toBe('background');
    expect(def!.enum).toEqual(['background', 'border']);

    const text = `${def!.title} ${def!.description || ''} ${def!.markdownDescription || ''} ${(def!.enumItemLabels || []).join(' ')}`.toLowerCase();
    expect(text).not.toContain('vscode');
    expect(text).not.toContain('vs code');
  });
});

describe('Mono Browser URL normalizer & matchers', () => {
  test('auto-prefixes http for localhost/IP/port and https for domains', () => {
    expect(normalizeBrowserInput('localhost:3000')).toBe('http://localhost:3000');
    expect(normalizeBrowserInput('127.0.0.1:8080/index.php')).toBe('http://127.0.0.1:8080/index.php');
    expect(normalizeBrowserInput('example.com/docs')).toBe('https://example.com/docs');
    expect(normalizeBrowserInput('mono://newtab')).toBe('mono://newtab');
    expect(normalizeBrowserInput('php pdo tutorial', { searchEngine: 'duckduckgo' })).toBe(
      'https://duckduckgo.com/?q=php%20pdo%20tutorial',
    );
  });

  test('detects security badge state and server root', () => {
    expect(getSecurityBadgeState('http://127.0.0.1:8080/app')).toBe('local');
    expect(getSecurityBadgeState('https://php.net')).toBe('secure');
    expect(getSecurityBadgeState('http://example.com')).toBe('insecure');
    expect(getSecurityBadgeState('mono://newtab')).toBe('internal');
    expect(getServerRootUrl('http://127.0.0.1:8080/blog/post.php?id=1')).toBe('http://127.0.0.1:8080/');
  });

  test('matches previewable HTML/SVG extensions', () => {
    expect(matchesHtmlPreviewExtension('/project/index.html')).toBe(true);
    expect(matchesHtmlPreviewExtension('/project/logo.svg')).toBe(true);
    expect(matchesHtmlPreviewExtension('/project/app.ts')).toBe(false);
  });
});

describe('Mono Browser store, file resolver, settings & window.browser API', () => {
  beforeEach(() => {
    useBrowserStore.setState({
      tabs: [],
      activeTabId: null,
      bookmarks: [],
      globalHistory: [],
      siteZooms: {},
      overlay: { open: false, opacity: 0.9, x: 16, y: 56, width: 390, height: 560, clickThrough: false },
      devtoolsOpen: false,
    });
  });

  test('manages tabs, history back/forward, bookmarks, zoom clamping, and overlay opacity', () => {
    const store = useBrowserStore.getState();
    const tab = store.newTab({ url: 'http://127.0.0.1:8080/' });
    expect(useBrowserStore.getState().tabs.length).toBe(1);

    useBrowserStore.getState().navigate(tab.id, 'http://127.0.0.1:8080/about');
    let cur = useBrowserStore.getState().tabs[0];
    expect(cur.canGoBack).toBe(true);
    expect(cur.canGoForward).toBe(false);

    useBrowserStore.getState().goBack(tab.id);
    cur = useBrowserStore.getState().tabs[0];
    expect(cur.url).toBe('http://127.0.0.1:8080/');
    expect(cur.canGoForward).toBe(true);

    useBrowserStore.getState().goForward(tab.id);
    expect(useBrowserStore.getState().tabs[0].url).toBe('http://127.0.0.1:8080/about');

    const added = useBrowserStore.getState().toggleBookmark('http://127.0.0.1:8080/', 'Local');
    expect(added).toBe(true);
    expect(useBrowserStore.getState().isBookmarked('http://127.0.0.1:8080/')).toBe(true);

    useBrowserStore.getState().setZoom(tab.id, 999);
    expect(useBrowserStore.getState().tabs[0].zoom).toBe(500);

    useBrowserStore.getState().setOverlay({ open: true, opacity: 0.02 });
    expect(useBrowserStore.getState().overlay.opacity).toBe(0.1);
  });

  test('inlines local CSS & JS assets into virtual HTML preview with bridge script', async () => {
    const files: Record<string, string> = {
      '/ws/index.html': '<!doctype html><html><head><link rel="stylesheet" href="./style.css"></head><body><h1>Hi</h1><script src="./app.js"></script></body></html>',
      '/ws/style.css': 'body { color: red; }',
      '/ws/app.js': 'console.log("ready");',
    };
    const html = await buildVirtualPreviewHtml(
      files['/ws/index.html'],
      '/ws/index.html',
      'nonce_test',
      'tab_1',
      async (p) => files[p] ?? '',
    );
    expect(html).toContain('body { color: red; }');
    expect(html).toContain('console.log("ready");');
    expect(html).toContain('data-mono-bridge="1"');
    expect(html).toContain('"nonce_test"');
  });

  test('prefers registered FileServerProvider in auto mode', async () => {
    const unregister = registerFileServerProvider({
      id: 'test.apache',
      extensionId: 'test',
      priority: 80,
      resolveUrl: (fp, ws) => (ws && fp.startsWith(ws) ? `http://127.0.0.1:8080/${fp.slice(ws.length + 1)}` : null),
    });
    try {
      const resolved = await resolveLocalFilePreview('/ws/index.html', {
        mode: 'auto',
        workspacePath: '/ws',
        nonce: 'n1',
        tabId: 't1',
      });
      expect(resolved.mode).toBe('liveServer');
      expect(resolved.url).toBe('http://127.0.0.1:8080/index.html');
    } finally {
      unregister();
    }
  });

  test('registers Browser settings defaults and exposes window.browser API without breaking previewerAPI', async () => {
    const defaults = getDefaultSettings();
    expect(defaults['browser.enabled']).toBe(true);
    expect(defaults['browser.preview.fileServing']).toBe('auto');
    expect(defaults['browser.overlay.opacity']).toBe(0.9);
    expect(defaults['browser.zoom.default']).toBe(100);

    const winModSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/core/extensionAPI/modules/windowModule.ts'),
      'utf8',
    );
    expect(winModSrc).toContain('createPreviewerAPI(extId)');
    expect(winModSrc).toContain('createBrowserAPI(extId)');

    const api = createBrowserAPI('test.ext').browser;
    const handle = await api.open({ url: 'http://127.0.0.1:5500/', id: 'ext-tab-1' });
    expect(handle.id).toBe('ext-tab-1');
    expect(handle.url).toBe('http://127.0.0.1:5500/');
    handle.navigate('http://127.0.0.1:5500/page');
    expect(handle.url).toBe('http://127.0.0.1:5500/page');
    handle.close();
    expect(api.get('ext-tab-1')).toBeUndefined();
  });
});

describe('PHP Language Server plugin (mscode-php)', () => {
  test('validates manifest.json and LSP server configs for intelephense, phpactor, custom', () => {
    const manifest = JSON.parse(
      readFileSync(join(REPO_ROOT, 'packages/external/php/manifest.json'), 'utf8'),
    );
    expect(manifest.id).toBe('cranonic.mscode-php');
    expect(manifest.activates).toContain('onLanguage:php');
    expect(manifest.contributes.configuration['php.server'].enum).toEqual([
      'intelephense',
      'phpactor',
      'custom',
    ]);

    const intelCfg = buildPhpLspServerConfig(normalizePhpSettings({ 'php.server': 'intelephense' }));
    expect(intelCfg.serverCmd).toBe('intelephense --stdio');
    expect(intelCfg.postInstall).toContain('npm install -g intelephense');
    expect(intelCfg.installPrompt?.title).toContain('PHP');
    expect(intelCfg.installPrompt?.confirmLabel).toBe('Install');

    const actorCfg = buildPhpLspServerConfig(normalizePhpSettings({ 'php.server': 'phpactor' }));
    expect(actorCfg.serverCmd).toContain('phpactor.phar');
    expect(actorCfg.serverCmd).toContain('language-server');
    expect(actorCfg.serverCmd).not.toContain('~/');
    expect(actorCfg.prootPackages).toContain('curl');
    expect(actorCfg.prootPackages).toContain('ca-certificates');
    expect((actorCfg.postInstall || [])[0]).toContain('$HOME/.local/bin/phpactor.phar');
    expect(actorCfg.installPrompt?.title).toContain('PHP');

    const customCfg = buildPhpLspServerConfig(
      normalizePhpSettings({ 'php.server': 'custom', 'php.customServer.command': '/usr/bin/my-php-ls' }),
    );
    expect(customCfg.serverCmd).toContain('/usr/bin/my-php-ls');

    const initOpts = buildPhpInitializationOptions(
      normalizePhpSettings({ 'php.version': '8.3', 'php.completion.insertUseDeclaration': true }),
    );
    expect((initOpts.environment as { phpVersion?: string }).phpVersion).toBe('8.3');
    expect(buildPhpBuiltInServerCommand('php', '/workspace', 8000)).toContain('-S 127.0.0.1:8000');

    const phpMainSrc = readFileSync(join(REPO_ROOT, 'packages/external/php/src/main.ts'), 'utf8');
    expect(phpMainSrc).toContain('lastRegisteredSignature');
    expect(phpMainSrc).toContain("php.startServer");
    expect(phpMainSrc).toContain("php.stopServer");
    expect(phpMainSrc).toContain('withProgress');

    const useLspSyncSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/features/editor/hooks/useLspSync.ts'),
      'utf8',
    );
    expect(useLspSyncSrc).not.toContain("registerItem({\n      id: 'lsp-status'");
    expect(useLspSyncSrc).toContain('ms-lsp-status-changed');
    expect(useLspSyncSrc).toContain('wasDeclined');

    const codeEditorSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/features/editor/CodeEditor.tsx'),
      'utf8',
    );
    expect(codeEditorSrc).toContain("php: 'php'");
    expect(codeEditorSrc).toContain("phtml: 'php'");

    const resolvedOpts = intelCfg.resolveOptions?.({ 'php.version': '8.3' }) as {
      initializationOptions?: { environment?: { phpVersion?: string } };
      intelephense?: { environment?: { phpVersion?: string } };
    } | undefined;
    expect(resolvedOpts?.initializationOptions?.environment?.phpVersion).toBe('8.3');
    expect(resolvedOpts?.intelephense?.environment?.phpVersion).toBe('8.3');
  });
});

describe('SQL & Apache Server plugin (mscode-lamp)', () => {
  test('validates manifest, generates user-space Apache config and low-memory MariaDB start command', () => {
    const manifest = JSON.parse(
      readFileSync(join(REPO_ROOT, 'packages/external/lamp/manifest.json'), 'utf8'),
    );
    expect(manifest.id).toBe('cranonic.mscode-lamp');
    expect(manifest.contributes.configuration['lamp.apache.port'].default).toBe(8080);

    const conf = generateUserSpaceApacheConfig({
      port: 8080,
      documentRoot: '/workspace/public',
      phpIniOverrides: { display_errors: 'On' },
    });
    expect(conf).toContain('Listen 127.0.0.1:8080');
    expect(conf).toContain('DocumentRoot "/workspace/public"');
    expect(conf).toContain('AllowOverride All');
    expect(conf).toContain('RewriteEngine On');
    expect(conf).toContain('Mutex file:');
    expect(conf).toContain('IncludeOptional');
    expect(conf).toContain('SetHandler application/x-httpd-php');

    const fgApache = buildApacheForegroundCommand(conf, ['rewrite', 'headers']);
    expect(fgApache).toContain('modules.conf');
    expect(fgApache).toContain('mpm_prefork_module');
    expect(fgApache).toContain('-DFOREGROUND');
    expect(fgApache).toContain('sed "s|\\$HOME|$HOME|g"');
    expect(fgApache).toContain('sed "s|modules/|$MOD_DIR/|g"');
    expect(fgApache).toContain('User apache');
    expect(fgApache).toContain('/usr/sbin/httpd');
    expect(fgApache).toContain('-t || exit 1');
    expect(fgApache).not.toContain('apache2ctl');

    const lspMgrSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/features/lsp/LspProcessManager.ts'),
      'utf8',
    );
    expect(lspMgrSrc).toContain("basePackages.push('curl')");
    expect(lspMgrSrc).toContain("e?.step !== 'postInstall'");
    expect(lspMgrSrc).toContain('promptUserToInstall');
    expect(lspMgrSrc).toContain('declinedLanguages');

    const termSwitchSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/core/extensionAPI/modules/terminalSwitch.ts'),
      'utf8',
    );
    expect(termSwitchSrc).toContain('options.fallbackOnError === true');

    const tildeMariaCmd = buildMariaDbStartCommand({
      port: 3306,
      dataDir: '~/.mscode/lamp/mysql',
      bindAddress: '127.0.0.1',
      lowMemoryProfile: true,
      foreground: true,
    });
    expect(tildeMariaCmd).toContain('DATA_DIR="$HOME/.mscode/lamp/mysql"');
    expect(tildeMariaCmd).toContain('--datadir="$DATA_DIR"');
    expect(tildeMariaCmd).not.toContain('~/.mscode');
    expect(manifest.contributes.configuration['lamp.mariadb.dataDir'].default).toBe('$HOME/.mscode/lamp/mysql');
    expect(manifest.contributes.configuration['lamp.apache.configPath'].default).toBe('$HOME/.mscode/lamp/apache2.conf');

    const mariaCmd = buildMariaDbStartCommand({
      port: 3306,
      dataDir: '$HOME/.mscode/lamp/mysql',
      bindAddress: '127.0.0.1',
      lowMemoryProfile: true,
      foreground: true,
    });
    expect(mariaCmd).toContain('--innodb-buffer-pool-size=32M');
    expect(mariaCmd).toContain('--performance-schema=OFF');
    expect(mariaCmd).toContain('--innodb-use-native-aio=0');
    expect(mariaCmd).toContain('--skip-name-resolve');
    expect(mariaCmd).toContain('global_priv.MYD');
    expect(mariaCmd).toContain('--user=root');
    expect(mariaCmd).toContain('--no-defaults');
    expect(mariaCmd).toContain('--console');
    expect(mariaCmd).toContain('pkill -x mariadbd');
    expect(mariaCmd).toContain('rm -f "$SOCKET_PATH"');

    // Verify SAF content:// DocumentRoot resolution
    const safTermux = resolveShellReadableDocRoot(
      'content://com.termux.documents/tree/%2Fdata%2Fdata%2Fcom.termux%2Ffiles%2Fhome/document/%2Fdata%2Fdata%2Fcom.termux%2Ffiles%2Fhome%2FCode%2FPROJECT%2Fext%2Flamp',
    );
    expect(safTermux.path).toBe('$HOME/.mscode/lamp/htdocs');
    expect(safTermux.isSafMirror).toBe(true);

    const safPrimary = resolveShellReadableDocRoot(
      'content://com.android.externalstorage.documents/tree/primary%3Awww/document/primary%3Awww%2Fapp',
    );
    expect(safPrimary.path).toBe('/storage/emulated/0/www/app');
    expect(safPrimary.isSafMirror).toBe(false);

    const safApacheConf = generateUserSpaceApacheConfig({
      port: 8080,
      documentRoot: 'content://com.termux.documents/tree/x/document/y',
    });
    expect(safApacheConf).not.toContain('content://');
    expect(safApacheConf).toContain('DocumentRoot "$HOME/.mscode/lamp/htdocs"');

    // Verify generated shell scripts pass strict POSIX sh -n syntax checks
    const stopCmd = buildMariaDbStopCommand();
    for (const script of [fgApache, mariaCmd, stopCmd, buildStackInstallCommand()]) {
      const check = Bun.spawnSync(['sh', '-n'], { stdin: Buffer.from(script, 'utf8') });
      expect(check.exitCode).toBe(0);
    }

    const apkInstall = buildStackInstallCommand();
    expect(apkInstall).not.toContain('php83-json');
    expect(apkInstall).not.toContain('php83-session');
    expect(apkInstall).toContain('PHP_MAJOR_VERSION . PHP_MINOR_VERSION');
    expect(apkInstall).toContain('${PHP_PKG}-${ext}');
    expect(apkInstall).toContain('session');

    const lampMainSrc = readFileSync(join(REPO_ROOT, 'packages/external/lamp/src/main.ts'), 'utf8');
    expect(lampMainSrc).toContain('open-sql-client-for-3306');
    expect(lampMainSrc).toContain('lamp.openSqlClient');

    const stackMgrSrc = readFileSync(join(REPO_ROOT, 'packages/external/lamp/src/stackManager.ts'), 'utf8');
    expect(stackMgrSrc).toContain('withProgress');
    expect(stackMgrSrc).toContain('probeTcpPort');
    expect(stackMgrSrc).toContain('await this.installStack()');

    const sqlClientSrc = readFileSync(join(REPO_ROOT, 'packages/external/lamp/src/SqlClientPage.tsx'), 'utf8');
    expect(sqlClientSrc).toContain('mscode.ui.components');
    expect(sqlClientSrc).toContain('<Select');
    expect(sqlClientSrc).not.toContain('<select');

    const lampSidebarSrc = readFileSync(join(REPO_ROOT, 'packages/external/lamp/src/LampSidebarPanel.tsx'), 'utf8');
    expect(lampSidebarSrc).toContain('mscode.ui.components');
    expect(lampSidebarSrc).toContain('<Button');
    expect(lampSidebarSrc).toContain('<Select');
    expect(lampSidebarSrc).not.toContain('<select');
    expect(lampSidebarSrc).toContain('openDbGuiInMonoBrowser');

    const notifUiSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/ui/components/Notification/NotificationUI.tsx'),
      'utf8',
    );
    expect(notifUiSrc).toContain('ms-notif-expand-toggle');
    expect(notifUiSrc).toContain("'More'");

    const builtinSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/features/extensions/builtin/builtinExtensions.ts'),
      'utf8',
    );
    expect(builtinSrc).toContain("id: 'html-lsp-status'");
    expect(builtinSrc).toContain('html.lspActions');

    const sqliteCmd = buildSqlExecCommand(
      { id: 'sq', name: 'SQLite', engine: 'sqlite', filePath: './db.sqlite' },
      'SELECT 1;',
    );
    expect(sqliteCmd).not.toContain("$'\\t'");
    expect(sqliteCmd).toContain("$(printf '\\t')");
  });

  test('configures Database Web GUI (Adminer default & phpMyAdmin) with valid shell scripts and iframe support', () => {
    const manifest = JSON.parse(
      readFileSync(join(REPO_ROOT, 'packages/external/lamp/manifest.json'), 'utf8'),
    );
    expect(manifest.contributes.configuration['lamp.dbGui.provider'].default).toBe('adminer');
    expect(manifest.contributes.configuration['lamp.dbGui.provider'].enum).toEqual(['adminer', 'phpmyadmin']);
    expect(manifest.contributes.configuration['lamp.dbGui.port'].default).toBe(8888);
    expect(manifest.contributes.configuration['lamp.dbGui.requireLogin'].default).toBe(false);
    expect(manifest.contributes.configuration['lamp.dbGui.allowNoPassword'].default).toBe(true);
    const cmdIds = (manifest.contributes.commands || []).map((c: { id: string }) => c.id);
    expect(cmdIds).toContain('lamp.openDbGui');
    expect(cmdIds).toContain('lamp.stopDbGui');
    expect(cmdIds).toContain('lamp.reinstallDbGui');

    const admSettings = normalizeDbGuiSettings({});
    expect(admSettings.provider).toBe('adminer');
    expect(admSettings.port).toBe(8888);
    expect(admSettings.requireLogin).toBe(false);
    expect(buildDbGuiUrl(admSettings)).toBe('http://127.0.0.1:8888/index.php?username=root');

    const admAutoPhp = buildAdminerWrapperPhp(admSettings);
    expect(admAutoPhp).toContain('class MscodeAdminer extends Adminer\\Adminer');
    expect(admAutoPhp).toContain("return array('localhost', 'root', '');");

    const admLoginPhp = buildAdminerWrapperPhp({ ...admSettings, requireLogin: true });
    expect(admLoginPhp).not.toContain('class MscodeAdminer');
    expect(admLoginPhp).toContain("require './adminer.php';");
    expect(buildDbGuiUrl({ ...admSettings, requireLogin: true })).toBe('http://127.0.0.1:8888/index.php');

    const pmaSettings = normalizeDbGuiSettings({
      'lamp.dbGui.provider': 'phpmyadmin',
      'lamp.dbGui.requireLogin': false,
      'lamp.mariadb.port': 3307,
    });
    expect(pmaSettings.provider).toBe('phpmyadmin');
    expect(buildDbGuiUrl(pmaSettings)).toBe('http://127.0.0.1:8888/index.php');

    const pmaCfgPhp = buildPhpMyAdminConfigPhp(
      pmaSettings,
      '/root/.mscode/lamp/run/mysqld.sock',
      '/root/.mscode/lamp/phpmyadmin/tmp',
    );
    expect(pmaCfgPhp).toContain("$cfg['AllowThirdPartyFraming'] = true;");
    expect(pmaCfgPhp).toContain("$cfg['Servers'][$i]['auth_type'] = 'config';");
    expect(pmaCfgPhp).toContain("$cfg['Servers'][$i]['AllowNoPassword'] = true;");
    expect(pmaCfgPhp).toContain("$cfg['Servers'][$i]['port'] = '3307';");

    const scripts = [
      getDbGuiCheckCommand(admSettings),
      getDbGuiCheckCommand(pmaSettings),
      buildDbGuiInstallCommand(admSettings),
      buildDbGuiInstallCommand(pmaSettings),
      buildDbGuiWriteConfigCommand(admSettings),
      buildDbGuiWriteConfigCommand(pmaSettings),
      buildDbGuiServerCommand(admSettings),
      buildDbGuiServerCommand(pmaSettings),
      buildDbGuiStopCommand(8888),
    ];
    for (const s of scripts) {
      expect(s).not.toContain('php83-json');
      expect(s).not.toContain('php83-session');
      expect(s).not.toContain('session|mysqli');
      const check = Bun.spawnSync(['sh', '-n'], { stdin: Buffer.from(s, 'utf8') });
      expect(check.exitCode).toBe(0);
    }

    expect(getDbGuiCheckCommand(admSettings)).toContain("extension_loaded('session')");
    expect(getDbGuiCheckCommand(admSettings)).toContain("function_exists('session_name')");
    expect(getDbGuiCheckCommand(pmaSettings)).toContain("extension_loaded('mbstring')");
    expect(getDbGuiCheckCommand(pmaSettings)).toContain("extension_loaded('ctype')");
    expect(getDbGuiCheckCommand(pmaSettings)).toContain("extension_loaded('xml')");
    expect(buildDbGuiInstallCommand(admSettings)).toContain('PHP_MAJOR_VERSION . PHP_MINOR_VERSION');
    expect(buildDbGuiInstallCommand(pmaSettings)).toContain("extension_loaded('mbstring')");

    const lampMainSrc = readFileSync(join(REPO_ROOT, 'packages/external/lamp/src/main.ts'), 'utf8');
    expect(lampMainSrc).toContain('lamp.openDbGui');
    expect(lampMainSrc).toContain('open-db-gui-for-3306');
  });

  test('detects destructive SQL, parses TSV rows, and exports CSV/JSON/INSERT', () => {
    expect(detectDestructiveSql('SELECT * FROM users;').destructive).toBe(false);
    expect(detectDestructiveSql('DELETE FROM users WHERE id = 1;').destructive).toBe(false);
    expect(detectDestructiveSql('DELETE FROM users;').destructive).toBe(true);
    expect(detectDestructiveSql('DROP TABLE users;').destructive).toBe(true);
    expect(detectDestructiveSql('UPDATE users SET active = 0;').destructive).toBe(true);

    const parsed = parseTsvSqlOutput('id\tname\n1\tAlice\n2\tBob, Jr.');
    expect(parsed.columns).toEqual(['id', 'name']);
    expect(parsed.rows).toEqual([
      ['1', 'Alice'],
      ['2', 'Bob, Jr.'],
    ]);

    const parsedWithSslWarn = parseTsvSqlOutput(
      'WARNING: option --ssl-verify-server-cert is disabled,\nbecause of an insecure passwordless login.\nDatabase\ninformation_schema\nmysql\ntest\n',
    );
    expect(parsedWithSslWarn.columns).toEqual(['Database']);
    expect(parsedWithSslWarn.rows).toEqual([['information_schema'], ['mysql'], ['test']]);

    expect(exportResultAsCsv(parsed.columns, parsed.rows)).toBe('id,name\n1,Alice\n2,"Bob, Jr."');
    expect(JSON.parse(exportResultAsJson(parsed.columns, parsed.rows))).toEqual([
      { id: '1', name: 'Alice' },
      { id: '2', name: 'Bob, Jr.' },
    ]);
    expect(exportResultAsSqlInserts('users', parsed.columns, parsed.rows)).toContain(
      "INSERT INTO `users` (`id`, `name`) VALUES (1, 'Alice');",
    );
  });
});

describe('External Python, C/C++, HTML, and Java extensions LSP status bar controls', () => {
  test('registers status bar item, ms-lsp-status-changed listener, QuickPick actions, and built dist/main.js', () => {
    const cases = [
      {
        dir: 'packages/external/python',
        srcFile: 'main.js',
        statusId: 'python-lsp-status',
        actionCmd: 'python.lspActions',
        requiredCommands: ['python.lspActions', 'python.startServer', 'python.stopServer', 'python.restartServer'],
      },
      {
        dir: 'packages/external/cpp',
        srcFile: 'main.js',
        statusId: 'cpp-lsp-status',
        actionCmd: 'cpp.lspActions',
        requiredCommands: ['cpp.lspActions', 'cpp.startServer', 'cpp.stopServer', 'cpp.restartServer'],
      },
      {
        dir: 'packages/external/html',
        srcFile: 'src/main.js',
        statusId: 'html-lsp-status',
        actionCmd: 'html.lspActions',
        requiredCommands: [
          'html.lspActions',
          'html.startLanguageServer',
          'html.stopLanguageServer',
          'html.restartLanguageServer',
        ],
      },
      {
        dir: 'packages/external/java',
        srcFile: 'main.js',
        statusId: 'java-lsp-status',
        actionCmd: 'java.lspActions',
        requiredCommands: ['java.lspActions', 'java.startServer', 'java.stopServer', 'java.restartServer'],
      },
    ];

    for (const c of cases) {
      const manifest = JSON.parse(readFileSync(join(REPO_ROOT, c.dir, 'manifest.json'), 'utf8'));
      const declaredCmds = (manifest.contributes?.commands || []).map((cmd: { id: string }) => cmd.id);
      for (const reqCmd of c.requiredCommands) {
        expect(declaredCmds).toContain(reqCmd);
      }

      const src = readFileSync(join(REPO_ROOT, c.dir, c.srcFile), 'utf8');
      expect(src).toContain(`id: '${c.statusId}'`);
      expect(src).toContain(`command: '${c.actionCmd}'`);
      expect(src).toContain('ms-lsp-status-changed');
      expect(src).toContain('showQuickPick');

      const dist = readFileSync(join(REPO_ROOT, c.dir, 'dist/main.js'), 'utf8');
      expect(dist).toContain(c.statusId);
      expect(dist).toContain(c.actionCmd);
      expect(dist).toContain('ms-lsp-status-changed');
    }
  });
});

describe('Window Tab API & Live Server compatibility', () => {
  test('exposes registerCustomTab/openTab/activeTab on both window and window.tabs while keeping window.tabs an Array', () => {
    const tabApi = createTabAPI('mono-live-server');
    const DummyComp = () => null;
    type TabsCompat = typeof tabApi.tabs & {
      registerCustomTab: typeof tabApi.registerCustomTab;
      openTab: typeof tabApi.openTab;
      onDidChangeActiveTab: typeof tabApi.onDidChangeActiveTab;
    };
    const tabsCompat = tabApi.tabs as TabsCompat;

    expect(Array.isArray(tabsCompat)).toBe(true);
    expect(typeof tabsCompat.registerCustomTab).toBe('function');
    expect(typeof tabsCompat.openTab).toBe('function');
    expect(typeof tabsCompat.onDidChangeActiveTab).toBe('function');

    const reg = tabsCompat.registerCustomTab('mono-live-server.preview', DummyComp);
    expect(tabRegistry.getTab('mono-live-server.preview')).toBe(DummyComp);
    reg.dispose();
    expect(tabRegistry.getTab('mono-live-server.preview')).toBeUndefined();

    const liveMain = readFileSync(join(REPO_ROOT, 'packages/external/liveserver/src/main.jsx'), 'utf8');
    expect(liveMain).toContain('window.registerCustomTab');
    expect(liveMain).toContain('stopLiveServerByPid');
    expect(liveMain).not.toContain('pkill -f "server-');

    const liveDist = readFileSync(join(REPO_ROOT, 'packages/external/liveserver/dist/main.js'), 'utf8');
    expect(liveDist).toContain('mono-live-preview-global-tab');
  });
});

describe('StatusBar overflow menu keyboard focus preservation', () => {
  test('supports keepFocus flag on menuStore and wires StatusBar + ContextMenu', () => {
    const store = useMenuStore.getState();
    store.forceCloseMenu();
    expect(useMenuStore.getState().keepFocus).toBe(false);

    store.openMenu(
      'statusbar/overflow/right',
      100,
      200,
      [{ id: 'item-1', label: 'Word Wrap' }],
      'bottom-right',
      { keepFocus: true },
    );
    expect(useMenuStore.getState().isOpen).toBe(true);
    expect(useMenuStore.getState().keepFocus).toBe(true);

    store.forceCloseMenu();
    expect(useMenuStore.getState().isOpen).toBe(false);
    expect(useMenuStore.getState().keepFocus).toBe(false);

    const statusBarSrc = readFileSync(join(REPO_ROOT, 'packages/app/src/features/statusbar/StatusBar.tsx'), 'utf8');
    expect(statusBarSrc).toContain('{ keepFocus: true }');

    const ctxMenuSrc = readFileSync(join(REPO_ROOT, 'packages/app/src/ui/components/ContextMenu/ContextMenu.tsx'), 'utf8');
    expect(ctxMenuSrc).toContain("keepFocus ? 'true' : undefined");
  });
});

describe('Code Runner & Alpine proot external storage (noexec) execution', () => {
  test('Code Runner compiles and executes C/C++ via /tmp/a.out on Alpine proot in both terminal and output modes', () => {
    const crMain = readFileSync(join(REPO_ROOT, 'packages/external/coderunner/main.js'), 'utf8');
    expect(crMain).toContain('terminalCmd: (ctx) =>');
    expect(crMain).toContain('gcc "${ctx.fileName}" -o /tmp/a.out -I. && /tmp/a.out');
    expect(crMain).toContain('g++ "${ctx.fileName}" -o /tmp/a.out -I. && /tmp/a.out');
    expect(crMain).not.toContain('gcc ${ctx.fileName} -o a.out -I. && ./a.out');
    expect(crMain).not.toContain('g++ ${ctx.fileName} -o a.out -I. && ./a.out');
    expect(crMain).toContain('async function runInIntegratedTerminal(cmd, settings, backend)');
    expect(crMain).toContain('await runInIntegratedTerminal(cmd, settings, backend)');

    const crDist = readFileSync(join(REPO_ROOT, 'packages/external/coderunner/dist/main.js'), 'utf8');
    expect(crDist).toContain('/tmp/a.out');
  });

  test('InitScriptWriter writeProot installs run() and bash noexec hook for /storage, /sdcard, and /mnt', () => {
    const initJava = readFileSync(
      join(REPO_ROOT, 'packages/app/android/app/src/main/java/com/editor/monostudio/terminal/InitScriptWriter.java'),
      'utf8',
    );
    expect(initJava).toContain('/etc/profile.d/mscode_noexec.sh');
    expect(initJava).toContain('export TMPDIR=/tmp');
    expect(initJava).toContain('_mscode_bash_noexec_hook');
    expect(initJava).toContain('/storage/*|/sdcard/*|/mnt/*');
    expect(initJava).toContain('shopt -s extdebug');
  });
});


