/**
 * Unified Configuration Types
 * Task 16: Comprehensive Configuration Schema
 */

export interface PersonaConfig {
  id: string;
  name: string;
  description: string;
  tone: string;
  expertise: string[];
  behavioralConstraints: string[];
  systemPromptTemplate: string;
}

export interface ProviderCapability {
  streaming: boolean;
  vision: boolean;
  functionCalling: boolean;
  jsonMode: boolean;
  systemPrompt: boolean;
}

export interface ProviderEntry {
  id: string;
  name: string;
  defaultModel: string;
  availableModels: Array<{
    id: string;
    name: string;
    contextWindow?: number;
    pricing?: { input: number; output: number };
  }>;
  baseUrl?: string;
  apiKeyEnvVar: string;
  capabilities: ProviderCapability;
  requiresBaseUrl: boolean;
}

export interface SecretBackendConfig {
  type: 'os-keychain' | 'hashicorp-vault' | 'aws-secrets-manager' | 'azure-key-vault' | 'encrypted-file' | 'memory';
  options?: Record<string, unknown>;
}

export interface SecretMapping {
  provider: string;
  secretKey: string;
  description?: string;
}

export interface FeatureFlagMetadata {
  description: string;
  defaultValue: boolean;
  requiresRestart: boolean;
  allowedEnvironments: ('dev' | 'staging' | 'prod')[];
}

export interface FeatureFlagConfig {
  flags: Record<string, FeatureFlagMetadata>;
}

export interface SubAgentTemplateConfig {
  id: string;
  name: string;
  description: string;
  allowedTools: string[];
  deniedTools?: string[];
  systemPromptTemplate: string;
  maxIterations?: number;
  timeout?: number;
  modelOverride?: string;
  version: number;
}

export interface ToolManifest {
  name: string;
  category: string;
  description: string;
  version: string;
  entryPoint: string;
  schema: Record<string, unknown>;
  requiresConfirmation: boolean;
  isDestructive: boolean;
  permissions: string[];
  dependencies: string[];
  author?: string;
  tags?: string[];
}

export interface DatabaseProviderConfig {
  type: 'sqlite' | 'postgresql' | 'memory';
  connectionString?: string;
  path?: string;
  poolSize?: number;
  ssl?: boolean;
}

export interface VectorStoreProviderConfig {
  type: 'lancedb' | 'pinecone' | 'weaviate' | 'qdrant' | 'memory';
  connectionString?: string;
  path?: string;
  embeddingModel: string;
  embeddingDimension: number;
  apiKey?: string;
}

export interface SearchProviderConfig {
  id: string;
  name: string;
  type: 'duckduckgo-html' | 'duckduckgo-api' | 'google-custom' | 'bing' | 'brave' | 'serpapi' | 'searxng';
  apiKey?: string;
  baseUrl?: string;
  userAgent?: string;
  rateLimitRpm: number;
  retries: number;
  enabled: boolean;
}

export interface ContentExtractorConfig {
  id: string;
  name: string;
  type: 'raw-html' | 'readability' | 'jina-ai' | 'firecrawl' | 'css-selector';
  cssSelector?: string;
  apiKey?: string;
  baseUrl?: string;
  enabled: boolean;
}

export interface SandboxConfig {
  allowedRoots: string[];
  deniedPatterns: string[];
  defaultWorkingDirectory: string;
  executionTimeouts: {
    python: number;
    node: number;
    bash: number;
    browser: number;
    default: number;
  };
  environmentVariables: Record<string, string>;
}

export interface ThemeTokenConfig {
  colors: {
    primary: string;
    secondary: string;
    accent: string;
    success: string;
    warning: string;
    error: string;
    background: {
      base: string;
      elevated: string;
      overlay: string;
    };
    text: {
      primary: string;
      secondary: string;
      tertiary: string;
      inverse: string;
    };
    border: {
      subtle: string;
      focused: string;
    };
  };
  typography: {
    fontFamily: {
      ui: string;
      code: string;
      terminal: string;
    };
    fontSize: {
      xs: string;
      sm: string;
      base: string;
      lg: string;
      xl: string;
    };
  };
  spacing: Record<string, string>;
  borderRadius: Record<string, string>;
  animation: {
    fast: string;
    normal: string;
    slow: string;
  };
}

export interface ThemeConfig {
  id: string;
  name: string;
  modes: {
    dark: ThemeTokenConfig;
    light: ThemeTokenConfig;
    highContrast?: ThemeTokenConfig;
  };
}

export interface AgentLoopConfig {
  maxIterations: number;
  orchestratorMaxIterations: number;
  taskDecompositionThreshold: number;
  enableSelfCorrection: boolean;
  enableTaskDecomposition: boolean;
  reactFormatTemplate: string;
  orchestratorPromptTemplate: string;
  selfCorrectionPromptTemplate: string;
}

export interface BackendAdapterConfig {
  type: 'tauri' | 'electron' | 'node' | 'docker' | 'mock';
  commandMappings: Record<string, string>;
  options?: Record<string, unknown>;
}

export interface MCPServerConfig {
  id: string;
  name: string;
  transport: 'stdio' | 'sse' | 'websocket';
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  capabilities: {
    tools: boolean;
    resources: boolean;
    prompts: boolean;
  };
  authentication: {
    type: 'none' | 'api-key' | 'oauth';
    apiKey?: string;
  };
  healthCheck: {
    enabled: boolean;
    intervalMs: number;
  };
  enabled: boolean;
}

export interface JourneyStepConfig {
  id: string;
  component: string;
  validationRules?: Array<{
    field: string;
    condition: string;
    message: string;
  }>;
  skipConditions?: Array<{
    field: string;
    condition: string;
  }>;
  nextStep?: string;
  analyticsEvent?: string;
}

export interface JourneyConfig {
  id: string;
  name: string;
  type: 'onboarding' | 'feature-discovery' | 'tutorial' | 'migration';
  steps: JourneyStepConfig[];
  enabled: boolean;
}

export interface TipConfig {
  id: string;
  content: string;
  trigger: string;
  frequencyCap: number;
  dismissPersistence: boolean;
}

export interface NotificationChannelConfig {
  type: 'in-app' | 'os' | 'email' | 'slack-webhook';
  enabled: boolean;
  config?: Record<string, unknown>;
}

export interface ExportProviderConfig {
  id: string;
  name: string;
  type: 'markdown' | 'pdf' | 'html' | 'json' | 'csv' | 's3' | 'google-drive' | 'notion' | 'obsidian';
  enabled: boolean;
  config?: Record<string, unknown>;
}

export interface StorageBackendConfig {
  type: 'filesystem' | 's3' | 'database-blob';
  config?: Record<string, unknown>;
}

export interface SessionTemplateConfig {
  id: string;
  name: string;
  description: string;
  initialMessages: Array<{ role: string; content: string }>;
  enabledTools: string[];
  subAgentAssignments: string[];
  workspaceSetup: {
    workingDirectory?: string;
    filesToCreate?: Array<{ path: string; content: string }>;
  };
}

export interface UnifiedConfig {
  appName: string;
  appVersion: string;
  branding: {
    logo: string;
    favicon: string;
    appName: string;
    copyright: string;
  };
  persona: {
    defaultPersonaId: string;
    personas: PersonaConfig[];
    hotReload: boolean;
  };
  providers: {
    registry: ProviderEntry[];
    defaultProviderId: string;
  };
  secrets: {
    backend: SecretBackendConfig;
    serviceName: string;
    mappings: SecretMapping[];
  };
  features: FeatureFlagConfig;
  subAgents: {
    templates: SubAgentTemplateConfig[];
    templateDirectory: string;
    enableUserTemplates: boolean;
  };
  tools: {
    manifestDirectories: string[];
    builtinDirectory: string;
    lazyLoad: boolean;
    enableMarketplace: boolean;
  };
  database: {
    provider: DatabaseProviderConfig;
    tablePrefix: string;
    vectorStore: VectorStoreProviderConfig;
  };
  search: {
    providers: SearchProviderConfig[];
    defaultProviderId: string;
    contentExtractors: ContentExtractorConfig[];
    cacheInVectorStore: boolean;
  };
  sandbox: SandboxConfig;
  themes: {
    directory: string;
    defaultThemeId: string;
    enableUserThemes: boolean;
    enableEditor: boolean;
  };
  agent: AgentLoopConfig;
  backend: BackendAdapterConfig;
  mcp: {
    servers: MCPServerConfig[];
    enableRegistry: boolean;
  };
  journeys: {
    definitions: JourneyConfig[];
    tips: TipConfig[];
    notifications: {
      channels: NotificationChannelConfig[];
    };
  };
  export: {
    providers: ExportProviderConfig[];
    storageBackend: StorageBackendConfig;
    retentionDays: number;
  };
  sessions: {
    templates: SessionTemplateConfig[];
    enableFiltering: boolean;
    enableTagging: boolean;
    enableSearch: boolean;
  };
}
