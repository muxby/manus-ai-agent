


import React, { useState, useEffect } from 'react';
import { listen } from '../../lib/tauri';
import { BrowserAnnotationOverlay, AnnotatedElement } from './BrowserAnnotationOverlay';
import { BrowserHistoryTimeline, HistoryItem } from './BrowserHistoryTimeline';
import { Globe, ArrowLeft, ArrowRight, RotateCw, MousePointer2, PlaySquare, Eye } from 'lucide-react';

export type BrowserMode = 'watch' | 'interactive' | 'annotation';

export const BrowserPanel: React.FC = () => {
  const [mode, setMode] = useState<BrowserMode>('watch');
  const [url, setUrl] = useState('https://example.com');
  const [title, setTitle] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [screenshot, setScreenshot] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [annotations, setAnnotations] = useState<AnnotatedElement[]>([]);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);

  useEffect(() => {
    const unlisteners: (() => void)[] = [];

    // Mock Tauri listeners for browser events
    listen('browser:url', (e: any) => setUrl(e.payload)).then(fn => unlisteners.push(fn as any));
    listen('browser:title', (e: any) => setTitle(e.payload)).then(fn => unlisteners.push(fn as any));
    listen('browser:loading', (e: any) => setIsLoading(e.payload)).then(fn => unlisteners.push(fn as any));
    listen('browser:screenshot', (e: any) => {
      setScreenshot(e.payload);
      // Automatically add to history if we have a valid URL
      setHistory(prev => {
        const last = prev[prev.length - 1];
        if (last && last.url === url && last.status === 'loading') {
          return [...prev.slice(0, -1), { ...last, screenshotBase64: e.payload, status: 'success' }];
        } else if (!last || last.screenshotBase64 !== e.payload) {
          return [...prev, {
            id: Date.now().toString(),
            url,
            timestamp: Date.now(),
            screenshotBase64: e.payload,
            status: 'success'
          }];
        }
        return prev;
      });
    }).then(fn => unlisteners.push(fn as any));

    return () => unlisteners.forEach(fn => fn());
  }, [url]);

  const handleModeChange = (newMode: BrowserMode) => {
    setMode(newMode);
  };

  const handleElementClick = (element: AnnotatedElement) => {
    console.log('Element clicked in annotation mode:', element);
    // Emit this back to the agent backend
    // invoke('browser_element_clicked', { element });
  };

  return (
    <div className="flex flex-col h-full bg-white dark:bg-gray-900 border-l border-gray-200 dark:border-gray-800">
      {/* Browser Toolbar */}
      <div className="flex items-center gap-4 p-3 border-b border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-950">
        <div className="flex items-center gap-2">
          <button className="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 rounded hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors">
            <ArrowLeft size={16} />
          </button>
          <button className="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 rounded hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors">
            <ArrowRight size={16} />
          </button>
          <button className="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 rounded hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors">
            <RotateCw size={16} className={isLoading ? "animate-spin text-blue-500" : ""} />
          </button>
        </div>

        <div className="flex-1 flex items-center bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-md px-3 py-1.5 text-sm">
          <Globe size={14} className="text-gray-400 mr-2" />
          <input
            type="text"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className="flex-1 bg-transparent border-none outline-none text-gray-700 dark:text-gray-200"
            readOnly={mode !== 'interactive'}
          />
        </div>

        <div className="flex bg-gray-200 dark:bg-gray-800 p-1 rounded-md">
          <button
            onClick={() => handleModeChange('watch')}
            className={`px-3 py-1 text-xs font-medium rounded flex items-center gap-2 transition-all ${mode === 'watch' ? 'bg-white dark:bg-gray-700 shadow-sm text-blue-600 dark:text-blue-400' : 'text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'}`}
          >
            <Eye size={14} /> Watch
          </button>
          <button
            onClick={() => handleModeChange('interactive')}
            className={`px-3 py-1 text-xs font-medium rounded flex items-center gap-2 transition-all ${mode === 'interactive' ? 'bg-white dark:bg-gray-700 shadow-sm text-emerald-600 dark:text-emerald-400' : 'text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'}`}
          >
            <MousePointer2 size={14} /> Interactive
          </button>
          <button
            onClick={() => handleModeChange('annotation')}
            className={`px-3 py-1 text-xs font-medium rounded flex items-center gap-2 transition-all ${mode === 'annotation' ? 'bg-white dark:bg-gray-700 shadow-sm text-purple-600 dark:text-purple-400' : 'text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'}`}
          >
            <PlaySquare size={14} /> Analyze
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 relative bg-gray-100 dark:bg-black overflow-hidden flex items-center justify-center">
        {mode === 'interactive' && (
          <iframe
            src={url}
            className="w-full h-full border-none bg-white"
            title="Embedded Browser"
            sandbox="allow-same-origin allow-scripts allow-popups allow-forms"
          />
        )}

        {(mode === 'watch' || mode === 'annotation') && (
          <div className="relative w-full h-full flex items-center justify-center">
            {screenshot ? (
              <img
                src={screenshot}
                alt="Browser Screenshot"
                className="max-w-full max-h-full object-contain transition-opacity duration-300 shadow-xl"
              />
            ) : (
              <div className="flex flex-col items-center justify-center text-gray-400">
                <Globe size={48} className="mb-4 opacity-50" />
                <p>Waiting for agent to browse...</p>
              </div>
            )}

            {mode === 'annotation' && screenshot && (
              <BrowserAnnotationOverlay
                elements={annotations}
                onElementClick={handleElementClick}
                width={800} // This should ideally match the image aspect ratio
                height={600}
              />
            )}
          </div>
        )}
      </div>

      {/* Footer Timeline */}
      <div className="border-t border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900">
        <BrowserHistoryTimeline
          items={history}
          onItemClick={(item) => item.screenshotBase64 && setLightboxImage(item.screenshotBase64)}
        />
      </div>

      {/* Lightbox for Timeline */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-[100] bg-black/80 flex items-center justify-center p-8 backdrop-blur-sm cursor-zoom-out"
          onClick={() => setLightboxImage(null)}
        >
          <img src={lightboxImage} alt="Historical view" className="max-w-full max-h-full rounded-lg shadow-2xl" />
        </div>
      )}
    </div>
  );
};

