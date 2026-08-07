


import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { AlertTriangle, Clock, CheckCircle2, XCircle } from 'lucide-react';
import { AgentEvent } from '../../agent-core/types';
import { invoke } from '../../lib/tauri';
import { useApprovalStore } from '../../store/useApprovalStore';

export const BreakpointModal: React.FC<{ events: AgentEvent[] }> = ({ events }) => {
  const [activeRequest, setActiveRequest] = useState<any | null>(null);
  const [timeLeft, setTimeLeft] = useState(30);
  const { resolveRequest } = useApprovalStore();

  useEffect(() => {
    // Look for the latest pending breakpoint
    const latestHit = [...events].reverse().find(e => e.type === 'breakpoint_hit');
    // If it exists, check if it hasn't been resolved yet
    // Since we don't have a specific resolved event, we rely on the backend emitting it
    // and expecting an API call. In a real impl, we'd clear it locally when acted upon
    if (latestHit && (!activeRequest || activeRequest.id !== (latestHit as any).id)) {
      setActiveRequest(latestHit);
      setTimeLeft(30);
    }
  }, [events]);

  useEffect(() => {
    if (!activeRequest) return;
    if (timeLeft <= 0) {
      handleDeny();
      return;
    }
    const timer = setInterval(() => {
      setTimeLeft(t => t - 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [activeRequest, timeLeft]);

  const handleApprove = () => {
    if (activeRequest) {
      // Sending resolve to backend (simulated)
      invoke('agent_resolve_breakpoint', { id: activeRequest.id, approved: true });
      if (activeRequest.id) resolveRequest(activeRequest.id, 'approved');
      setActiveRequest(null);
    }
  };

  const handleDeny = () => {
    if (activeRequest) {
       invoke('agent_resolve_breakpoint', { id: activeRequest.id, approved: false });
       if (activeRequest.id) resolveRequest(activeRequest.id, 'denied');
       setActiveRequest(null);
    }
  };

  if (!activeRequest) return null;

  return (
    <AnimatePresence>
      <motion.div
        className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
      >
        <motion.div
          className="bg-white dark:bg-gray-900 border border-red-500/30 rounded-2xl p-6 shadow-2xl max-w-lg w-full m-4"
          initial={{ scale: 0.9, y: 20 }}
          animate={{ scale: 1, y: 0 }}
          exit={{ scale: 0.9, y: 20 }}
        >
          <div className="flex items-start gap-4">
            <div className="p-3 bg-red-100 dark:bg-red-900/30 text-red-500 rounded-xl shrink-0">
              <AlertTriangle size={32} />
            </div>
            <div className="flex-1">
              <h3 className="text-xl font-bold text-gray-900 dark:text-gray-100 flex items-center justify-between">
                Action Requires Approval
                <span className="flex items-center gap-1 text-sm font-mono text-red-500 bg-red-50 dark:bg-red-900/20 px-2 py-1 rounded">
                  <Clock size={14} /> 00:{timeLeft.toString().padStart(2, '0')}
                </span>
              </h3>
              <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
                The agent wants to proceed with a restricted operation labeled <strong className="text-red-500">{activeRequest.breakpointType}</strong>.
              </p>

              <div className="mt-4 bg-gray-50 dark:bg-black/50 p-4 rounded-xl border border-gray-200 dark:border-gray-800">
                <h4 className="text-sm font-bold text-gray-700 dark:text-gray-300 mb-1">Proposed Action:</h4>
                <p className="text-sm text-gray-800 dark:text-gray-200">
                  {activeRequest.actionDescription}
                </p>
                <div className="mt-3">
                  <span className="text-xs font-bold uppercase tracking-widest text-gray-500">Context:</span>
                  <pre className="mt-1 text-xs text-gray-600 dark:text-gray-400 whitespace-pre-wrap font-mono">
                    {JSON.stringify(activeRequest.context, null, 2)}
                  </pre>
                </div>
              </div>

              <div className="mt-8 flex gap-3">
                <button
                  onClick={handleDeny}
                  className="flex-1 px-4 py-3 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 font-bold rounded-xl transition-colors flex items-center justify-center gap-2"
                >
                  <XCircle size={18} /> Deny Operation
                </button>
                <button
                  onClick={handleApprove}
                  className="flex-1 px-4 py-3 bg-red-500 hover:bg-red-600 text-white font-bold rounded-xl shadow-lg shadow-red-500/20 transition-all active:scale-95 flex items-center justify-center gap-2"
                >
                  <CheckCircle2 size={18} /> Approve
                </button>
              </div>
            </div>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};
