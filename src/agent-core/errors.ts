


export class ManusError extends Error {
  code: string;
  userMessage: string;
  recoverable: boolean;
  suggestedAction?: string;

  constructor(message: string, code: string, userMessage: string, recoverable = false, suggestedAction?: string) {
    super(message);
    this.name = 'ManusError';
    this.code = code;
    this.userMessage = userMessage;
    this.recoverable = recoverable;
    this.suggestedAction = suggestedAction;
  }
}

export class AgentError extends ManusError {
  constructor(msg: string, umsg: string, rec = false, act?: string) {
    super(msg, 'AGENT_ERR', umsg, rec, act);
    this.name = 'AgentError';
  }
}
export class ToolError extends ManusError {
  constructor(msg: string, umsg: string, rec = false, act?: string) {
    super(msg, 'TOOL_ERR', umsg, rec, act);
    this.name = 'ToolError';
  }
}
export class NetworkError extends ManusError {
  constructor(msg: string, umsg: string, rec = true, act?: string) {
    super(msg, 'NETWORK_ERR', umsg, rec, act);
    this.name = 'NetworkError';
  }
}
export class PermissionError extends ManusError {
  constructor(msg: string, umsg: string, rec = true, act?: string) {
    super(msg, 'PERM_ERR', umsg, rec, act);
    this.name = 'PermissionError';
  }
}
export class StorageError extends ManusError {
  constructor(msg: string, umsg: string, rec = false, act?: string) {
    super(msg, 'STORAGE_ERR', umsg, rec, act);
    this.name = 'StorageError';
  }
}

