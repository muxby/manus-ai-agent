


import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, Send } from 'lucide-react';
import { useCrashReportStore } from '../../store/useCrashReportStore';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
  includeSessionData: boolean;
  userDescription: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    errorInfo: null,
    includeSessionData: false,
    userDescription: ''
  };

  public static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      error,
      errorInfo: null,
      includeSessionData: false,
      userDescription: ''
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error:', error, errorInfo);
    // In a real app, Sentry SDK would capture this automatically based on setup
    this.setState({ errorInfo });
  }

  private handleSendReport = () => {
    const reportId = useCrashReportStore.getState().addReport({
      error: this.state.error?.toString() || 'Unknown error',
      stack: this.state.error?.stack,
      componentStack: this.state.errorInfo?.componentStack || undefined,
      description: this.state.userDescription,
      includeSessionData: this.state.includeSessionData,
      submitted: true,
    });
    console.log("Crash report saved", {
       reportId,
       includedSessionData: this.state.includeSessionData ? "Full logs" : "None"
    });
    window.location.reload();
  };

  private handleSkip = () => {
    useCrashReportStore.getState().addReport({
      error: this.state.error?.toString() || 'Unknown error',
      stack: this.state.error?.stack,
      componentStack: this.state.errorInfo?.componentStack || undefined,
      description: this.state.userDescription,
      includeSessionData: false,
      submitted: false,
    });
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="fixed inset-0 bg-bg-primary text-text-primary z-[9999] flex items-center justify-center p-6 font-sans">
          <div className="max-w-xl w-full bg-bg-secondary border-2 border-red-500/20 rounded-2xl p-8 space-y-6 shadow-2xl">
            <div className="flex items-center gap-4 text-red-500 pb-4 border-b border-border-subtle">
              <AlertTriangle size={32} />
              <h2 className="text-2xl font-bold">Manus encountered a problem</h2>
            </div>

            <p className="text-text-secondary">
              Manus crashed unexpectedly. We apologize for the interruption. You can help us fix this by submitting a crash report.
            </p>

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium mb-2 text-text-secondary">What were you doing when it crashed? (Optional)</label>
                <textarea
                  className="w-full bg-bg-tertiary border border-border-subtle rounded-xl p-3 h-24 resize-none outline-none focus:border-red-500/50"
                  placeholder="E.g., I was trying to open a large PDF..."
                  value={this.state.userDescription}
                  onChange={(e) => this.setState({ userDescription: e.target.value })}
                />
              </div>

              <div className="p-4 bg-bg-tertiary/50 border border-border-subtle rounded-xl font-mono text-xs overflow-auto max-h-32 text-red-400">
                {this.state.error?.toString()}
              </div>

              <label className="flex items-center gap-3 cursor-pointer group">
                 <input
                   type="checkbox"
                   checked={this.state.includeSessionData}
                   onChange={(e) => this.setState({ includeSessionData: e.target.checked })}
                   className="w-4 h-4 rounded border-border-subtle text-accent-purple focus:ring-accent-purple bg-bg-tertiary"
                 />
                 <span className="text-sm group-hover:text-white transition-colors">Include session data in report</span>
              </label>
              <p className="text-xs text-text-tertiary pl-7 -mt-2">
                This includes the last 50 events from the UI to help reproduce the issue. Do not include if your session contains sensitive info.
              </p>
            </div>

            <div className="flex items-center justify-end gap-3 pt-4 border-t border-border-subtle">
               <button
                 onClick={this.handleSkip}
                 className="px-4 py-2 bg-transparent text-text-secondary hover:text-white hover:bg-bg-tertiary rounded-lg font-medium transition-colors"
               >
                  Don't Send & Restart
               </button>
               <button
                 onClick={this.handleSendReport}
                 className="px-4 py-2 bg-accent-purple text-white rounded-lg font-medium hover:bg-accent-purple/90 transition-colors flex items-center gap-2 shadow-lg shadow-accent-purple/20"
               >
                 <Send size={16} /> Send Report
               </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
