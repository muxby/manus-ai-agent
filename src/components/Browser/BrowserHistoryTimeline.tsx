


import React from 'react';
import { motion } from 'motion/react';
import { Image as ImageIcon, AlertCircle, Loader } from 'lucide-react';

export interface HistoryItem {
  id: string;
  url: string;
  timestamp: number;
  screenshotBase64?: string;
  status: 'success' | 'error' | 'loading';
}

interface BrowserHistoryTimelineProps {
  items: HistoryItem[];
  onItemClick?: (item: HistoryItem) => void;
}

export const BrowserHistoryTimeline: React.FC<BrowserHistoryTimelineProps> = ({
  items,
  onItemClick,
}) => {
  return (
    <div className="flex gap-4 overflow-x-auto pb-4 pt-2 px-4 scrollbar-thin scrollbar-thumb-gray-300 dark:scrollbar-thumb-gray-600">
      {items.map((item) => (
        <motion.div
          key={item.id}
          initial={{ opacity: 0, x: 20 }}
          animate={{ opacity: 1, x: 0 }}
          className="flex flex-col gap-2 min-w-[160px] cursor-pointer group"
          onClick={() => onItemClick?.(item)}
        >
          <div className="relative h-24 bg-gray-100 dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden shadow-sm group-hover:shadow-md transition-shadow">
            {item.screenshotBase64 ? (
              <img
                src={item.screenshotBase64}
                alt={item.url}
                className="w-full h-full object-cover opacity-90 group-hover:opacity-100 transition-opacity"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-gray-400">
                <ImageIcon size={24} />
              </div>
            )}

            <div className="absolute top-2 right-2 bg-white/90 dark:bg-black/90 p-1 rounded-full backdrop-blur-sm">
              {item.status === 'success' && <div className="w-2 h-2 rounded-full bg-emerald-500" />}
              {item.status === 'error' && <AlertCircle size={10} className="text-red-500" />}
              {item.status === 'loading' && <Loader size={10} className="text-blue-500 animate-spin" />}
            </div>
          </div>

          <div>
            <div className="text-xs font-medium text-gray-800 dark:text-gray-200 truncate" title={item.url}>
              {new URL(item.url).hostname}
            </div>
            <div className="text-[10px] text-gray-500">
              {new Date(item.timestamp).toLocaleTimeString()}
            </div>
          </div>
        </motion.div>
      ))}
    </div>
  );
};

