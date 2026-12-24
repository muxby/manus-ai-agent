import React from 'react';
import { Image as ImageIcon } from 'lucide-react';
import type { PreparedReference } from './localReferenceImage';

export interface HistoryItem extends PreparedReference {
  id:string;
  label:string;
  timestamp:number;
}
interface BrowserHistoryTimelineProps {
  items: readonly HistoryItem[];
  selectedId?: string;
  onItemClick: (item:HistoryItem)=>void;
}

export const BrowserHistoryTimeline:React.FC<BrowserHistoryTimelineProps>=({items,selectedId,onItemClick})=>(
  <div aria-label="Local reference history" className="flex shrink-0 gap-2 overflow-x-auto px-3 py-2">
    {!items.length && <p className="text-xs text-text-tertiary">No local references reviewed.</p>}
    {items.map(item=>(
      <button key={item.id} type="button" aria-label={`View reference ${item.label}`} aria-pressed={item.id===selectedId}
        onClick={()=>onItemClick(item)}
        className={`flex min-w-[100px] max-w-[140px] flex-col gap-1 rounded-lg border p-1.5 text-left transition-colors ${item.id===selectedId?'border-accent-purple/60 bg-accent-purple/10':'border-border-subtle bg-bg-tertiary/40 hover:border-accent-purple/30'}`}>
        <span className="relative flex h-14 items-center justify-center overflow-hidden rounded bg-bg-primary">
          <ImageIcon size={13} className="text-text-tertiary"/>
          {item.previewUrl.startsWith('blob:')&&<img src={item.previewUrl} alt="" className="absolute inset-0 h-full w-full object-contain" draggable={false}/>}
        </span>
        <span title={item.label} className="truncate text-xs text-text-secondary">{item.label}</span>
        <span className="text-[10px] text-text-tertiary">{item.width} × {item.height}</span>
      </button>
    ))}
  </div>
);
