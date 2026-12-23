import { useEffect, useState } from "react";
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
  const [composerDraft, setComposerDraft] = useState<{ id: number; text: string } | null>(null);

  const sendDraftToComposer = (text: string) => {
    setComposerDraft(previous => ({ id: (previous?.id ?? 0) + 1, text }));
    setView("workspace");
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
              composerDraft={composerDraft}
              onShowActivity={() => setShowActivity(true)}
              onShowPromptLibrary={() => setShowPromptLibrary(true)}
              onShowTemplates={() => setShowTemplates(true)}
            />
          </div>
        )}
        {view === "settings" && <SettingsView />}
        {view === "plugins" && <PluginManagerView />}
        {view === "workflows" && <WorkflowEditorView />}
        {view === "history" && <HistoryView />}
        {view === "onboarding" && <OnboardingView onComplete={draft =>
          draft ? sendDraftToComposer(draft) : setView("workspace")} />}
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
              <PromptLibrary
                onSelectPrompt={(prompt) => {
                  sendDraftToComposer(prompt.content);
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
