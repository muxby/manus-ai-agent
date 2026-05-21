


import { useEffect } from 'react';

// This handles HTML5 drag/drop, ignoring the Tauri specific @tauri-apps/api/window for this preview

export function useFileDropManager(
  onFilesDropped: (files: File[]) => void,
  onUrlDropped: (url: string) => void
) {
  useEffect(() => {
    const handleDragOver = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
    };

    const handleDrop = async (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (!e.dataTransfer) return;

      const uriList = e.dataTransfer.getData('text/uri-list');
      if (uriList) {
        onUrlDropped(uriList.split('\\n')[0]); // return first URL
        return;
      }

      const files = Array.from(e.dataTransfer.files);
      if (files.length > 0) {
        onFilesDropped(files);
      }
    };

    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('drop', handleDrop);

    return () => {
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('drop', handleDrop);
    };
  }, [onFilesDropped, onUrlDropped]);
}

