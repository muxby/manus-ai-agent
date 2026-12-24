import React, { Component, ReactNode } from 'react';
import { AlertTriangle, Save } from 'lucide-react';
import { useCrashReportStore } from '../../store/useCrashReportStore';
import { crashErrorCategory, MAX_LOCAL_CRASH_NOTE } from '../../lib/crashReports';

interface Props { children: ReactNode; }
interface State {
  hasError: boolean;
  category: string;
  userDescription: string;
  feedback: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {hasError:false,category:'Unknown error',userDescription:'',feedback:''};

  public static getDerivedStateFromError(error: unknown): State {
    return {hasError:true,category:crashErrorCategory(error),userDescription:'',feedback:''};
  }

  private handleSaveReport = () => {
    const result=useCrashReportStore.getState().saveLocalReport(this.state.category,this.state.userDescription);
    if(result.ok===false){this.setState({feedback:result.error});return;}
    window.location.reload();
  };

  private handleSkip = () => {
    // No hidden report is recorded when the user declines the local save.
    window.location.reload();
  };

  public render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="fixed inset-0 bg-bg-primary text-text-primary z-[9999] flex items-center justify-center p-6 font-sans overflow-y-auto">
        <div className="max-w-xl w-full bg-bg-secondary border-2 border-red-500/20 rounded-2xl p-8 space-y-6 shadow-2xl">
          <div className="flex items-center gap-4 text-red-500 pb-4 border-b border-border-subtle">
            <AlertTriangle size={32} aria-hidden="true" />
            <h2 className="text-2xl font-bold">Manus encountered a problem</h2>
          </div>
          <p className="text-text-secondary">
            Manus stopped unexpectedly. You can restart now, or save a minimal crash report on this computer before restarting. Nothing is sent or uploaded.
          </p>
          <div className="space-y-4">
            <div>
              <label htmlFor="crash-local-note" className="block text-sm font-medium mb-2 text-text-secondary">Optional local note</label>
              <textarea id="crash-local-note" maxLength={MAX_LOCAL_CRASH_NOTE}
                className="w-full bg-bg-tertiary border border-border-subtle rounded-xl p-3 h-24 resize-none outline-none focus:border-red-500/50"
                placeholder="E.g., I was opening a settings page." value={this.state.userDescription}
                onChange={event=>this.setState({userDescription:event.target.value})} />
              <p className="text-xs text-text-tertiary mt-1">Keep this note non-sensitive. It stays local and is excluded from share packages.</p>
            </div>
            <div className="p-4 bg-bg-tertiary/50 border border-border-subtle rounded-xl font-mono text-xs text-red-400">
              Error category: {this.state.category}
            </div>
            <p className="text-xs text-text-tertiary">Raw error messages, stack traces, session content, tool output and provider credentials are not collected in a new report.</p>
            {this.state.feedback && <p role="alert" className="text-sm text-amber-400">{this.state.feedback}</p>}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-3 pt-4 border-t border-border-subtle">
            <button type="button" onClick={this.handleSkip}
              className="px-4 py-2 bg-transparent text-text-secondary hover:text-white hover:bg-bg-tertiary rounded-lg font-medium transition-colors">
              Restart without saving
            </button>
            <button type="button" onClick={this.handleSaveReport}
              className="px-4 py-2 bg-accent-purple text-white rounded-lg font-medium hover:bg-accent-purple/90 transition-colors flex items-center gap-2 shadow-lg shadow-accent-purple/20">
              <Save size={16} aria-hidden="true" /> Save local report &amp; restart
            </button>
          </div>
        </div>
      </div>
    );
  }
}
