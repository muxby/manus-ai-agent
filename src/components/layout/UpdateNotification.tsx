


import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { DownloadCloud, X } from 'lucide-react';
import { useSettingsStore } from '../../store/useSettingsStore';

// Mock version logic — set equal so banner stays hidden until a real update
const CURRENT_VERSION: string = 'v2.1.0';
const LATEST_VERSION: string = 'v2.1.0';

export const UpdateNotification: React.FC = () => {
  const { dismissedUpdateVersion, dismissedUpdateDate, setDismissedUpdate } = useSettingsStore();
  const [show, setShow] = useState(false);
  const [status, setStatus] = useState<'idle' | 'downloading' | 'ready'>('idle');
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    // Check if dismissed recently (7 days = 7 * 24 * 60 * 60 * 1000)
    const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;
    const isDismissedRecent = dismissedUpdateVersion === LATEST_VERSION &&
      dismissedUpdateDate &&
      (Date.now() - dismissedUpdateDate < SEVEN_DAYS);

    if (CURRENT_VERSION !== LATEST_VERSION && !isDismissedRecent) {
      // Mock random delay for finding an update
      const timer = setTimeout(() => {
        setShow(true);
      }, 5000);
      return () => clearTimeout(timer);
    }
  }, [dismissedUpdateVersion, dismissedUpdateDate]);

  const handleInstall = () => {
    setStatus('downloading');
    setProgress(0);

    // Mock download progress
    const interval = setInterval(() => {
      setProgress(prev => {
        if (prev >= 100) {
          clearInterval(interval);
          setStatus('ready');
          return 100;
        }
        return prev + 10;
      });
    }, 500);
  };

  const handleDismiss = () => {
    setDismissedUpdate(LATEST_VERSION);
    setShow(false);
  };

  const handleRestart = () => {
    // Instead of `tauri::process::restart()`, we mock the restart by hiding the UI
    window.location.reload();
  };

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          initial={{ y: -50, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -50, opacity: 0 }}
          className="bg-accent-purple text-white px-4 py-2 flex items-center justify-between text-sm shadow-md z-50 relative"
        >
          <div className="flex items-center gap-3">
            <DownloadCloud size={16} />
            <span className="font-medium">Manus {LATEST_VERSION} is available</span>
            <span className="opacity-80 hidden sm:inline">- You have {CURRENT_VERSION}</span>
          </div>

          <div className="flex items-center gap-4">
            {status === 'idle' && (
              <>
                <button className="hover:underline opacity-90 transition-opacity">View changelog</button>
                <div className="w-px h-4 bg-white/30" />
                <button onClick={handleInstall} className="font-bold hover:underline">Install now</button>
                <div className="w-px h-4 bg-white/30" />
                <button onClick={handleDismiss} className="opacity-80 hover:opacity-100 flex items-center gap-1 group">
                  Remind me later
                </button>
              </>
            )}

            {status === 'downloading' && (
              <div className="flex items-center gap-3 min-w-[200px]">
                <div className="flex-1 h-1.5 bg-white/20 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-white transition-all duration-300"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <span className="text-xs font-mono">{progress}%</span>
              </div>
            )}

            {status === 'ready' && (
              <button
                onClick={handleRestart}
                className="bg-white text-accent-purple px-3 py-1 rounded font-bold hover:bg-gray-100 transition-colors"
              >
                Restart to update
              </button>
            )}

            <button onClick={() => setShow(false)} className="p-1 hover:bg-hover-strong rounded-full transition-colors ml-2">
              <X size={16} />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

