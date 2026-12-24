
import React from 'react';
import { Group as PanelGroup, Panel, Separator as PanelResizeHandle } from 'react-resizable-panels';
import type { PanelSize } from 'react-resizable-panels';
import { AgentSidebar } from './AgentSidebar';
import { WorkspaceCanvas } from './WorkspaceCanvas';
import { ToolOutputPanel } from './ToolOutputPanel';
import { useUIStore } from '../../store/useUIStore';
import type { ComposerFocusRequest } from '../../lib/composerDrafts';

interface WorkspaceLayoutProps {
  composerFocus?: ComposerFocusRequest | null;
  onShowActivity?: () => void;
  onShowPromptLibrary?: () => void;
  onShowTemplates?: () => void;
}

export const WorkspaceLayout: React.FC<WorkspaceLayoutProps> = ({
  composerFocus,
  onShowActivity,
  onShowPromptLibrary,
  onShowTemplates,
}) => {
  const {
    sidebarWidth,
    toolsPanelWidth,
    toolsPanelVisible,
    setSidebarWidth,
    setToolsPanelWidth
  } = useUIStore();

  const handleSidebarResize = (size: PanelSize) => {
    setSidebarWidth(size.inPixels);
  };

  const handleToolsResize = (size: PanelSize) => {
    setToolsPanelWidth(size.inPixels);
  };

  return (
    <div className="flex-1 h-full w-full bg-bg-primary overflow-hidden">
      <PanelGroup orientation="horizontal">
        {/* Sidebar */}
        <Panel
          defaultSize="20%"
          minSize="18%"
          maxSize="32%"
          onResize={handleSidebarResize}
          className="border-r border-border-subtle"
        >
          <AgentSidebar
            onShowActivity={onShowActivity}
            onShowPromptLibrary={onShowPromptLibrary}
            onShowTemplates={onShowTemplates}
          />
        </Panel>

        <PanelResizeHandle className="w-[2px] bg-border-subtle hover:bg-accent-purple/50 transition-colors relative group">
           <div className="absolute inset-y-0 -left-1 -right-1 z-50 cursor-col-resize" />
           <div className="absolute inset-y-1/2 -translate-y-1/2 left-1/2 -translate-x-1/2 w-1 h-8 rounded-full bg-text-tertiary/30 opacity-0 group-hover:opacity-100 transition-opacity" />
        </PanelResizeHandle>

        {/* Main Canvas */}
        <Panel minSize="38%">
          <WorkspaceCanvas
            composerFocus={composerFocus}
            onShowActivity={onShowActivity}
            onShowPromptLibrary={onShowPromptLibrary}
            onShowTemplates={onShowTemplates}
          />
        </Panel>

        {toolsPanelVisible && (
          <>
            <PanelResizeHandle className="w-[2px] bg-border-subtle hover:bg-accent-purple/50 transition-colors relative group">
               <div className="absolute inset-y-0 -left-1 -right-1 z-50 cursor-col-resize" />
               <div className="absolute inset-y-1/2 -translate-y-1/2 left-1/2 -translate-x-1/2 w-1 h-8 rounded-full bg-text-tertiary/30 opacity-0 group-hover:opacity-100 transition-opacity" />
            </PanelResizeHandle>
            <Panel
              defaultSize="30%"
              minSize="22%"
              maxSize="45%"
              onResize={handleToolsResize}
              className="border-l border-border-subtle"
            >
              <ToolOutputPanel />
            </Panel>
          </>
        )}
      </PanelGroup>
    </div>
  );
};
