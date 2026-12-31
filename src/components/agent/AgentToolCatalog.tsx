import { useSyncExternalStore } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { useAgentStore } from '../../store/useAgentStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { defaultUtilities } from '../../tools/utilityInput';
import { globalRegistry } from '../../tools/registry';
import { getWorkspace, subscribeWorkspace } from '../../tools/workspace';
import { getOutputFolder, subscribeOutputFolder } from '../../tools/workspace/output';
import { LOOPBACK_READ_DISCLOSURE } from '../../tools/loopbackReadDisclosure';
import type { Tool } from '../../tools/types';

function describeAccess(tool: Tool, hasWorkspace: boolean, hasOutput: boolean, isLocalModel: boolean) {
  if(tool.name==='Plugin.runSelectedRecipe')return {
    state:isLocalModel?'Explicit selected local text recipe':'Choose local Ollama for recipe tasks',
    detail:'Enable a data-only text recipe in Plugins, preview the input, and stage it from there. Run only after a one-time approval. No files, network, or plugin results to a model.'
  };
  if(tool.name==='Browser.readSelectedDocument')return {
    state:isLocalModel?'Explicit selected document task':'Choose local Ollama for document tasks',
    detail:'Review a bundled guide or numeric public RFC in Browser and stage one exact reference. Reading and sending an excerpt to the local model require separate one-use approvals.'
  };
  if(tool.name==='MCP.callSelectedLocal')return {
    state:isLocalModel?'Explicit selected local MCP task':'Choose local Ollama for MCP tasks',
    detail:'Discover one supported local MCP tool in Settings, validate its arguments, and prepare a task. Send an opaque reference. The exact selected call and eligible result transfer require separate one-time reviews. No automatically exposed server tools, credentials, remote endpoints or retry.',ready:false,
  };
  if(tool.name==='Workflow.runTextPreset')return {
    state:isLocalModel?'Explicit saved text preset task':'Choose local Ollama for presets',
    detail:'Use saved text workflow in the composer. One selected bounded text preset, exact input, one plan review and fresh review for each local operation. Supports literal conditions, bounded repeats, named snapshots and ordered joins. Eligible two-branch text transforms use dedicated workers. No input or diagram goes to the model.',ready:false,
  };
  if (tool.name === 'Memory.readNote') return {
    state: isLocalModel ? 'Explicit task note only' : 'Select local Ollama for notes',
    detail: 'Select one note in the composer. Exact text and recipient require one-time approval; edits or revocation end access. For model reporting: ' + LOOPBACK_READ_DISCLOSURE + ' The separate explicit local lookup does not send the note text back to the model.',
    ready: false,
  };

  if (tool.name === 'Attachments.readText') return {
    state: isLocalModel ? 'Task-scoped attachment' : 'Local Ollama required',
    detail: 'Attach a supported text file to a task. With the configured loopback Ollama service, each read needs one-time approval for that file and model. ' + LOOPBACK_READ_DISCLOSURE,
    ready: false,
  };

  if (tool.name === 'Workspace.readLines') return {
    state: !isLocalModel ? 'Select local Ollama for line reads' : hasWorkspace ? 'Selected file lines' : 'Choose a folder for line reads',
    detail: 'Selected file only, an exact 1–100 line range, one-time approval for the configured loopback Ollama recipient, and bounded text output. ' + LOOPBACK_READ_DISCLOSURE,
    ready: hasWorkspace && isLocalModel,
  };

  if (tool.name === 'Workspace.findLiteralLines') return {
    state: !isLocalModel ? 'Select local Ollama for literal search' : hasWorkspace ? 'Selected file literal search' : 'Choose a folder for literal search',
    detail: 'One exact selected relative file, a case-sensitive literal, and one-time approval for the configured loopback Ollama recipient. Only up to 64 matching line numbers and their count are returned, not line contents. ' + LOOPBACK_READ_DISCLOSURE,
    ready: hasWorkspace && isLocalModel,
  };

  if (tool.name === 'Workspace.listFiles' || tool.name === 'Workspace.readText') return {
    state: hasWorkspace ? 'Workspace selected' : 'Choose a workspace folder',
    detail: tool.name === 'Workspace.readText'
      ? 'Reads an eligible file only from the current selection. Approval is scoped to the file and selection. Text is sent to your configured model.'
      : 'Lists only eligible text file names in the current selection, with approval scoped to that selection.',
    ready: hasWorkspace,
  };

  if (tool.name === 'Workspace.createText') return {
    state: !isTauri() ? 'Desktop app only' : hasOutput ? 'Output folder selected' : 'Choose an output folder',
    detail: 'Creates one new text file (up to 4 KiB) after an exact preview and native confirmation. Never overwrites.',
    ready: hasOutput,
  };

  if (tool.name.startsWith('Workspace.')) return {
    state: 'Scoped workspace tool',
    detail: 'This tool has its own workspace selection and approval requirements. See its description.',
    ready: false,
  };

  if (defaultUtilities.includes(tool)) return {
    state: 'Registered',
    detail: 'Review the exact input each time. Allow once runs this utility locally and returns the result to the current task.',
    ready: true,
  };

  return {
    state: 'Registered',
    detail: 'Permission is checked when a task requests this tool. Manus prompts if no matching approval is already active.',
    ready: true,
  };
}

export const AgentToolCatalog = () => {
  const sessionId = useAgentStore(state => state.currentSessionId);
  const modelProvider = useSettingsStore(state => state.modelConfig.provider);
  // Subscribe to the actual capability, not to a persisted folder name or UI draft.
  const hasWorkspace = useSyncExternalStore(subscribeWorkspace, () => Boolean(getWorkspace(sessionId)));
  const hasOutput = useSyncExternalStore(subscribeOutputFolder, () => Boolean(getOutputFolder(sessionId)));
  const tools = globalRegistry.getAll();

  return (
    <div className="min-w-0 space-y-3 text-xs text-text-secondary">
      <p>
        These are the default agent tools. They run only from supported tasks with a configured model, required selections, and permission. This list does not run tools. Text-only mode does not use them.
      </p>
      <p className="text-text-tertiary">
        Browser automation, shell commands, and OS-wide file or desktop control are not available as default agent tools.
      </p>
      <ul aria-label="Default agent tools" className="space-y-2">
        {tools.map(tool => {
          const access = describeAccess(tool, hasWorkspace, hasOutput, modelProvider === 'ollama');
          return (
            <li key={tool.name} className="space-y-1.5 rounded-xl border border-border-subtle bg-bg-primary/50 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <code className="break-all font-semibold text-text-primary">{tool.name}</code>
                <span className={access.ready ? 'text-accent-teal' : 'text-text-tertiary'}>{access.state}</span>
              </div>
              <p className="break-words">{tool.description}</p>
              <p className="break-words text-text-tertiary">{access.detail}</p>
            </li>
          );
        })}
      </ul>
    </div>
  );
};
