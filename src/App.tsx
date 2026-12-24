import { useEffect, useRef, useState } from "react";
import { composerDrafts, type ComposerDraftScope, type ComposerFocusRequest } from '@/lib/composerDrafts';
import { commitManualMcpDraft, discardManualMcpDraft, type CommitManualMcpDraft } from '@/lib/manualMcpComposerDraft';
import { RootLayout } from "@/components/layout/RootLayout";
import { WorkspaceLayout } from "@/components/layout/WorkspaceLayout";
import { useThemeStore } from "@/store/useThemeStore";
import { useAgentStore } from "@/store/useAgentStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import { themeEngine } from "@/theme/ThemeEngine";
import { ActivityDashboard } from "@/components/ui/ActivityDashboard";
import { PromptLibrary } from "@/components/ui/PromptLibrary";
import { SessionTemplates } from "@/components/ui/SessionTemplates";
import { SettingsView } from "@/components/settings/SettingsView";
import { PluginManagerView } from "@/components/plugins/PluginManagerView";
import { WorkflowEditorView } from "@/components/workflows/WorkflowEditorView";
import { HistoryView } from "@/components/history/HistoryView";
import { OnboardingView } from "@/components/onboarding/OnboardingView";
import { AnimatePresence, motion } from "motion/react";

import "@fontsource/geist/400.css";
import "@fontsource/geist/500.css";
import "@fontsource/geist/600.css";
import "@fontsource/geist/700.css";
import "@fontsource/geist-mono/400.css";

function AppShell() {
  const { mode } = useThemeStore();
  const { view, setView } = useAgentStore();
  const { onboarding_complete } = useSettingsStore();
  const [workspaceVisited, setWorkspaceVisited] = useState(false);
  useEffect(() => {
    if (onboarding_complete && view === "workspace") setWorkspaceVisited(true);
  }, [onboarding_complete, view]);
  const [showActivity, setShowActivity] = useState(false);
  const [showPromptLibrary, setShowPromptLibrary] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [composerFocus,setComposerFocus]=useState<ComposerFocusRequest|null>(null);
  const focusId=useRef(0);
  const promptOwner=useRef<ComposerDraftScope|null>(null);
  const [promptNotice,setPromptNotice]=useState('');
  const sendDraftToComposer=(text:string,scope:ComposerDraftScope|null=composerDrafts.getScope())=>{
    // The explicit source action owns this exact session/selection epoch.
    // No deferred raw text payload hangs around for another session.
    if(!scope||!composerDrafts.append(scope,text))return false;
    setComposerFocus({id:++focusId.current,scope});
    setView("workspace");
    return true;
  };
  const addReviewedMcpDraft:CommitManualMcpDraft=(review,manifest,signal)=>{
    if(!useSettingsStore.getState().onboarding_complete||useAgentStore.getState().view!=='settings'){
      discardManualMcpDraft(review);
      return {ok:false,message:'Complete setup and reopen the selected MCP contract before preparing a composer draft.'};
    }
    const result=commitManualMcpDraft(review,manifest,signal);
    if(result.ok&&composerDrafts.isCurrent(result.scope)&&useAgentStore.getState().view==='settings'){
      setComposerFocus({id:++focusId.current,scope:result.scope});
      setView("workspace");
    }
    return result;
  };
  const openPromptLibrary=()=>{
    promptOwner.current=composerDrafts.getScope();
    setPromptNotice('');
    setShowPromptLibrary(true);
  };

  useEffect(() => {
    if (!onboarding_complete && view !== "onboarding" && view !== "settings") {
      setView("onboarding");
    }
  }, [onboarding_complete, setView, view]);

  useEffect(() => {
    if (mode === "dark" || mode === "light") {
      themeEngine.setMode(mode);
    } else {
      const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      themeEngine.setMode(prefersDark ? "dark" : "light");
    }
    themeEngine.apply();
  }, [mode]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () => {
      if (mode === "system") { themeEngine.setMode(media.matches ? "dark" : "light"); themeEngine.apply(); }
    };
    media.addEventListener("change", handler);
    return () => media.removeEventListener("change", handler);
  }, [mode]);

  return (
    <>
      <RootLayout>
        {/* Keep the session recorder and queue mounted when navigating to
            Settings or another app screen. Only the display is hidden. */}
        {(workspaceVisited || (onboarding_complete && view === "workspace")) && (
          <div hidden={view !== "workspace"} className="h-full min-w-0 flex-1">
            <WorkspaceLayout
              composerFocus={composerFocus}
              onShowActivity={() => setShowActivity(true)}
              onShowPromptLibrary={openPromptLibrary}
              onShowTemplates={() => setShowTemplates(true)}
            />
          </div>
        )}
        {view === "settings" && <SettingsView onMcpComposerDraft={onboarding_complete?addReviewedMcpDraft:undefined} />}
        {view === "plugins" && <PluginManagerView />}
        {view === "workflows" && <WorkflowEditorView />}
        {view === "history" && <HistoryView />}
        {view === "onboarding" && <OnboardingView onComplete={draft => {
          if(!draft||!sendDraftToComposer(draft))setView("workspace");
        }} />}
      </RootLayout>

      {/* Feature overlays */}
      <AnimatePresence>
        {showActivity && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm"
            onClick={() => setShowActivity(false)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[90vw] max-w-5xl h-[80vh] rounded-2xl overflow-hidden shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <ActivityDashboard onClose={() => setShowActivity(false)} />
            </motion.div>
          </motion.div>
        )}

        {showPromptLibrary && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center"
            onClick={() => setShowPromptLibrary(false)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
            >
              {promptNotice&&<p role="status" className="rounded-t-lg border border-border-subtle bg-bg-secondary p-3 text-xs text-amber-300">{promptNotice}</p>}
              <PromptLibrary
                onSelectPrompt={(prompt) => {
                  if(!sendDraftToComposer(prompt.content,promptOwner.current)){
                    setPromptNotice('The selected session changed. Close and reopen Prompts to choose a draft destination.');return;
                  }
                  promptOwner.current=null;
                  setShowPromptLibrary(false);
                }}
                onClose={() => setShowPromptLibrary(false)}
              />
            </motion.div>
          </motion.div>
        )}

        {showTemplates && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center"
            onClick={() => setShowTemplates(false)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
            >
              <SessionTemplates
                onSelect={(template) => {
                  sendDraftToComposer(template.prompt);
                  setShowTemplates(false);
                }}
                onCustomPrompt={sendDraftToComposer}
                onClose={() => setShowTemplates(false)}
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

export default function App() {
  return <AppShell />;
}
