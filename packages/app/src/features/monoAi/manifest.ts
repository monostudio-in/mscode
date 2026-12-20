// Full Mono AI extension manifest & settings schema (mono-ai.*).

export const MONO_AI_EXT_ID = 'mono.ai';
export const MONO_AI_TERMS_VERSION = '1.0.0';

export const MONO_AI_SETTINGS_PROPERTIES: Record<string, any> = {
  // General
  'mono-ai.enabled': { type: 'boolean', default: true, description: 'Enable Mono AI assistant.', category: 'Mono AI', subCategory: 'General' },
  'mono-ai.location': { type: 'string', enum: ['left', 'right'], default: 'left', description: 'Default sidebar placement for Mono AI (left or right).', category: 'Mono AI', subCategory: 'General' },
  'mono-ai.density': { type: 'string', enum: ['compact', 'comfortable'], default: 'compact', description: 'UI density for chat rows and touch targets.', category: 'Mono AI', subCategory: 'General' },
  'mono-ai.startupLoad': { type: 'string', enum: ['lazy'], default: 'lazy', description: 'Activate only when view or command is opened.', category: 'Mono AI', subCategory: 'General' },
  'mono-ai.sendWithEnter': { type: 'boolean', default: true, description: 'Press Enter to send messages (Shift+Enter for newline).', category: 'Mono AI', subCategory: 'General' },
  'mono-ai.autoCollapseSteps': { type: 'boolean', default: true, description: 'Auto-collapse finished tool/thinking steps on the rail.', category: 'Mono AI', subCategory: 'General' },
  'mono-ai.showThinking': { type: 'boolean', default: true, description: 'Show collapsible reasoning/thinking rows when available.', category: 'Mono AI', subCategory: 'General' },
  'mono-ai.showUsage': { type: 'boolean', default: true, description: 'Show live context %, tokens, and estimated cost meter.', category: 'Mono AI', subCategory: 'General' },
  'mono-ai.streamRenderRate': { type: 'number', default: 30, description: 'Target streaming UI update rate (Hz).', category: 'Mono AI', subCategory: 'General' },

  // Models & Providers
  'mono-ai.provider.default': { type: 'string', enum: ['openai', 'anthropic', 'gemini', 'openai-compat'], default: 'openai', description: 'Default model provider.', category: 'Mono AI', subCategory: 'Models' },
  'mono-ai.model.fast': { type: 'string', default: 'gpt-4o-mini', description: 'Fast model used for titles, summaries, compaction, and background API.', category: 'Mono AI', subCategory: 'Models' },
  'mono-ai.model.balanced': { type: 'string', default: 'gpt-4.1', description: 'Default balanced model for agent turns.', category: 'Mono AI', subCategory: 'Models' },
  'mono-ai.model.smart': { type: 'string', default: 'o4-mini', description: 'Smart reasoning model for planning and hard tasks.', category: 'Mono AI', subCategory: 'Models' },
  'mono-ai.model.failover': { type: 'array', default: [], description: 'Ordered fallback model ids to try if primary fails.', category: 'Mono AI', subCategory: 'Models' },
  'mono-ai.provider.openai.baseUrl': { type: 'string', default: 'https://api.openai.com/v1', description: 'OpenAI API base URL.', category: 'Mono AI', subCategory: 'Providers' },
  'mono-ai.provider.anthropic.baseUrl': { type: 'string', default: 'https://api.anthropic.com/v1', description: 'Anthropic API base URL.', category: 'Mono AI', subCategory: 'Providers' },
  'mono-ai.provider.gemini.baseUrl': { type: 'string', default: 'https://generativelanguage.googleapis.com/v1beta', description: 'Google Gemini API base URL.', category: 'Mono AI', subCategory: 'Providers' },
  'mono-ai.provider.openai-compat.baseUrl': { type: 'string', default: 'https://openrouter.ai/api/v1', description: 'OpenAI-compatible base URL (OpenRouter, Groq, DeepSeek, Ollama, LM Studio, vLLM).', category: 'Mono AI', subCategory: 'Providers' },
  'mono-ai.provider.openai-compat.model': { type: 'string', default: 'deepseek/deepseek-chat', description: 'Default model ID for custom OpenAI-compatible provider.', category: 'Mono AI', subCategory: 'Providers' },
  'mono-ai.provider.timeoutMs': { type: 'number', default: 90000, description: 'Per-request network timeout in milliseconds.', category: 'Mono AI', subCategory: 'Providers' },
  'mono-ai.customModels': { type: 'array', default: [], description: 'User-defined model entries overriding the bundled catalog.', category: 'Mono AI', subCategory: 'Models' },
  'mono-ai.reasoningEffort': { type: 'string', enum: ['auto', 'low', 'medium', 'high'], default: 'auto', description: 'Reasoning effort level when supported by the model.', category: 'Mono AI', subCategory: 'Models' },
  'mono-ai.temperature': { type: 'number', default: 0.2, description: 'Sampling temperature for non-reasoning models.', category: 'Mono AI', subCategory: 'Models' },
  'mono-ai.maxOutputTokens': { type: 'number', default: 4096, description: 'Maximum output tokens per turn.', category: 'Mono AI', subCategory: 'Models' },
  'mono-ai.catalog.autoUpdate': { type: 'boolean', default: false, description: 'Refresh model catalog from remote JSON when enabled.', category: 'Mono AI', subCategory: 'Models' },

  // Agent
  'mono-ai.mode.default': { type: 'string', enum: ['ask', 'plan', 'agent'], default: 'agent', description: 'Default chat mode.', category: 'Mono AI', subCategory: 'Agent' },
  'mono-ai.maxSteps': { type: 'number', default: 20, description: 'Maximum tool loop steps per user turn.', category: 'Mono AI', subCategory: 'Agent' },
  'mono-ai.maxCostPerRun': { type: 'number', default: 1.5, description: 'Estimated USD budget cap per agent run.', category: 'Mono AI', subCategory: 'Agent' },
  'mono-ai.maxTokensPerRun': { type: 'number', default: 120000, description: 'Token budget cap per agent run.', category: 'Mono AI', subCategory: 'Agent' },
  'mono-ai.parallelTools': { type: 'boolean', default: true, description: 'Execute read-only tool calls in parallel.', category: 'Mono AI', subCategory: 'Agent' },
  'mono-ai.stuckDetection': { type: 'boolean', default: true, description: 'Stop automatically if the same tool+args or error repeats 3 times.', category: 'Mono AI', subCategory: 'Agent' },
  'mono-ai.compaction.enabled': { type: 'boolean', default: true, description: 'Auto-summarize older turns near context limit.', category: 'Mono AI', subCategory: 'Agent' },
  'mono-ai.compaction.thresholdPct': { type: 'number', default: 70, description: 'Context usage % that triggers compaction.', category: 'Mono AI', subCategory: 'Agent' },
  'mono-ai.promptCaching': { type: 'boolean', default: true, description: 'Use prompt cache breakpoints when supported.', category: 'Mono AI', subCategory: 'Agent' },
  'mono-ai.toolResult.maxBytes': { type: 'number', default: 8192, description: 'Maximum bytes per tool result returned to the model.', category: 'Mono AI', subCategory: 'Agent' },
  'mono-ai.toolResult.maxLines': { type: 'number', default: 200, description: 'Maximum lines per tool result returned to the model.', category: 'Mono AI', subCategory: 'Agent' },
  'mono-ai.toolsets.enabled': { type: 'array', default: ['editor', 'git', 'web'], description: 'Initially enabled lazy toolsets.', category: 'Mono AI', subCategory: 'Agent' },
  'mono-ai.lazyTools': { type: 'boolean', default: true, description: 'Load non-core toolsets lazily via tool_search.', category: 'Mono AI', subCategory: 'Agent' },
  'mono-ai.rules.sources': { type: 'array', default: ['.mono/rules.md', 'AGENTS.md', 'CLAUDE.md', '.cursorrules', '.github/copilot-instructions.md'], description: 'Workspace rule files injected into system context.', category: 'Mono AI', subCategory: 'Agent' },
  'mono-ai.systemPromptExtra': { type: 'string', default: '', description: 'Extra instructions appended to the system prompt.', category: 'Mono AI', subCategory: 'Agent' },

  // Context
  'mono-ai.context.autoAttach.activeFile': { type: 'boolean', default: true, description: 'Include active file path/hint automatically.', category: 'Mono AI', subCategory: 'Context' },
  'mono-ai.context.autoAttach.selection': { type: 'boolean', default: true, description: 'Include active editor selection automatically.', category: 'Mono AI', subCategory: 'Context' },
  'mono-ai.context.autoAttach.diagnostics': { type: 'boolean', default: false, description: 'Attach active editor diagnostics automatically.', category: 'Mono AI', subCategory: 'Context' },
  'mono-ai.context.autoAttach.openTabs': { type: 'boolean', default: false, description: 'Attach open tab list automatically.', category: 'Mono AI', subCategory: 'Context' },
  'mono-ai.context.maxFileBytes': { type: 'number', default: 65536, description: 'Maximum bytes when attaching a file.', category: 'Mono AI', subCategory: 'Context' },

  // Permissions & Safety
  'mono-ai.permission.mode': { type: 'string', enum: ['readOnly', 'askAll', 'autoEdit', 'fullAuto'], default: 'autoEdit', description: 'Tool approval policy (autoEdit allows reads/edits and asks before exec/network-write).', category: 'Mono AI', subCategory: 'Permissions' },
  'mono-ai.permission.pathScope': { type: 'string', enum: ['workspace', 'anywhere'], default: 'workspace', description: 'Limit file tool writes to workspace or allow anywhere.', category: 'Mono AI', subCategory: 'Permissions' },
  'mono-ai.permission.commandAllow': { type: 'array', default: [], description: 'Command prefixes automatically allowed.', category: 'Mono AI', subCategory: 'Permissions' },
  'mono-ai.permission.commandDeny': { type: 'array', default: [], description: 'Command prefixes always denied.', category: 'Mono AI', subCategory: 'Permissions' },
  'mono-ai.permission.confirmDelete': { type: 'boolean', default: true, description: 'Require confirmation before deleting files.', category: 'Mono AI', subCategory: 'Permissions' },
  'mono-ai.checkpoints.enabled': { type: 'boolean', default: true, description: 'Snapshot modified files before edits for per-turn undo/restore.', category: 'Mono AI', subCategory: 'Permissions' },
  'mono-ai.checkpoints.keepDays': { type: 'number', default: 7, description: 'Days to retain local checkpoint snapshots.', category: 'Mono AI', subCategory: 'Permissions' },

  // Web & Tavily Key Pool
  'mono-ai.web.enabled': { type: 'boolean', default: true, description: 'Enable internet search and fetch tools.', category: 'Mono AI', subCategory: 'Web' },
  'mono-ai.web.autoUse': { type: 'boolean', default: true, description: 'Allow the agent to search/fetch the web whenever needed.', category: 'Mono AI', subCategory: 'Web' },
  'mono-ai.web.tavily.usePool': { type: 'boolean', default: true, description: 'Use configured proxy pool when no personal Tavily key is set.', category: 'Mono AI', subCategory: 'Web' },
  'mono-ai.web.tavily.proxyUrl': { type: 'string', default: '', description: 'Optional owner Tavily proxy endpoint URL.', category: 'Mono AI', subCategory: 'Web' },
  'mono-ai.web.tavily.depth': { type: 'string', enum: ['basic', 'advanced'], default: 'basic', description: 'Default Tavily search depth (basic=1 credit, advanced=2).', category: 'Mono AI', subCategory: 'Web' },
  'mono-ai.web.maxResults': { type: 'number', default: 5, description: 'Default maximum web search results.', category: 'Mono AI', subCategory: 'Web' },
  'mono-ai.web.cacheTtlMin': { type: 'number', default: 60, description: 'Search cache TTL in minutes.', category: 'Mono AI', subCategory: 'Web' },
  'mono-ai.web.fetch.maxBytes': { type: 'number', default: 1048576, description: 'Maximum response size for web_fetch (bytes).', category: 'Mono AI', subCategory: 'Web' },
  'mono-ai.web.domains.allow': { type: 'array', default: [], description: 'Optional domain allow-list for web_fetch.', category: 'Mono AI', subCategory: 'Web' },
  'mono-ai.web.domains.deny': { type: 'array', default: [], description: 'Optional domain deny-list for web_fetch.', category: 'Mono AI', subCategory: 'Web' },

  // Public Extension API
  'mono-ai.api.enabled': { type: 'boolean', default: true, description: 'Expose public AI API to other extensions.', category: 'Mono AI', subCategory: 'Public API' },
  'mono-ai.api.defaultPermission': { type: 'string', enum: ['ask', 'allow', 'deny'], default: 'ask', description: 'Default access policy for other extensions calling Mono AI.', category: 'Mono AI', subCategory: 'Public API' },
  'mono-ai.api.quota.callsPerDay': { type: 'number', default: 120, description: 'Default daily API call limit per calling extension.', category: 'Mono AI', subCategory: 'Public API' },
  'mono-ai.api.quota.tokensPerDay': { type: 'number', default: 80000, description: 'Default daily token limit per calling extension.', category: 'Mono AI', subCategory: 'Public API' },
  'mono-ai.api.quota.costPerDay': { type: 'number', default: 0.5, description: 'Default daily estimated USD cost limit per calling extension.', category: 'Mono AI', subCategory: 'Public API' },
  'mono-ai.api.concurrency': { type: 'number', default: 2, description: 'Maximum concurrent public API requests.', category: 'Mono AI', subCategory: 'Public API' },

  // Network & Retries
  'mono-ai.network.transport': { type: 'string', enum: ['auto', 'webview', 'native'], default: 'auto', description: 'HTTP transport mode.', category: 'Mono AI', subCategory: 'Network' },
  'mono-ai.network.retry.max': { type: 'number', default: 2, description: 'Maximum automatic retries on 429/5xx/network errors.', category: 'Mono AI', subCategory: 'Network' },
  'mono-ai.network.retry.backoffMs': { type: 'number', default: 750, description: 'Initial retry backoff delay in milliseconds.', category: 'Mono AI', subCategory: 'Network' },

  // Background, Data & Appearance
  'mono-ai.background.keepAlive': { type: 'boolean', default: false, description: 'Keep run state persisted across background pauses.', category: 'Mono AI', subCategory: 'Background' },
  'mono-ai.background.resumeOnLaunch': { type: 'boolean', default: false, description: 'Offer to resume interrupted agent runs on launch.', category: 'Mono AI', subCategory: 'Background' },
  'mono-ai.history.enabled': { type: 'boolean', default: true, description: 'Persist chat history locally.', category: 'Mono AI', subCategory: 'Privacy' },
  'mono-ai.history.keepDays': { type: 'number', default: 30, description: 'Days to retain local chat history.', category: 'Mono AI', subCategory: 'Privacy' },
  'mono-ai.telemetry': { type: 'boolean', default: false, description: 'Telemetry is off by default.', category: 'Mono AI', subCategory: 'Privacy' },
  'mono-ai.redactSecrets': { type: 'boolean', default: true, description: 'Redact API keys and tokens from logs and tool outputs.', category: 'Mono AI', subCategory: 'Privacy' },
  'mono-ai.ui.fontSize': { type: 'number', default: 12, description: 'Base chat font size in pixels.', category: 'Mono AI', subCategory: 'Appearance' },
  'mono-ai.ui.showToolDetails': { type: 'boolean', default: true, description: 'Show concise one-line argument summaries on tool rows.', category: 'Mono AI', subCategory: 'Appearance' },
  'mono-ai.ui.terminal.maxLines': { type: 'number', default: 8, description: 'Collapsed preview lines for terminal output blocks.', category: 'Mono AI', subCategory: 'Appearance' },
};

export const MONO_AI_MANIFEST = {
  id: MONO_AI_EXT_ID,
  name: 'Mono AI',
  publisher: 'MS Code',
  description: 'Multi-provider coding agent with rail timeline UI, lazy toolsets, Tavily web search pool, checkpoints, and public AI API.',
  version: '0.1.0',
  category: 'AI',
  tags: ['ai', 'agent', 'chat', 'copilot', 'assistant'],
  activates: [
    'onView:mono.ai',
    'onCommand:monoAi.open',
    'onCommand:monoAi.newChat',
    'onCommand:monoAi.focus',
    'onCommand:monoAi.moveToLeft',
    'onCommand:monoAi.moveToRight',
    'onCommand:monoAi.stop',
    'onCommand:monoAi.compact',
    'onCommand:monoAi.exportChat',
    'onCommand:monoAi.openSettings',
    'onCommand:monoAi.addKey',
    'onCommand:monoAi.about',
    'onCommand:monoAi.clearHistory',
    'onCommand:monoAi.selectModel',
    'onCommand:monoAi.selectMode',
    'onCommand:monoAi.explainSelection',
    'onCommand:monoAi.fixDiagnostics',
    'onCommand:monoAi.generateCommit',
    'onCommand:monoAi.api.complete',
    'onCommand:monoAi.api.structured',
    'onCommand:monoAi.api.chat',
    'onCommand:monoAi.api.listModels',
    'onCommand:monoAi.api.usage',
  ],
  contributes: {
    activityBar: [
      {
        id: 'mono.ai',
        title: 'Mono AI',
        icon: 'sparkle',
        position: 'top',
        priority: 45,
      },
    ],
    configuration: {
      title: 'Mono AI',
      properties: MONO_AI_SETTINGS_PROPERTIES,
    },
    commands: [
      { id: 'monoAi.open', title: 'Mono AI: Open Chat', category: 'Mono AI', icon: 'sparkle' },
      { id: 'monoAi.newChat', title: 'Mono AI: New Chat', category: 'Mono AI', icon: 'add' },
      { id: 'monoAi.focus', title: 'Mono AI: Focus Composer', category: 'Mono AI', icon: 'sparkle' },
      { id: 'monoAi.moveToLeft', title: 'Mono AI: Move to Left Sidebar', category: 'Mono AI', icon: 'layout-sidebar-left' },
      { id: 'monoAi.moveToRight', title: 'Mono AI: Move to Right Sidebar', category: 'Mono AI', icon: 'layout-sidebar-right' },
      { id: 'monoAi.stop', title: 'Mono AI: Stop Current Run', category: 'Mono AI', icon: 'debug-stop' },
      { id: 'monoAi.compact', title: 'Mono AI: Compact Conversation', category: 'Mono AI', icon: 'collapse-all' },
      { id: 'monoAi.exportChat', title: 'Mono AI: Export Chat', category: 'Mono AI', icon: 'export' },
      { id: 'monoAi.openSettings', title: 'Mono AI: Open Settings', category: 'Mono AI', icon: 'settings-gear' },
      { id: 'monoAi.addKey', title: 'Mono AI: Add API Key', category: 'Mono AI', icon: 'key' },
      { id: 'monoAi.about', title: 'Mono AI: About & Terms', category: 'Mono AI', icon: 'info' },
      { id: 'monoAi.clearHistory', title: 'Mono AI: Clear History', category: 'Mono AI', icon: 'trash' },
      { id: 'monoAi.selectModel', title: 'Mono AI: Select Model', category: 'Mono AI', icon: 'symbol-misc' },
      { id: 'monoAi.selectMode', title: 'Mono AI: Select Mode', category: 'Mono AI', icon: 'list-selection' },
      { id: 'monoAi.explainSelection', title: 'Mono AI: Explain Selection', category: 'Mono AI', icon: 'comment' },
      { id: 'monoAi.fixDiagnostics', title: 'Mono AI: Fix Diagnostics', category: 'Mono AI', icon: 'wrench' },
      { id: 'monoAi.generateCommit', title: 'Mono AI: Generate Commit Message', category: 'Mono AI', icon: 'git-commit' },
    ],
    menus: {
      'editor/context': [
        { id: 'monoAi.menu.explain', command: 'monoAi.explainSelection', label: 'Mono AI: Explain Selection', icon: 'sparkle', order: 90 },
        { id: 'monoAi.menu.fix', command: 'monoAi.fixDiagnostics', label: 'Mono AI: Fix Issues', icon: 'wrench', order: 91 },
      ],
    },
  },
};
