/**
 * Onboarding View with Dynamic Journey Configuration
 * Task 14: Dynamic Onboarding, Tips & Notification Flow Configuration
 */

import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { useSettingsStore } from '@/store/useSettingsStore';
import { useAgentStore } from '@/store/useAgentStore';
import { canUseDesktopVault } from '@/secrets/SecretManager';
import { providerRegistry } from '@/providers/ProviderRegistry';
import { discoverOllamaCatalog, checkOllamaAvailability, OllamaCatalogError, OllamaProbeOwner, ollamaCatalogMessage, selectedOllamaTag } from '@/providers/localOllama';
import { userJourneyService } from '@/journeys/UserJourneyService';
import {
  Server, Shield, Rocket, Check,
  ChevronRight, ChevronLeft, Sparkles, Terminal
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { isRuntimeProvider, requireRuntimeProvider } from '@/providers/runtimeProviders';
import { defaultWizardAccessPoint, discoveredSelection, SetupScanOwner, usableLocalModel, wizardEndpoint, wizardModelDraft, type WizardCatalog, type WizardLocalChoice } from './modelSetupDraft';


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
  onSavingChange?: (saving: boolean) => void;
}

function WelcomeStep({ onNext, isFirst }: StepProps) {
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <div className="h-12 w-12 rounded-xl bg-purple-500/10 flex items-center justify-center">
          <Sparkles className="h-6 w-6 text-purple-500" />
        </div>
        <div>
          <h2 data-setup-heading tabIndex={-1} className="text-xl font-semibold focus:outline-none">Welcome to AI Agent</h2>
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

function ModelStep({ onNext, onBack, isFirst, setData, onSavingChange }: StepProps) {
  const [initial] = useState(() => {
    const saved=useSettingsStore.getState();
    return wizardModelDraft(saved.modelConfig,saved.providerAccessPoints);
  });
  const [selectedProvider,setSelectedProvider]=useState(initial.provider);
  const [baseUrl,setBaseUrl]=useState(initial.baseUrl);
  const [endpointRepairRequired,setEndpointRepairRequired]=useState(initial.requiresExplicitEndpoint===true);
  const [cloudModel,setCloudModel]=useState(initial.cloudModel);
  const [apiKey,setApiKey]=useState('');
  const { setApiKey:saveApiKey,setModelConfig,setProviderAccessPoint,apiKeys }=useSettingsStore();
  const [catalog,setCatalog]=useState<WizardCatalog>();
  const [localChoice,setLocalChoice]=useState<WizardLocalChoice|undefined>(initial.localChoice);
  const [status,setStatus]=useState('');
  const [scanning,setScanning]=useState(false);
  const [saving,setSaving]=useState(false);
  const scanOwner=useRef(new SetupScanOwner());
  const saveOwner=useRef(new OllamaProbeOwner()).current;
  const previousChoice=useRef<WizardLocalChoice|undefined>(undefined);
  const mounted=useRef(false);
  const savingRef=useRef(false);

  useEffect(()=>{
    mounted.current=true;
    return ()=>{mounted.current=false;scanOwner.current.cancel();saveOwner.cancel();};
  },[saveOwner]);

  const providers=providerRegistry.getAllProviders().filter(entry=>isRuntimeProvider(entry.id));
  const isLocal=selectedProvider==='ollama';
  let endpoint:string|undefined, endpointError='';
  try{endpoint=wizardEndpoint(selectedProvider,baseUrl,endpointRepairRequired);}
  catch(error){endpointError=error instanceof Error?error.message:'Choose a valid provider access point.';}
  const localModel=usableLocalModel(localChoice,endpoint);
  const names=catalog?.endpoint===endpoint?catalog?.names??[]:[];
  const localOptions=localModel&&!names.includes(localModel)?[localModel,...names]:names;
  const vaultAvailable=canUseDesktopVault();

  const handleProviderChange=(providerId:string)=>{
    if(savingRef.current||providerId===selectedProvider)return;
    scanOwner.current.cancel();setScanning(false);
    const state=useSettingsStore.getState();
    const draft=wizardModelDraft(state.modelConfig,state.providerAccessPoints,providerId);
    setSelectedProvider(draft.provider);setBaseUrl(draft.baseUrl);setEndpointRepairRequired(draft.requiresExplicitEndpoint===true);setCloudModel(draft.cloudModel);
    setApiKey('');setCatalog(undefined);setLocalChoice(draft.localChoice);setStatus('');
  };

  const handleEndpointChange=(value:string)=>{
    if(savingRef.current)return;
    scanOwner.current.cancel();setScanning(false);setBaseUrl(value);
    // An altered endpoint cannot inherit the previous catalog or model.
    if(isLocal){setCatalog(undefined);setLocalChoice(undefined);}
    setStatus('');
  };

  const cancelScan=()=>{
    if(!scanOwner.current.cancel())return;
    setScanning(false);setCatalog(undefined);
    const previous=previousChoice.current;
    setLocalChoice(previous?.endpoint===endpoint?{...previous,kind:'retained'}:undefined);
    setStatus('Scan cancelled. No new model availability was verified.');
  };

  const findLocal=async()=>{
    if(!isLocal||savingRef.current)return;
    if(endpoint===undefined){setStatus(endpointError);return;}
    const ticket=scanOwner.current.begin(endpoint);
    if(!ticket)return;
    previousChoice.current=localChoice;
    setScanning(true);setCatalog(undefined);setLocalChoice(undefined);setStatus('');
    try{
      const discovered=await discoverOllamaCatalog(ticket.endpoint,ticket.controller.signal);
      if(!mounted.current||!scanOwner.current.owns(ticket))return;
      setCatalog({endpoint:ticket.endpoint,names:discovered.tags});
      setLocalChoice(discoveredSelection(discovered.tags,ticket.endpoint,previousChoice.current));
      setStatus(ollamaCatalogMessage(discovered));
    }catch(error){
      if(!mounted.current||!scanOwner.current.owns(ticket))return;
      setStatus(error instanceof OllamaCatalogError?error.message:
        'Could not reach Ollama. Make sure it is running, or use Settings → AI Models for troubleshooting.');
    }finally{
      if(mounted.current&&scanOwner.current.finish(ticket))setScanning(false);
    }
  };

  const handleSave=async()=>{
    if(savingRef.current||scanning||endpoint===undefined||!(isLocal?localModel:cloudModel))return;
    const request=saveOwner.begin();
    savingRef.current=true;setSaving(true);onSavingChange?.(true);setStatus('');
    try{
      const provider=requireRuntimeProvider(selectedProvider);
      const accessPoint=wizardEndpoint(provider,baseUrl,endpointRepairRequired);
      const model=isLocal?selectedOllamaTag(usableLocalModel(localChoice,accessPoint)):cloudModel;
      if(!model)throw Error('Choose a model for this access point.');
      if(isLocal){
        setStatus('Checking the selected Ollama model tag before saving…');
        const available=await checkOllamaAvailability(accessPoint,model,request.signal);
        if(!mounted.current||!saveOwner.current(request))return;
        if(available.kind!=='available'){setStatus(available.message);return;}
      }else if(apiKey.trim()){
        if(!vaultAvailable)throw Error('Key storage is unavailable here. Use the installed desktop app.');
        await saveApiKey(provider,apiKey.trim());
      }
      // An explicitly started keychain save may complete even if the wizard
      // is left. Never advance a discarded wizard or overwrite new settings
      // with its later completion.
      if(!mounted.current||!saveOwner.current(request))return;
      setProviderAccessPoint(provider,accessPoint);
      setModelConfig({provider,model,baseUrl:accessPoint||undefined});
      setData('provider',provider);setData('baseUrl',accessPoint);setData('model',model);
      onNext();
    }catch(error){
      if(mounted.current&&saveOwner.current(request))setStatus(error instanceof Error?error.message:'Could not save the provider settings.');
    }finally{
      savingRef.current=false;
      if(mounted.current&&saveOwner.current(request)){setSaving(false);onSavingChange?.(false);}
      saveOwner.finish(request);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="h-12 w-12 rounded-xl bg-teal-500/10 flex items-center justify-center">
          <Server className="h-6 w-6 text-teal-500" />
        </div>
        <div>
          <h2 data-setup-heading tabIndex={-1} className="text-xl font-semibold focus:outline-none">Choose Your Model</h2>
          <p className="text-sm opacity-50">Use Ollama without a key, or configure a cloud provider</p>
        </div>
      </div>

      <div className="space-y-3">
        <div id="wizard-provider-label" className="text-sm font-medium">AI Provider</div>
        <div role="group" aria-labelledby="wizard-provider-label" className="grid grid-cols-2 gap-2">
          {providers.map(p=>(
            <button
              key={p.id}
              type="button"
              aria-pressed={selectedProvider===p.id}
              disabled={scanning||saving}
              onClick={()=>handleProviderChange(p.id)}
              className={cn(
                "p-3 rounded-lg border text-left transition-all",
                selectedProvider===p.id?"border-purple-500/50 bg-purple-500/5":"border-[var(--color-border-subtle)] hover:border-purple-500/30"
              )}
            >
              <div className="font-medium text-sm">{p.name}</div>
              <div className="text-xs opacity-50">{selectedProvider===p.id?(isLocal?localModel||p.defaultModel:cloudModel):p.defaultModel}</div>
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-3">
        <label htmlFor="wizard-access-point" className="text-sm font-medium">API Access Point</label>
        <input
          id="wizard-access-point"
          type="text"
          value={baseUrl}
          disabled={scanning||saving||!selectedProvider}
          aria-invalid={!!endpointError&&!!selectedProvider}
          aria-describedby="wizard-access-point-help"
          onChange={event=>handleEndpointChange(event.target.value)}
          placeholder={defaultWizardAccessPoint(selectedProvider)||'Choose a provider first'}
          className="w-full px-3 py-2 rounded-lg border border-[var(--color-border-subtle)] bg-transparent text-sm focus:outline-none focus:border-purple-500/50"
        />
        <p id="wizard-access-point-help" className="text-xs opacity-70">
          For cloud keys use the official provider access point. For Ollama use a loopback URL on this computer. {endpointRepairRequired?'A saved invalid address was hidden. Choose a valid address; the saved configuration stays unchanged until Continue.':'Blank uses the shown default.'}
        </p>
        {endpointRepairRequired&&<Button type="button" variant="outline" size="sm" disabled={scanning||saving||!selectedProvider}
          onClick={()=>handleEndpointChange(defaultWizardAccessPoint(selectedProvider))}>Use default access point (review and Continue)</Button>}
        {endpointError&&<p role="alert" className="text-xs text-red-400">{endpointError}</p>}
      </div>

      {isLocal?(
        <div className="space-y-2">
          <p className="text-sm opacity-70">No Manus API key is needed. Install and open Ollama, then run <code>ollama pull qwen2.5:1.5b</code> in PowerShell or Terminal. Model tags do not establish on-device inference.</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" disabled={scanning||saving||endpoint===undefined} onClick={findLocal}>
              {scanning?'Looking for local models…':'Find Ollama models'}
            </Button>
            {scanning&&<Button type="button" variant="ghost" onClick={cancelScan}>Cancel scan</Button>}
          </div>
          {localOptions.length>0&&(
            <select aria-label="Choose a local Ollama model" value={localModel} disabled={scanning||saving}
              onChange={event=>{if(endpoint&&names.includes(event.target.value))setLocalChoice({name:event.target.value,endpoint,kind:'discovered'});}}
              className="block w-full rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-2 text-sm text-text-primary">
              <option value="" disabled>Choose a local model</option>
              {localOptions.map(model=><option key={model} value={model}>{model}</option>)}
            </select>
          )}
          {localModel&&localChoice?.kind!=='discovered'&&<p className="text-xs text-text-tertiary">
            Saved or retained model: {localModel}. Availability has not been checked in this setup step. Continue and task submission both check the exact selected model tag.
          </p>}
          {localModel&&localChoice?.kind==='discovered'&&<p className="text-xs text-text-tertiary">Selected from this endpoint’s discovered catalog. Continue and task submission check the tag again; on-device inference remains unverified.</p>}
        </div>
      ):selectedProvider&&(
        <div className="space-y-3">
          <div className="text-xs text-text-tertiary">Model: {cloudModel} (configured, not connection-tested)</div>
          <label htmlFor="wizard-cloud-key" className="text-sm font-medium">API Key</label>
          <input
            id="wizard-cloud-key"
            type="password"
            disabled={!vaultAvailable||saving}
            aria-label="Cloud API key"
            autoComplete="off"
            spellCheck={false}
            value={apiKey}
            onChange={event=>setApiKey(event.target.value)}
            placeholder="Enter your API key"
            className="w-full px-3 py-2 rounded-lg border border-[var(--color-border-subtle)] bg-transparent text-sm focus:outline-none focus:border-purple-500/50"
          />
          <p className="text-xs opacity-70">
            {vaultAvailable
              ? apiKeys[selectedProvider]?.saved
                ? 'A key is saved in your OS keychain. Leaving this blank keeps the existing key; it is not connection-tested.'
                : 'Stored in your OS keychain when you choose Continue. You may also configure it later in Settings.'
              : 'Key storage is unavailable here. Use the installed app with the OS keychain, or choose Ollama without a key.'}
          </p>
        </div>
      )}
      {status&&<p role="status" className="text-sm text-text-secondary">{status}</p>}
      {saving&&<p role="status" className="text-xs text-text-tertiary">Saving your selected provider settings…</p>}
      <div className="flex justify-between">
        <Button variant="ghost" onClick={onBack} disabled={isFirst||saving}>
          <ChevronLeft className="h-4 w-4 mr-2" /> Back
        </Button>
        <Button onClick={handleSave} disabled={saving||scanning||endpoint===undefined||!(isLocal?localModel:cloudModel)} className="gap-2">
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
          <h2 data-setup-heading tabIndex={-1} className="text-xl font-semibold focus:outline-none">Permissions</h2>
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
          <h2 data-setup-heading tabIndex={-1} className="text-xl font-semibold focus:outline-none">First Task</h2>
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
        <h2 data-setup-heading tabIndex={-1} className="text-xl font-semibold focus:outline-none">You're All Set!</h2>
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
  const [savingModel,setSavingModel]=useState(false);
  const scroller=useRef<HTMLDivElement>(null);
  const stepBody=useRef<HTMLDivElement>(null);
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
  useLayoutEffect(()=>{
    scroller.current?.scrollTo(0,0);
    stepBody.current?.querySelector<HTMLElement>('[data-setup-heading]')?.focus({preventScroll:true});
  },[stepIndex]);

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
    <div ref={scroller} role="region" aria-label="Starting setup" className="absolute inset-0 z-50 flex flex-col overflow-y-auto bg-black/50 p-4 backdrop-blur-sm">
      <div className="m-auto w-full max-w-lg shrink-0 space-y-6 rounded-xl border border-[var(--color-border-subtle)] bg-[var(--color-bg-secondary)] p-6 shadow-xl">
        {/* Progress status; setup remains separate from native header controls. */}
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <div role="progressbar" aria-label="Setup progress" aria-valuemin={1} aria-valuemax={totalSteps}
            aria-valuenow={stepIndex+1} aria-valuetext={`Step ${stepIndex+1} of ${totalSteps}: ${currentStep.title}`}
            className="flex flex-1 min-w-[100px] items-center gap-1">
            {steps.map((step,i)=>(
              <div key={step.id} aria-hidden="true" className={cn("h-2 flex-1 rounded-full transition-all",
                i<=stepIndex?"bg-purple-500":"bg-[var(--color-bg-primary)]")}/>
            ))}
            <span aria-hidden="true" className="text-xs opacity-50 ml-2 shrink-0">{stepIndex+1}/{totalSteps}</span>
          </div>
          <Button variant="ghost" size="sm" onClick={complete} disabled={savingModel} className="ml-2">
            Skip Setup
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleOpenSettings}
            disabled={savingModel}
            className="ml-1"
          >
            Settings
          </Button>
        </div>

        <div ref={stepBody}>
          <CurrentComponent
            onNext={handleNext}
            onBack={handleBack}
            isFirst={stepIndex === 0}
            isLast={stepIndex === totalSteps - 1}
            data={data}
            setData={setData}
            onSavingChange={setSavingModel}
          />
        </div>
      </div>
    </div>
  );
}
