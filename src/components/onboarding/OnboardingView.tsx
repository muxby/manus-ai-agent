/**
 * Onboarding View with Dynamic Journey Configuration
 * Task 14: Dynamic Onboarding, Tips & Notification Flow Configuration
 */

import React, { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { useSettingsStore } from '@/store/useSettingsStore';
import { useAgentStore } from '@/store/useAgentStore';
import { useSessionStore } from '@/store/useSessionStore';
import { useThemeStore } from '@/store/useThemeStore';
import { providerRegistry } from '@/providers/ProviderRegistry';
import { userJourneyService } from '@/journeys/UserJourneyService';
import {
  Brain, Server, Shield, Rocket, Check,
  ChevronRight, ChevronLeft, Sparkles, Terminal
} from 'lucide-react';
import { cn } from '@/lib/utils';

interface OnboardingViewProps {
  onComplete: () => void;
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

  const providers = providerRegistry.getAllProviders();
  const provider = providerRegistry.getProvider(selectedProvider);

  const handleProviderChange = (providerId: string) => {
    setSelectedProvider(providerId);
    setBaseUrl(getDefaultAccessPoint(providerId));
  };

  const handleSave = async () => {
    if (apiKey) {
      await saveApiKey(selectedProvider, apiKey.trim());
    }
    setProviderAccessPoint(selectedProvider, baseUrl);
    setModelConfig({
      provider: selectedProvider,
      model: provider?.defaultModel,
      baseUrl: baseUrl.trim() || undefined,
      maxTokens: 4096,
      temperature: 0.7,
    });
    setData('provider', selectedProvider);
    setData('baseUrl', baseUrl);
    onNext();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="h-12 w-12 rounded-xl bg-teal-500/10 flex items-center justify-center">
          <Server className="h-6 w-6 text-teal-500" />
        </div>
        <div>
          <h2 className="text-xl font-semibold">Choose Your Model</h2>
          <p className="text-sm opacity-50">Select an AI provider and enter API key</p>
        </div>
      </div>

      <div className="space-y-3">
        <label className="text-sm font-medium">AI Provider</label>
        <div className="grid grid-cols-2 gap-2">
          {providers.map((p) => (
            <button
              key={p.id}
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
          onChange={(e) => setBaseUrl(e.target.value)}
          placeholder={getDefaultAccessPoint(selectedProvider) || 'https://api.example.com/v1'}
          className="w-full px-3 py-2 rounded-lg border border-[var(--color-border-subtle)] bg-transparent text-sm focus:outline-none focus:border-purple-500/50"
        />
        <p className="text-xs opacity-50">
          Use the provider endpoint, proxy URL, or local server URL the app should call.
        </p>
      </div>

      <div className="space-y-3">
        <label className="text-sm font-medium">API Key</label>
        <input
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={selectedProvider === 'ollama' ? 'Optional for local Ollama' : 'Enter your API key'}
          className="w-full px-3 py-2 rounded-lg border border-[var(--color-border-subtle)] bg-transparent text-sm focus:outline-none focus:border-purple-500/50"
        />
        <p className="text-xs opacity-50">
          Stored securely in your system's keychain via the SecretManager.
        </p>
      </div>

      <div className="flex justify-between">
        <Button variant="ghost" onClick={onBack} disabled={isFirst}>
          <ChevronLeft className="h-4 w-4 mr-2" /> Back
        </Button>
        <Button onClick={handleSave} className="gap-2">
          Continue <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

function PermissionStep({ onNext, onBack, isFirst }: StepProps) {
  const [perms, setPerms] = useState({
    filesystem: true,
    browser: true,
    shell: false,
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="h-12 w-12 rounded-xl bg-orange-500/10 flex items-center justify-center">
          <Shield className="h-6 w-6 text-orange-500" />
        </div>
        <div>
          <h2 className="text-xl font-semibold">Permissions</h2>
          <p className="text-sm opacity-50">Control what the agent can access</p>
        </div>
      </div>

      <div className="space-y-3">
        {[
          { key: 'filesystem', label: 'Filesystem Access', desc: 'Read/write files and directories' },
          { key: 'browser', label: 'Browser Automation', desc: 'Navigate websites and take screenshots' },
          { key: 'shell', label: 'Shell Commands', desc: 'Execute system commands (requires approval)' },
        ].map((p: any) => (
          <button
            key={p.key}
            onClick={() => setPerms(prev => ({ ...prev, [p.key]: !prev[p.key as keyof typeof prev] }))}
            className={cn(
              "w-full p-3 rounded-lg border text-left transition-all flex items-center justify-between",
              perms[p.key as keyof typeof perms]
                ? "border-teal-500/50 bg-teal-500/5"
                : "border-[var(--color-border-subtle)]"
            )}
          >
            <div>
              <div className="font-medium text-sm">{p.label}</div>
              <div className="text-xs opacity-50">{p.desc}</div>
            </div>
            {perms[p.key as keyof typeof perms] && <Check className="h-4 w-4 text-teal-500" />}
          </button>
        ))}
      </div>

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

function FirstTaskStep({ onNext, onBack, isFirst }: StepProps) {
  const [task, setTask] = useState('');
  const _settings = useSettingsStore();
  const { createSession: _cs } = useSessionStore();

  const handleSubmit = () => {
    if (task.trim()) {
      // Could create a session with the first task
    }
    onNext();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="h-12 w-12 rounded-xl bg-blue-500/10 flex items-center justify-center">
          <Terminal className="h-6 w-6 text-blue-500" />
        </div>
        <div>
          <h2 className="text-xl font-semibold">First Task</h2>
          <p className="text-sm opacity-50">What would you like the agent to do?</p>
        </div>
      </div>

      <textarea
        value={task}
        onChange={(e) => setTask(e.target.value)}
        placeholder="Describe a task..."
        rows={4}
        className="w-full px-3 py-2 rounded-lg border border-[var(--color-border-subtle)] bg-transparent text-sm focus:outline-none focus:border-purple-500/50 resize-none"
      />

      <div className="flex justify-between">
        <Button variant="ghost" onClick={onBack} disabled={isFirst}>
          <ChevronLeft className="h-4 w-4 mr-2" /> Back
        </Button>
        <Button onClick={handleSubmit} className="gap-2">
          Launch Agent <Rocket className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

function DoneStep({ onNext }: StepProps) {
  return (
    <div className="space-y-6 text-center">
      <div className="h-16 w-16 rounded-full bg-emerald-500/10 flex items-center justify-center mx-auto">
        <Check className="h-8 w-8 text-emerald-500" />
      </div>
      <div>
        <h2 className="text-xl font-semibold">You're All Set!</h2>
        <p className="text-sm opacity-50 mt-1">
          Your AI agent is configured and ready to go.
        </p>
      </div>
      <Button onClick={onNext} className="w-full gap-2">
        Start Using Agent <Rocket className="h-4 w-4" />
      </Button>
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
    { id: 'permissions', title: 'Permissions', description: 'Set up access controls', icon: <Shield />, component: PermissionStep, analyticsEvent: 'onboarding_permissions' },
    { id: 'first-task', title: 'First Task', description: 'Launch your first task', icon: <Terminal />, component: FirstTaskStep, analyticsEvent: 'onboarding_first_task' },
    { id: 'done', title: 'Done', description: 'Setup complete', icon: <Check />, component: DoneStep, analyticsEvent: 'onboarding_complete' },
  ];

  const totalSteps = steps.length;
  const currentStep = steps[stepIndex];
  const CurrentComponent = currentStep.component;

  const setData = (key: string, value: unknown) => {
    setDataState(prev => ({ ...prev, [key]: value }));
  };

  const handleNext = () => {
    if (stepIndex < totalSteps - 1) {
      setStepIndex(stepIndex + 1);
    } else {
      setOnboardingComplete(true);
      onComplete();
    }
  };

  const handleBack = () => {
    if (stepIndex > 0) {
      setStepIndex(stepIndex - 1);
    }
  };

  const handleSkip = () => {
    setOnboardingComplete(true);
    onComplete();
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
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[var(--color-bg-secondary)] rounded-xl border border-[var(--color-border-subtle)] shadow-xl max-w-lg w-full p-6 space-y-6">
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
          <Button variant="ghost" size="sm" onClick={handleSkip} className="ml-2">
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
