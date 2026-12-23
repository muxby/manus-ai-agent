/**
 * Onboarding View with Dynamic Journey Configuration
 * Task 14: Dynamic Onboarding, Tips & Notification Flow Configuration
 */

import React, { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { useSettingsStore } from '@/store/useSettingsStore';
import { useAgentStore } from '@/store/useAgentStore';
import { useThemeStore } from '@/store/useThemeStore';
import { canUseDesktopVault } from '@/secrets/SecretManager';
import { providerRegistry } from '@/providers/ProviderRegistry';
import { discoverOllamaModels, OllamaCatalogError, providerAccessPoint } from '@/providers/localOllama';
import { userJourneyService } from '@/journeys/UserJourneyService';
import {
  Brain, Server, Shield, Rocket, Check,
  ChevronRight, ChevronLeft, Sparkles, Terminal
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { isRuntimeProvider, requireRuntimeProvider } from '@/providers/runtimeProviders';


interface OnboardingViewProps {
  onComplete: (draft?: string) => void;
}

interface StepConfig {
  id: string;
  title: string;
  description: string;
  icon: React.ReactNode;
  component: React.FC<StepProps>;
  field?: string;
  condition?: string;
  analyticsEvent?: string;
}

interface StepProps {
  onNext: () => void;
  onBack: () => void;
  isFirst: boolean;
  isLast: boolean;
  data: Record<string, unknown>;
  setData: (key: string, value: unknown) => void;
}

function getDefaultAccessPoint(providerId: string): string {
  const provider = providerRegistry.getProvider(providerId);
  if (provider?.baseUrl) return provider.baseUrl;

  switch (providerId) {
    case 'anthropic':
      return 'https://api.anthropic.com';
    case 'openai':
      return 'https://api.openai.com/v1';
    case 'google':
      return 'https://generativelanguage.googleapis.com';
    default:
      return '';
  }
}

function WelcomeStep({ onNext, isFirst }: StepProps) {
  const config = providerRegistry.getProvider('anthropic');
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <div className="h-12 w-12 rounded-xl bg-purple-500/10 flex items-center justify-center">
          <Sparkles className="h-6 w-6 text-purple-500" />
        </div>
        <div>
          <h2 className="text-xl font-semibold">Welcome to AI Agent</h2>
          <p className="text-sm opacity-50">Your autonomous AI assistant</p>
        </div>
      </div>
      <p className="text-sm leading-relaxed opacity-70">
        Set up your AI agent in a few simple steps. This assistant uses
        configurable LLM providers to research, code, analyze, and create.
      </p>
      <div className="flex justify-end">
        <Button onClick={onNext} className="gap-2">
          Get Started <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

function ModelStep({ onNext, onBack, isFirst, data, setData }: StepProps) {
  const [selectedProvider, setSelectedProvider] = useState((data.provider as string) || 'anthropic');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(
    (data.baseUrl as string) || getDefaultAccessPoint((data.provider as string) || 'anthropic')
  );
  const { setApiKey: saveApiKey, setModelConfig, setProviderAccessPoint } = useSettingsStore();
  const [localModels, setLocalModels] = useState<string[]>([]);
  const [localModel, setLocalModel] = useState((data.model as string) ?? '');
  const [status, setStatus] = useState('');
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);

  const providers = providerRegistry.getAllProviders().filter(entry => isRuntimeProvider(entry.id));
  const provider = providerRegistry.getProvider(selectedProvider);
  const isLocal = selectedProvider === 'ollama';

  const handleProviderChange = (providerId: string) => {
    setSelectedProvider(providerId);
    setBaseUrl(getDefaultAccessPoint(providerId));
    setApiKey('');
    setLocalModels([]);
    setLocalModel('');
    setStatus('');
  };

  const findLocal = async () => {
    setScanning(true);
    setLocalModels([]);
    setLocalModel('');
    setStatus('');
    try {
      const models = await discoverOllamaModels(baseUrl);
      setLocalModels(models);
      if (models.length === 1) setLocalModel(models[0]);
      setStatus(models.length ? `Found ${models.length} local model(s).` :
        'Ollama is running, but no models are installed. Pull a model and scan again.');
    } catch (error) {
      setStatus(error instanceof OllamaCatalogError ? error.message : 'Could not reach Ollama. Make sure it is running, or use the Windows troubleshooting steps under Settings → AI Models.');
    } finally {
      setScanning(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setStatus('');
    try {
      requireRuntimeProvider(selectedProvider);
      const accessPoint = providerAccessPoint(baseUrl, selectedProvider);
      if (!isLocal && apiKey.trim()) await saveApiKey(selectedProvider, apiKey.trim());
      const model = isLocal ? localModel : provider?.defaultModel;
      setProviderAccessPoint(selectedProvider, accessPoint);
      setModelConfig({
        provider: selectedProvider,
        model,
        baseUrl: accessPoint || undefined,
        maxTokens: 4096,
        temperature: 0.7,
      });
      setData('provider', selectedProvider);
      setData('baseUrl', accessPoint);
      setData('model', model);
      onNext();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not save the provider settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="h-12 w-12 rounded-xl bg-teal-500/10 flex items-center justify-center">
          <Server className="h-6 w-6 text-teal-500" />
        </div>
        <div>
          <h2 className="text-xl font-semibold">Choose Your Model</h2>
          <p className="text-sm opacity-50">Use Ollama without a key, or configure a cloud provider</p>
        </div>
      </div>

      <div className="space-y-3">
        <label className="text-sm font-medium">AI Provider</label>
        <div className="grid grid-cols-2 gap-2">
          {providers.map((p) => (
            <button
              key={p.id}
              disabled={scanning || saving}
              onClick={() => handleProviderChange(p.id)}
              className={cn(
                "p-3 rounded-lg border text-left transition-all",
                selectedProvider === p.id
                  ? "border-purple-500/50 bg-purple-500/5"
                  : "border-[var(--color-border-subtle)] hover:border-purple-500/30"
              )}
            >
              <div className="font-medium text-sm">{p.name}</div>
              <div className="text-xs opacity-50">{p.defaultModel}</div>
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-3">
        <label className="text-sm font-medium">API Access Point</label>
        <input
          type="text"
          value={baseUrl}
          disabled={scanning || saving}
          onChange={(e) => {
            setBaseUrl(e.target.value);
            if (isLocal) { setLocalModels([]); setLocalModel(''); setStatus(''); }
          }}
          placeholder={getDefaultAccessPoint(selectedProvider) || 'https://api.example.com/v1'}
          className="w-full px-3 py-2 rounded-lg border border-[var(--color-border-subtle)] bg-transparent text-sm focus:outline-none focus:border-purple-500/50"
        />
        <p className="text-xs opacity-50">
          For cloud keys use the official provider access point. For Ollama use a loopback URL on this computer.
        </p>
      </div>

      {isLocal ? (
        <div className="space-y-2">
          <p className="text-sm opacity-70">No API key is needed. Install and open Ollama, then run <code>ollama pull qwen2.5:1.5b</code> in PowerShell or Terminal.</p>
          <Button type="button" variant="outline" disabled={scanning || saving} onClick={findLocal}>
            {scanning ? 'Looking for local models…' : 'Find Ollama models'}
          </Button>
          {localModels.length > 0 && (
            <select aria-label="Choose a local Ollama model" value={localModel}
              onChange={event => setLocalModel(event.target.value)}
              className="block w-full rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-2 text-sm text-text-primary">
              <option value="" disabled>Choose a local model</option>
              {localModels.map(model => <option key={model} value={model}>{model}</option>)}
            </select>
          )}
        </div>
      ) : (
        <div className="space-y-3">
        <label className="text-sm font-medium">API Key</label>
        <input
          type="password"
          disabled={!canUseDesktopVault()}
          aria-label="Cloud API key"
          autoComplete="off"
          spellCheck={false}
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder="Enter your API key"
          className="w-full px-3 py-2 rounded-lg border border-[var(--color-border-subtle)] bg-transparent text-sm focus:outline-none focus:border-purple-500/50"
        />
        <p className="text-xs opacity-50">
          {canUseDesktopVault() ? 'Stored in your OS keychain when you choose Continue.' : 'Key storage is unavailable here. Use the installed app with the OS keychain, or choose Ollama without a key.'}
        </p>
      </div>
      )}
      {status && <p role="status" className="text-sm text-text-secondary">{status}</p>}
      <div className="flex justify-between">
        <Button variant="ghost" onClick={onBack} disabled={isFirst}>
          <ChevronLeft className="h-4 w-4 mr-2" /> Back
        </Button>
        <Button onClick={handleSave} disabled={saving || scanning || (isLocal && !localModel)} className="gap-2">
          Continue <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

function PermissionStep({ onNext, onBack, isFirst }: StepProps) {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="h-12 w-12 rounded-xl bg-orange-500/10 flex items-center justify-center">
          <Shield className="h-6 w-6 text-orange-500" />
        </div>
        <div>
          <h2 className="text-xl font-semibold">Permissions</h2>
          <p className="text-sm opacity-70">Setup does not grant the agent access to your files or desktop.</p>
        </div>
      </div>

      <ul className="space-y-3">
        {[
          { label: 'Read files you select', desc: 'Connect a workspace folder yourself. When Manus asks to read a file, it shows which model would receive the text. Attachments require separate, one-time approval and local Ollama.' },
          { label: 'Create a new text file', desc: 'In the desktop app, choose an output folder and approve the exact text and destination. A separate system confirmation is required. Existing files are not overwritten.' },
          { label: 'Browser, shell, and desktop input', desc: 'The default agent cannot run shell commands, browse websites, or control the mouse or keyboard.' },
        ].map(({label,desc}) => (
          <li key={label} className="rounded-lg border border-[var(--color-border-subtle)] p-3">
            <p className="font-medium text-sm">{label}</p>
            <p className="text-xs opacity-70">{desc}</p>
          </li>
        ))}
      </ul>

      <div className="flex justify-between">
        <Button variant="ghost" onClick={onBack} disabled={isFirst}>
          <ChevronLeft className="h-4 w-4 mr-2" /> Back
        </Button>
        <Button onClick={onNext} className="gap-2">
          Continue <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

function FirstTaskStep({ onNext, onBack, isFirst, data, setData }: StepProps) {
  const task = typeof data.firstTaskDraft === 'string' ? data.firstTaskDraft : '';

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="h-12 w-12 rounded-xl bg-blue-500/10 flex items-center justify-center">
          <Terminal className="h-6 w-6 text-blue-500" />
        </div>
        <div>
          <h2 className="text-xl font-semibold">First Task</h2>
          <p className="text-sm opacity-70">Optional. Your text is kept as a draft in the workspace. Nothing is sent until you submit it there.</p>
        </div>
      </div>

      <textarea
        value={task}
        onChange={(e) => setData('firstTaskDraft', e.target.value)}
        aria-label="First task draft"
        placeholder="Describe a task..."
        rows={4}
        className="w-full px-3 py-2 rounded-lg border border-[var(--color-border-subtle)] bg-transparent text-sm focus:outline-none focus:border-purple-500/50 resize-none"
      />

      <div className="flex justify-between">
        <Button variant="ghost" onClick={onBack} disabled={isFirst}>
          <ChevronLeft className="h-4 w-4 mr-2" /> Back
        </Button>
        <Button onClick={onNext} className="gap-2">
          Review setup <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

function DoneStep({ onNext, onBack, data }: StepProps) {
  const hasDraft = typeof data.firstTaskDraft === 'string' && data.firstTaskDraft.trim().length > 0;
  return (
    <div className="space-y-6 text-center">
      <div className="h-16 w-16 rounded-full bg-emerald-500/10 flex items-center justify-center mx-auto">
        <Check className="h-8 w-8 text-emerald-500" />
      </div>
      <div>
        <h2 className="text-xl font-semibold">You're All Set!</h2>
        <p className="text-sm opacity-50 mt-1">
          {hasDraft ? 'Your draft will open in the workspace for you to review and send.' : 'Setup is complete. You can start a task in the workspace.'}
        </p>
      </div>
      <div className="flex justify-between gap-2">
        <Button variant="ghost" onClick={onBack}>Back</Button>
        <Button onClick={onNext} className="gap-2">
          {hasDraft ? 'Open workspace with draft' : 'Open workspace'} <Rocket className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

export function OnboardingView({ onComplete }: OnboardingViewProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [data, setDataState] = useState<Record<string, unknown>>({});
  const { setOnboardingComplete } = useSettingsStore();
  const { setView } = useAgentStore();

  // Use dynamic journey configuration instead of hardcoded steps
  const journey = userJourneyService.getOnboardingJourney();
  const steps: StepConfig[] = [
    { id: 'welcome', title: 'Welcome', description: 'Introduction to AI Agent', icon: <Sparkles />, component: WelcomeStep, analyticsEvent: 'onboarding_welcome' },
    { id: 'model', title: 'Model', description: 'Choose your AI model', icon: <Server />, component: ModelStep, analyticsEvent: 'onboarding_model' },
    { id: 'permissions', title: 'Permissions', description: 'Review how approvals work', icon: <Shield />, component: PermissionStep, analyticsEvent: 'onboarding_permissions' },
    { id: 'first-task', title: 'First Task', description: 'Draft an optional first task', icon: <Terminal />, component: FirstTaskStep, analyticsEvent: 'onboarding_first_task' },
    { id: 'done', title: 'Done', description: 'Setup complete', icon: <Check />, component: DoneStep, analyticsEvent: 'onboarding_complete' },
  ];

  const totalSteps = steps.length;
  const currentStep = steps[stepIndex];
  const CurrentComponent = currentStep.component;

  const setData = (key: string, value: unknown) => {
    setDataState(prev => ({ ...prev, [key]: value }));
  };

  const complete = () => {
    const draft = typeof data.firstTaskDraft === 'string' && data.firstTaskDraft.trim() ? data.firstTaskDraft : undefined;
    setOnboardingComplete(true);
    onComplete(draft);
  };

  const handleNext = () => {
    if (stepIndex < totalSteps - 1) {
      setStepIndex(stepIndex + 1);
    } else {
      complete();
    }
  };

  const handleBack = () => {
    if (stepIndex > 0) {
      setStepIndex(stepIndex - 1);
    }
  };

  const handleOpenSettings = () => {
    try {
      window.localStorage.setItem('manus-settings-category', 'setup');
    } catch {
      // ignore storage failures
    }
    setView('settings');
  };

  return (
    <div className="absolute inset-0 z-50 flex flex-col overflow-y-auto bg-black/50 p-4 backdrop-blur-sm">
      <div className="m-auto w-full max-w-lg shrink-0 space-y-6 rounded-xl border border-[var(--color-border-subtle)] bg-[var(--color-bg-secondary)] p-6 shadow-xl">
        {/* Progress bar */}
        <div className="flex items-center gap-2 mb-4">
          {steps.map((step, i) => (
            <div key={step.id} className="flex-1 flex items-center gap-1">
              <div
                className={cn(
                  "h-2 flex-1 rounded-full transition-all",
                  i <= stepIndex ? "bg-purple-500" : "bg-[var(--color-bg-primary)]"
                )}
              />
            </div>
          ))}
          <span className="text-xs opacity-50 ml-2 shrink-0">
            {stepIndex + 1}/{totalSteps}
          </span>
          <Button variant="ghost" size="sm" onClick={complete} className="ml-2">
            Skip Setup
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleOpenSettings}
            className="ml-1"
          >
            Settings
          </Button>
        </div>

        <CurrentComponent
          onNext={handleNext}
          onBack={handleBack}
          isFirst={stepIndex === 0}
          isLast={stepIndex === totalSteps - 1}
          data={data}
          setData={setData}
        />
      </div>
    </div>
  );
}
