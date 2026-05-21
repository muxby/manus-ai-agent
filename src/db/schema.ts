


import { z } from 'zod';

export const SessionSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  created_at: z.number(),
  updated_at: z.number(),
  model_id: z.string(),
  total_tokens: z.number().default(0),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const MessageSchema = z.object({
  id: z.string(),
  session_id: z.string(),
  role: z.enum(['user', 'assistant', 'system', 'tool']),
  content: z.string(),
  created_at: z.number(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const ToolCallSchema = z.object({
  id: z.string(),
  session_id: z.string(),
  message_id: z.string(),
  tool_name: z.string(),
  input: z.record(z.string(), z.unknown()),
  output: z.record(z.string(), z.unknown()).nullable().optional(),
  status: z.string(),
  started_at: z.number(),
  completed_at: z.number().nullable().optional(),
  duration_ms: z.number().nullable().optional(),
  artifact_ids: z.array(z.string()).default([]),
});

export const ArtifactSchema = z.object({
  id: z.string(),
  session_id: z.string(),
  type: z.string(),
  filename: z.string(),
  filepath: z.string(),
  size_bytes: z.number(),
  mime_type: z.string(),
  created_at: z.number(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const ToolPermissionSchema = z.object({
  id: z.string(),
  tool_category: z.string(),
  granted: z.boolean(),
  granted_at: z.number(),
  scope: z.enum(['always', 'session', 'once']),
});

export const AuditLogSchema = z.object({
  id: z.string(),
  session_id: z.string().optional(),
  timestamp: z.number(),
  event_type: z.string(),
  actor: z.string().default('agent'),
  tool_name: z.string().optional(),
  input_hash: z.string().optional(),
  output_hash: z.string().optional(),
  file_path: z.string().optional(),
  url: z.string().optional(),
  permission_id: z.string().optional(),
  success: z.boolean().optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});

export type Session = z.infer<typeof SessionSchema>;
export type Message = z.infer<typeof MessageSchema>;
export type ToolCall = z.infer<typeof ToolCallSchema>;
export type Artifact = z.infer<typeof ArtifactSchema>;
export type ToolPermission = z.infer<typeof ToolPermissionSchema>;
export type AuditLog = z.infer<typeof AuditLogSchema>;

