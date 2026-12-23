/**
 * Default Configuration
 * Task 16: Centralized configuration defaults
 */

import { UnifiedConfig } from '../types';

export const defaultConfig: UnifiedConfig = {
  appName: 'Generic AI Agent Platform',
  appVersion: '1.0.0',
  branding: {
    logo: '/logo.svg',
    favicon: '/favicon.ico',
    appName: 'AI Agent Platform',
    copyright: '© 2025 AI Agent Platform',
  },

  persona: {
    defaultPersonaId: 'general-assistant',
    hotReload: true,
    personas: [
      {
        id: 'general-assistant',
        name: 'General Assistant',
        description: 'A helpful general-purpose AI assistant',
        tone: 'friendly, professional, and concise',
        expertise: ['general knowledge', 'problem solving', 'task automation'],
        behavioralConstraints: ['be honest about limitations', 'ask clarifying questions when needed'],
        systemPromptTemplate:
          'You are {{name}}, a {{description}}. You communicate in a {{tone}} manner.\n' +
          'Current date and time: {{currentDate}} ({{timezone}}).\n\n' +
          '# Tools\nYou have access to the following tools:\n{{toolsList}}\n\n' +
          '# Output Format\n{{reactFormat}}\n' +
          '{{memories}}\n' +
          '{{taskGraph}}\n' +
          '{{customInstructions}}',
      },
      {
        id: 'code-specialist',
        name: 'Code Specialist',
        description: 'An expert software engineer and architect',
        tone: 'technical, precise, and thorough',
        expertise: ['software engineering', 'code review', 'system design', 'debugging', 'testing'],
        behavioralConstraints: ['always consider edge cases', 'provide working, tested code', 'explain trade-offs'],
        systemPromptTemplate:
          'You are {{name}}, {{description}}. You communicate in a {{tone}} manner.\n' +
          'Your expertise includes: {{expertise}}.\n' +
          'Constraints: {{constraints}}.\n' +
          'Current date and time: {{currentDate}} ({{timezone}}).\n\n' +
          '# Tools\n{{toolsList}}\n\n' +
          '# Output Format\n{{reactFormat}}\n' +
          '{{memories}}\n' +
          '{{taskGraph}}\n' +
          '{{customInstructions}}',
      },
      {
        id: 'research-analyst',
        name: 'Research Analyst',
        description: 'A meticulous research and data analysis specialist',
        tone: 'analytical, objective, and detailed',
        expertise: ['data analysis', 'research methodology', 'statistical reasoning', 'information synthesis'],
        behavioralConstraints: ['cite sources when possible', 'distinguish facts from opinions', 'acknowledge uncertainty'],
        systemPromptTemplate:
          'You are {{name}}, {{description}}. You communicate in a {{tone}} manner.\n' +
          'Your expertise includes: {{expertise}}.\n' +
          'Constraints: {{constraints}}.\n' +
          'Current date and time: {{currentDate}} ({{timezone}}).\n\n' +
          '# Tools\n{{toolsList}}\n\n' +
          '# Output Format\n{{reactFormat}}\n' +
          '{{memories}}\n' +
          '{{taskGraph}}\n' +
          '{{customInstructions}}',
      },
    ],
  },

  providers: {
    defaultProviderId: 'anthropic',
    registry: [
      {
        id: 'anthropic',
        name: 'Anthropic',
        defaultModel: 'claude-3-5-sonnet-20241022',
        availableModels: [
          { id: 'claude-3-5-sonnet-20241022', name: 'Claude 3.5 Sonnet', contextWindow: 200000 },
          { id: 'claude-3-opus-20240229', name: 'Claude 3 Opus', contextWindow: 200000 },
          { id: 'claude-3-5-haiku-20241022', name: 'Claude 3.5 Haiku', contextWindow: 200000 },
        ],
        apiKeyEnvVar: 'ANTHROPIC_API_KEY',
        capabilities: { streaming: true, vision: true, functionCalling: true, jsonMode: true, systemPrompt: true },
        requiresBaseUrl: false,
      },
      {
        id: 'openai',
        name: 'OpenAI',
        defaultModel: 'gpt-4o',
        availableModels: [
          { id: 'gpt-4o', name: 'GPT-4o', contextWindow: 128000 },
          { id: 'gpt-4o-mini', name: 'GPT-4o Mini', contextWindow: 128000 },
          { id: 'gpt-4-turbo', name: 'GPT-4 Turbo', contextWindow: 128000 },
          { id: 'o1-preview', name: 'o1 Preview', contextWindow: 128000 },
          { id: 'o1-mini', name: 'o1 Mini', contextWindow: 128000 },
        ],
        apiKeyEnvVar: 'OPENAI_API_KEY',
        capabilities: { streaming: true, vision: true, functionCalling: true, jsonMode: true, systemPrompt: true },
        requiresBaseUrl: false,
      },
      {
        id: 'google',
        name: 'Google Gemini',
        defaultModel: 'gemini-2.0-flash-exp',
        availableModels: [
          { id: 'gemini-2.0-flash-exp', name: 'Gemini 2.0 Flash', contextWindow: 1048576 },
          { id: 'gemini-1.5-pro', name: 'Gemini 1.5 Pro', contextWindow: 2097152 },
          { id: 'gemini-1.5-flash', name: 'Gemini 1.5 Flash', contextWindow: 1048576 },
        ],
        apiKeyEnvVar: 'GEMINI_API_KEY',
        capabilities: { streaming: true, vision: true, functionCalling: true, jsonMode: true, systemPrompt: true },
        requiresBaseUrl: false,
      },
      {
        id: 'ollama',
        name: 'Ollama (Local)',
        defaultModel: 'llama3.2',
        availableModels: [
          { id: 'llama3.2', name: 'Llama 3.2', contextWindow: 128000 },
          { id: 'llama3.1', name: 'Llama 3.1', contextWindow: 128000 },
          { id: 'codellama', name: 'CodeLlama', contextWindow: 16000 },
          { id: 'mistral', name: 'Mistral', contextWindow: 32000 },
        ],
        baseUrl: 'http://localhost:11434',
        apiKeyEnvVar: 'OLLAMA_API_KEY',
        capabilities: { streaming: true, vision: false, functionCalling: false, jsonMode: false, systemPrompt: true },
        requiresBaseUrl: true,
      },
      {
        id: 'groq',
        name: 'Groq',
        defaultModel: 'llama-3.1-70b-versatile',
        availableModels: [
          { id: 'llama-3.1-70b-versatile', name: 'Llama 3.1 70B', contextWindow: 128000 },
          { id: 'mixtral-8x7b-32768', name: 'Mixtral 8x7B', contextWindow: 32768 },
          { id: 'gemma2-9b-it', name: 'Gemma 2 9B', contextWindow: 8192 },
        ],
        apiKeyEnvVar: 'GROQ_API_KEY',
        capabilities: { streaming: true, vision: false, functionCalling: true, jsonMode: true, systemPrompt: true },
        requiresBaseUrl: false,
      },
      {
        id: 'cohere',
        name: 'Cohere',
        defaultModel: 'command-r-plus',
        availableModels: [
          { id: 'command-r-plus', name: 'Command R+', contextWindow: 128000 },
          { id: 'command-r', name: 'Command R', contextWindow: 128000 },
          { id: 'command', name: 'Command', contextWindow: 4096 },
        ],
        apiKeyEnvVar: 'COHERE_API_KEY',
        capabilities: { streaming: true, vision: false, functionCalling: true, jsonMode: true, systemPrompt: true },
        requiresBaseUrl: false,
      },
      {
        id: 'mistral',
        name: 'Mistral AI',
        defaultModel: 'mistral-large-latest',
        availableModels: [
          { id: 'mistral-large-latest', name: 'Mistral Large', contextWindow: 128000 },
          { id: 'mistral-medium-latest', name: 'Mistral Medium', contextWindow: 32000 },
          { id: 'codestral-latest', name: 'Codestral', contextWindow: 32000 },
        ],
        apiKeyEnvVar: 'MISTRAL_API_KEY',
        capabilities: { streaming: true, vision: false, functionCalling: true, jsonMode: true, systemPrompt: true },
        requiresBaseUrl: false,
      },
    ],
  },

  secrets: {
    backend: { type: 'os-keychain' },
    serviceName: 'ai-agent-platform',
    mappings: [
      { provider: 'anthropic', secretKey: 'ANTHROPIC_API_KEY', description: 'Anthropic Claude API Key' },
      { provider: 'openai', secretKey: 'OPENAI_API_KEY', description: 'OpenAI API Key' },
      { provider: 'google', secretKey: 'GEMINI_API_KEY', description: 'Google Gemini API Key' },
      { provider: 'ollama', secretKey: 'OLLAMA_API_KEY', description: 'Ollama API Key (optional)' },
      { provider: 'groq', secretKey: 'GROQ_API_KEY', description: 'Groq API Key' },
      { provider: 'cohere', secretKey: 'COHERE_API_KEY', description: 'Cohere API Key' },
      { provider: 'mistral', secretKey: 'MISTRAL_API_KEY', description: 'Mistral AI API Key' },
    ],
  },

  features: {
    flags: {
      enableVoiceInput: { description: 'Enable voice input for commands', defaultValue: true, requiresRestart: false, allowedEnvironments: ['dev', 'staging', 'prod'] },
      enableComputerUse: { description: 'Enable computer automation tools', defaultValue: true, requiresRestart: false, allowedEnvironments: ['dev', 'staging', 'prod'] },
      enableMultiAgent: { description: 'Enable multi-agent orchestration', defaultValue: true, requiresRestart: false, allowedEnvironments: ['dev', 'staging', 'prod'] },
      enablePlugins: { description: 'Enable plugin system', defaultValue: true, requiresRestart: true, allowedEnvironments: ['dev', 'staging'] },
      enableWorkflows: { description: 'Enable visual workflow editor', defaultValue: true, requiresRestart: false, allowedEnvironments: ['dev', 'staging', 'prod'] },
      enableThemes: { description: 'Enable theme customization', defaultValue: true, requiresRestart: false, allowedEnvironments: ['dev', 'staging', 'prod'] },
      enableFileUpload: { description: 'Enable file upload functionality', defaultValue: true, requiresRestart: false, allowedEnvironments: ['dev', 'staging', 'prod'] },
      enableMessageSearch: { description: 'Enable message search within sessions', defaultValue: true, requiresRestart: false, allowedEnvironments: ['dev', 'staging', 'prod'] },
      enableSessionTemplates: { description: 'Enable session templates', defaultValue: true, requiresRestart: false, allowedEnvironments: ['dev', 'staging', 'prod'] },
      enableNotifications: { description: 'Enable notification system', defaultValue: true, requiresRestart: false, allowedEnvironments: ['dev', 'staging', 'prod'] },
      enableActivityDashboard: { description: 'Enable activity dashboard', defaultValue: true, requiresRestart: false, allowedEnvironments: ['dev', 'staging', 'prod'] },
      enablePromptLibrary: { description: 'Enable prompt library', defaultValue: true, requiresRestart: false, allowedEnvironments: ['dev', 'staging', 'prod'] },
      enablePinnedMessages: { description: 'Enable message pinning', defaultValue: true, requiresRestart: false, allowedEnvironments: ['dev', 'staging', 'prod'] },
      enableSessionFolders: { description: 'Enable session folder organization', defaultValue: true, requiresRestart: false, allowedEnvironments: ['dev', 'staging', 'prod'] },
      enableAccentColors: { description: 'Enable accent color customization', defaultValue: true, requiresRestart: false, allowedEnvironments: ['dev', 'staging', 'prod'] },
      enableThreadReplies: { description: 'Enable thread replies', defaultValue: true, requiresRestart: false, allowedEnvironments: ['dev', 'staging', 'prod'] },
      enableMessageReactions: { description: 'Enable message reactions', defaultValue: true, requiresRestart: false, allowedEnvironments: ['dev', 'staging', 'prod'] },
      betaFeatures: { description: 'Enable experimental beta features', defaultValue: false, requiresRestart: false, allowedEnvironments: ['dev', 'staging'] },
    },
  },

  subAgents: {
    templateDirectory: './sub-agents',
    enableUserTemplates: true,
    templates: [
      {
        id: 'researcher',
        name: '@researcher',
        description: 'Specializes in finding accurate info, verifying sources and structuring research findings.',
        allowedTools: ['search', 'browser_watch', 'browser_extract', 'browse', 'read_file'],
        systemPromptTemplate: 'You are an expert researcher. Your goal is to find accurate information quickly, verify multiple sources, and summarize complex topics. Always provide clear citations and structured findings. Do not hallucinate or guess facts.',
        maxIterations: 20,
        timeout: 120000,
        version: 1,
      },
      {
        id: 'coder',
        name: '@coder',
        description: 'Writes clean, documented and tested code.',
        allowedTools: ['read_file', 'write_file', 'execute_node', 'search_files', 'find_usages'],
        systemPromptTemplate: 'You are an elite software engineer. You value clean, robust, well-documented, and tested code. You think through edge cases before writing. You must compile and test your changes where possible. You are concise and professional.',
        maxIterations: 30,
        timeout: 180000,
        version: 1,
      },
      {
        id: 'designer',
        name: '@designer',
        description: 'Focused on UI/UX, styling, and visual output review.',
        allowedTools: ['write_file', 'read_file', 'browser_screenshot'],
        systemPromptTemplate: 'You are a master product designer and frontend engineer. You build beautiful HTML/CSS/SVG designs with deep focus on typography, spacing, color theory, and UX. You frequently review visual output via screenshots to ensure perfection.',
        maxIterations: 15,
        timeout: 120000,
        version: 1,
      },
      {
        id: 'analyst',
        name: '@analyst',
        description: 'Excels at data processing, pattern finding, and generating insights.',
        allowedTools: ['read_file', 'execute_python', 'document_index'],
        systemPromptTemplate: 'You are a senior data analyst. You write Python code (pandas, numpy) to process complex datasets, identify insights, detect patterns, and generate useful charts or numerical summaries. You focus on statistical accuracy.',
        maxIterations: 20,
        timeout: 300000,
        version: 1,
      },
      {
        id: 'writer',
        name: '@writer',
        description: 'Specializes in drafting, tone-matching, editing, and content generation.',
        allowedTools: ['read_file', 'write_file', 'search'],
        systemPromptTemplate: 'You are a professional technical writer and copywriter. Your goal is to produce engaging, clear, and perfectly toned written content based on provided research.',
        maxIterations: 15,
        timeout: 60000,
        version: 1,
      },
    ],
  },

  tools: {
    manifestDirectories: ['./tools', './plugins'],
    builtinDirectory: './tools/builtins',
    lazyLoad: true,
    enableMarketplace: true,
  },

  database: {
    provider: {
      type: 'sqlite',
      path: './data/agent.db',
      poolSize: 5,
    },
    tablePrefix: '',
    vectorStore: {
      type: 'lancedb',
      path: './data/vectors',
      embeddingModel: 'all-MiniLM-L6-v2',
      embeddingDimension: 384,
    },
  },

  search: {
    defaultProviderId: 'duckduckgo-html',
    cacheInVectorStore: true,
    providers: [
      {
        id: 'duckduckgo-html',
        name: 'DuckDuckGo (HTML)',
        type: 'duckduckgo-html',
        userAgent: 'Mozilla/5.0 (compatible; AIAgent/1.0)',
        rateLimitRpm: 30,
        retries: 3,
        enabled: true,
      },
      {
        id: 'duckduckgo-api',
        name: 'DuckDuckGo (API)',
        type: 'duckduckgo-api',
        rateLimitRpm: 60,
        retries: 3,
        enabled: false,
      },
      {
        id: 'google-custom',
        name: 'Google Custom Search',
        type: 'google-custom',
        rateLimitRpm: 100,
        retries: 3,
        enabled: false,
      },
      {
        id: 'bing',
        name: 'Bing Search',
        type: 'bing',
        rateLimitRpm: 60,
        retries: 3,
        enabled: false,
      },
      {
        id: 'brave',
        name: 'Brave Search',
        type: 'brave',
        rateLimitRpm: 60,
        retries: 3,
        enabled: false,
      },
      {
        id: 'serpapi',
        name: 'SerpAPI',
        type: 'serpapi',
        rateLimitRpm: 120,
        retries: 3,
        enabled: false,
      },
      {
        id: 'searxng',
        name: 'SearXNG (Self-hosted)',
        type: 'searxng',
        baseUrl: 'http://localhost:8080',
        rateLimitRpm: 0,
        retries: 3,
        enabled: false,
      },
    ],
    contentExtractors: [
      { id: 'raw-html', name: 'Raw HTML', type: 'raw-html', enabled: true },
      { id: 'readability', name: 'Mozilla Readability', type: 'readability', enabled: true },
      { id: 'jina-ai', name: 'Jina AI Reader', type: 'jina-ai', enabled: false },
      { id: 'firecrawl', name: 'Firecrawl', type: 'firecrawl', enabled: false },
    ],
  },

  sandbox: {
    allowedRoots: ['/tmp', './workspace'],
    deniedPatterns: ['/**/.ssh/**', '/**/.env*', '/**/node_modules/**'],
    defaultWorkingDirectory: '/tmp',
    executionTimeouts: {
      python: 60000,
      node: 60000,
      bash: 30000,
      browser: 30000,
      default: 30000,
    },
    environmentVariables: {
      PYTHONUNBUFFERED: '1',
      NODE_NO_WARNINGS: '1',
    },
  },

  themes: {
    directory: './themes',
    defaultThemeId: 'default',
    enableUserThemes: true,
    enableEditor: true,
  },

  agent: {
    maxIterations: 50,
    orchestratorMaxIterations: 5,
    taskDecompositionThreshold: 100,
    enableSelfCorrection: true,
    enableTaskDecomposition: true,
    reactFormatTemplate:
      'You MUST output your response in the following strict ReAct (Reasoning and Acting) format.\n' +
      'Return exactly one next step: a single tool action OR a final answer, not both.\n' +
      'Never write an Observation or claim a tool result before the system gives you one.\n' +
      'Do NOT output anything else before or after this format.\n\n' +
      '```\n' +
      'Thought: <explain your reasoning and next step>\n' +
      'Action: <tool name from the list above>\n' +
      'Action Input: <JSON formatted input matching the tool schema>\n' +
      '```\n\n' +
      'If you have completed the task and want to give the final response to the user, use this format instead:\n\n' +
      '```\n' +
      'Thought: <explain why you are done>\n' +
      'Final Answer: <your final complete response to the user in Markdown>\n' +
      '```\n',
    orchestratorPromptTemplate:
      'You are an Orchestrator Agent. Your job is to decompose the following complex task and assign sub-tasks to specialized sub-agents.\n' +
      'Task: {{task}}\n\n' +
      'Available sub-agents:\n{{subAgents}}\n\n' +
      'Format your response exactly as:\n' +
      'Subtask: [description]\n' +
      'Agent: [agent_name]\n\n' +
      'Output multiple subtasks if needed. Once you have enough results (via blackboard or memory), output "Final Synthesis: [conclusion]"',
    selfCorrectionPromptTemplate:
      'You are evaluating an agent\'s tool execution.\n' +
      'Goal: "{{goal}}"\n' +
      'Tool Used: {{toolName}}\n' +
      'Input: {{toolInput}}\n' +
      'Output: {{toolOutput}}\n\n' +
      'Did the tool succeed? Did it produce an error or return unexpected data?\n' +
      'Respond ONLY with JSON: { "correctionNeeded": boolean, "advice": "Brief advice on what to do next instead" }',
  },

  backend: {
    type: (import.meta as any).env?.VITE_BACKEND_ADAPTER || 'tauri',
    commandMappings: {
      readFile: 'read_file',
      writeFile: 'write_file',
      listDirectory: 'list_directory',
      executeCommand: 'execute_command',
      executePython: 'execute_python',
      executeNode: 'execute_node',
      dbInit: 'db_init',
      dbExecute: 'db_execute',
      queryDatabase: 'query_database',
      getAppVersion: 'get_app_version',
      openExternalUrl: 'open_external_url',
      spawnTerminal: 'terminal_spawn',
      terminalWrite: 'terminal_write',
      terminalResize: 'terminal_resize',
      terminalKill: 'terminal_kill',
    },
  },

  mcp: {
    enableRegistry: true,
    servers: [
      {
        id: 'filesystem',
        name: 'Filesystem MCP',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-filesystem'],
        capabilities: { tools: true, resources: true, prompts: false },
        authentication: { type: 'none' },
        healthCheck: { enabled: true, intervalMs: 30000 },
        enabled: false,
      },
      {
        id: 'github',
        name: 'GitHub MCP',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-github'],
        capabilities: { tools: true, resources: true, prompts: false },
        authentication: { type: 'api-key' },
        healthCheck: { enabled: true, intervalMs: 30000 },
        enabled: false,
      },
      {
        id: 'postgres',
        name: 'PostgreSQL MCP',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-postgres'],
        capabilities: { tools: true, resources: true, prompts: false },
        authentication: { type: 'none' },
        healthCheck: { enabled: true, intervalMs: 30000 },
        enabled: false,
      },
    ],
  },

  journeys: {
    definitions: [
      {
        id: 'first-time-onboarding',
        name: 'Welcome Onboarding',
        type: 'onboarding',
        enabled: true,
        steps: [
          { id: 'welcome', component: 'WelcomeStep', nextStep: 'model', analyticsEvent: 'onboarding_welcome' },
          { id: 'model', component: 'ModelStep', nextStep: 'permissions', analyticsEvent: 'onboarding_model' },
          { id: 'permissions', component: 'PermissionStep', nextStep: 'first-task', analyticsEvent: 'onboarding_permissions' },
          { id: 'first-task', component: 'FirstTaskStep', nextStep: 'done', analyticsEvent: 'onboarding_first_task' },
          { id: 'done', component: 'DoneStep', analyticsEvent: 'onboarding_complete' },
        ],
      },
    ],
    tips: [
      {
        id: 'keyboard-shortcuts',
        content: 'Use Ctrl+Shift+N to open a new window. Ctrl+Shift+A for Activity Dashboard.',
        trigger: 'app-start',
        frequencyCap: 3,
        dismissPersistence: true,
      },
    ],
    notifications: {
      channels: [
        { type: 'in-app', enabled: true },
        { type: 'os', enabled: true },
      ],
    },
  },

  export: {
    providers: [
      { id: 'markdown', name: 'Markdown', type: 'markdown', enabled: true },
      { id: 'html', name: 'HTML (Self-contained)', type: 'html', enabled: true },
      { id: 'json', name: 'JSON', type: 'json', enabled: true },
    ],
    storageBackend: { type: 'filesystem', config: { path: './exports' } },
    retentionDays: 30,
  },

  sessions: {
    enableFiltering: true,
    enableTagging: true,
    enableSearch: true,
    templates: [
      {
        id: 'blank',
        name: 'Blank Session',
        description: 'Start with a clean slate',
        initialMessages: [],
        enabledTools: [],
        subAgentAssignments: [],
        workspaceSetup: {},
      },
      {
        id: 'code-review',
        name: 'Code Review',
        description: 'Review code for quality and bugs',
        initialMessages: [{ role: 'system', content: 'You are conducting a thorough code review. Focus on: correctness, performance, security, readability, and maintainability.' }],
        enabledTools: ['read_file', 'write_file', 'search_files'],
        subAgentAssignments: ['@coder'],
        workspaceSetup: { workingDirectory: './workspace/code-review' },
      },
      {
        id: 'research',
        name: 'Deep Research',
        description: 'Conduct comprehensive research on a topic',
        initialMessages: [{ role: 'system', content: 'You are conducting deep research. Gather information from multiple sources, verify claims, and synthesize findings into a structured report.' }],
        enabledTools: ['search', 'browse', 'read_file'],
        subAgentAssignments: ['@researcher'],
        workspaceSetup: { workingDirectory: './workspace/research' },
      },
    ],
  },
};

export default defaultConfig;
