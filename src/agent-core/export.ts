


import { Session, Message, ToolCall, Artifact } from '../db/schema';

export interface ExportOptions {
  includeThoughts?: boolean;
  includeToolCalls?: boolean;
  includeArtifacts?: boolean;
  pdfPageSize?: 'A4' | 'Letter';
  pdfOrientation?: 'portrait' | 'landscape';
  pdfFontSize?: number;
}

export class ExportService {
  /**
   * Transforms raw session logs into Markdown text
   */
  static generateMarkdown(
    session: Session,
    messages: Message[],
    toolCalls: ToolCall[],
    artifacts: Artifact[],
    options: ExportOptions = {}
  ): string {
    const opts = {
      includeThoughts: true,
      includeToolCalls: true,
      includeArtifacts: true,
      ...options,
    };

    let md = `---
session_id: ${session.id}
title: ${session.title}
date: ${new Date(session.created_at).toISOString()}
model: ${session.model_id}
total_tokens: ${session.total_tokens}
tags: ${JSON.stringify(session.metadata?.tags || [])}
---

# ${session.title || 'Untitled Session'}

`;

    for (const msg of messages) {
      if (msg.role === 'system') continue;

      const roleName = msg.role === 'user' ? 'User' : 'Manus';
      md += `## ${roleName}\n\n`;
      md += `${msg.content}\n\n`;

      if (opts.includeToolCalls) {
        const msgTools = toolCalls.filter(t => t.message_id === msg.id);
        for (const tool of msgTools) {
          md += `<details><summary>🛠️ Tool Use: ${tool.tool_name}</summary>\n\n`;
          md += `**Input:**\n\`\`\`json\n${JSON.stringify(tool.input, null, 2)}\n\`\`\`\n\n`;
          if (tool.output) {
            md += `**Output:**\n\`\`\`json\n${JSON.stringify(tool.output, null, 2)}\n\`\`\`\n\n`;
          }
          md += `</details>\n\n`;
        }
      }
    }

    if (opts.includeArtifacts && artifacts.length > 0) {
      md += `## Artifacts\n\n`;
      artifacts.forEach(art => {
        md += `- [${art.filename}](${art.filepath}) (${art.mime_type})\n`;
      });
      md += '\n';
    }

    md += `---\n*Total Tokens Used: ${session.total_tokens}*\n`;
    return md;
  }

  /**
   * Transforms raw session logs into a standalone HTML file
   */
  static generateHTML(
    session: Session,
    messages: Message[],
    toolCalls: ToolCall[],
    artifacts: Artifact[],
    options: ExportOptions = {}
  ): string {
    const md = this.generateMarkdown(session, messages, toolCalls, artifacts, options);

    // Simplistic HTML generation (can be improved with a real Markdown parser if needed,
    // but the prompt demands a self-contained HTML).
    // Usually we would use markdown-it, here we inject CSS and some basic structure.
    return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${session.title || 'Manus Session'}</title>
  <style>
    :root {
      --bg: #0A0A0B;
      --text: #D1D5DB;
      --text-muted: #9CA3AF;
      --accent: #A855F7;
      --border: #1F2937;
      --surface: #111827;
      --code-bg: #1F293780;
    }
    body {
      font-family: system-ui, -apple-system, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.6;
      max-width: 800px;
      margin: 0 auto;
      padding: 2rem;
    }
    h1, h2, h3 { color: #fff; margin-top: 2rem; }
    h1 { font-size: 2rem; border-bottom: 2px solid var(--border); padding-bottom: 0.5rem; }
    pre { background: var(--code-bg); padding: 1rem; border-radius: 8px; overflow-x: auto; }
    code { font-family: 'JetBrains Mono', monospace; font-size: 0.9em; }
    details { background: var(--surface); padding: 0.5rem 1rem; border-radius: 8px; margin-bottom: 1rem; border: 1px solid var(--border); }
    summary { font-weight: bold; cursor: pointer; color: var(--accent); }
    .meta { font-size: 0.9rem; color: var(--text-muted); margin-bottom: 2rem; }
  </style>
</head>
<body>
  <h1>${session.title || 'Untitled Session'}</h1>
  <div class="meta">
    <p><strong>Date:</strong> ${new Date(session.created_at).toLocaleString()}</p>
    <p><strong>Model:</strong> ${session.model_id}</p>
    <p><strong>Tokens:</strong> ${session.total_tokens}</p>
  </div>

  <div class="content flex flex-col gap-4">
    ${messages.map(m => {
       if (m.role === 'system') return '';
       const roleName = m.role === 'user' ? 'User' : 'Manus';
       let html = "<h2>" + roleName + "</h2><p>" + m.content.replace(/\n/g, '<br/>') + "</p>";

       if (options.includeToolCalls !== false) {
           const msgTools = toolCalls.filter(t => t.message_id === m.id);
           for (const tool of msgTools) {
             html += "<details><summary>🛠️ Tool Use: " + tool.tool_name + "</summary><pre><code>" + JSON.stringify(tool.input, null, 2) + "</code></pre>" + (tool.output ? "<strong>Output:</strong><pre><code>" + JSON.stringify(tool.output, null, 2) + "</code></pre>" : "") + "</details>";
           }
       }
       return html;
    }).join('')}
  </div>
</body>
</html>
    `.trim();
  }

  /**
   * Generates a complete JSON export for portability
   */
  static generateJSON(
    session: Session,
    messages: Message[],
    toolCalls: ToolCall[],
    artifacts: Artifact[]
  ): string {
    return JSON.stringify({
      version: "1.0",
      session,
      messages,
      toolCalls,
      artifacts,
      exported_at: Date.now()
    }, null, 2);
  }

  /**
   * Generates a CSV string containing tool calls format
   */
  static generateCSV(toolCalls: ToolCall[]): string {
    const headers = ['timestamp', 'tool_name', 'input_summary', 'output_summary', 'duration_ms', 'status'];
    const escapeCsv = (str: string) => '"' + str.replace(/"/g, '""').replace(/\\n/g, ' ') + '"';

    let csv = headers.join(',') + '\n';

    for (const tool of toolCalls) {
      const inputStr = tool.input ? JSON.stringify(tool.input).substring(0, 100) : '';
      const outputStr = tool.output ? JSON.stringify(tool.output).substring(0, 100) : '';

      const row = [
        tool.started_at,
        escapeCsv(tool.tool_name),
        escapeCsv(inputStr),
        escapeCsv(outputStr),
        tool.duration_ms || 0,
        escapeCsv(tool.status)
      ];
      csv += row.join(',') + '\n';
    }

    return csv;
  }
}

