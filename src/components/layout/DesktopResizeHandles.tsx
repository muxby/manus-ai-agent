import React, { useEffect, useState } from 'react';
import {
  isTauriRuntime,
  startDesktopWindowResize,
} from '../../lib/desktopWindow';

type ResizeDirection =
  | 'East'
  | 'North'
  | 'NorthEast'
  | 'NorthWest'
  | 'South'
  | 'SouthEast'
  | 'SouthWest'
  | 'West';

const RESIZE_HANDLES: Array<{
  direction: ResizeDirection;
  className: string;
}> = [
  { direction: 'North', className: 'left-3 right-3 top-0 h-1 cursor-n-resize' },
  { direction: 'South', className: 'bottom-0 left-3 right-3 h-1 cursor-s-resize' },
  { direction: 'West', className: 'bottom-3 left-0 top-3 w-1 cursor-w-resize' },
  { direction: 'East', className: 'bottom-3 right-0 top-3 w-1 cursor-e-resize' },
  { direction: 'NorthWest', className: 'left-0 top-0 h-4 w-4 cursor-nw-resize' },
  { direction: 'NorthEast', className: 'right-0 top-0 h-4 w-4 cursor-ne-resize' },
  { direction: 'SouthWest', className: 'bottom-0 left-0 h-4 w-4 cursor-sw-resize' },
  { direction: 'SouthEast', className: 'bottom-0 right-0 h-4 w-4 cursor-se-resize' },
];

export const DesktopResizeHandles: React.FC = () => {
  const [isDesktop, setIsDesktop] = useState(false);

  useEffect(() => {
    setIsDesktop(isTauriRuntime());
  }, []);

  if (!isDesktop) return null;

  return (
    <>
      {RESIZE_HANDLES.map((handle) => (
        <div
          key={handle.direction}
          className={`fixed z-[9999] ${handle.className}`}
          onMouseDown={(event) => {
            event.preventDefault();
            startDesktopWindowResize(handle.direction).catch((error) => {
              console.warn('Window resize failed', error);
            });
          }}
        />
      ))}
    </>
  );
};
