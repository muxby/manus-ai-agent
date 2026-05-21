
import React, { useCallback, useState, useRef } from 'react';
import { Upload, X, File, Image, FileCode, FileText, Archive } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

export interface UploadedFile {
  id: string;
  file: File;
  preview?: string;
  status: 'uploading' | 'done' | 'error';
}

interface FileUploadProps {
  onFilesSelected: (files: UploadedFile[]) => void;
  onFileRemoved?: (id: string) => void;
  acceptedTypes?: string[];
  maxFiles?: number;
  maxSizeMB?: number;
  children?: React.ReactNode;
}

const FILE_ICONS: Record<string, typeof File> = {
  image: Image,
  code: FileCode,
  text: FileText,
  archive: Archive,
};

function getFileIcon(file: File) {
  if (file.type.startsWith('image/')) return FILE_ICONS.image;
  if (file.type.includes('javascript') || file.type.includes('typescript') || file.name.endsWith('.js') || file.name.endsWith('.ts') || file.name.endsWith('.tsx') || file.name.endsWith('.jsx') || file.name.endsWith('.py') || file.name.endsWith('.json')) return FILE_ICONS.code;
  if (file.type.startsWith('text/') || file.name.endsWith('.md') || file.name.endsWith('.txt') || file.name.endsWith('.csv')) return FILE_ICONS.text;
  if (file.type.includes('zip') || file.type.includes('tar') || file.type.includes('gzip') || file.name.endsWith('.zip') || file.name.endsWith('.tar') || file.name.endsWith('.gz')) return FILE_ICONS.archive;
  return File;
}

export const FileUpload: React.FC<FileUploadProps> = ({
  onFilesSelected,
  onFileRemoved,
  acceptedTypes = [],
  maxFiles = 10,
  maxSizeMB = 50,
  children,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [uploadedFiles, setUploadedFiles] = useState<UploadedFile[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFiles = useCallback((files: FileList | null) => {
    if (!files) return;

    const newFiles: UploadedFile[] = Array.from(files)
      .filter(file => {
        if (file.size > maxSizeMB * 1024 * 1024) {
          console.warn(`File ${file.name} exceeds ${maxSizeMB}MB limit`);
          return false;
        }
        if (acceptedTypes.length > 0 && !acceptedTypes.some(type => file.type.includes(type) || file.name.endsWith(type))) {
          return false;
        }
        return true;
      })
      .slice(0, maxFiles - uploadedFiles.length)
      .map(file => ({
        id: `file_${Date.now()}_${Math.random().toString(36).slice(2)}`,
        file,
        status: 'done' as const,
        preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined,
      }));

    setUploadedFiles(prev => [...prev, ...newFiles]);
    onFilesSelected(newFiles);
  }, [uploadedFiles.length, maxFiles, maxSizeMB, acceptedTypes, onFilesSelected]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    handleFiles(e.dataTransfer.files);
  }, [handleFiles]);

  const removeFile = useCallback((id: string) => {
    setUploadedFiles(prev => {
      const file = prev.find(f => f.id === id);
      if (file?.preview) URL.revokeObjectURL(file.preview);
      return prev.filter(f => f.id !== id);
    });
    onFileRemoved?.(id);
  }, [onFileRemoved]);

  const openFilePicker = () => inputRef.current?.click();

  return (
    <div className="w-full">
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={uploadedFiles.length === 0 ? openFilePicker : undefined}
        className={`
          relative border-2 border-dashed rounded-xl transition-all duration-200 cursor-pointer
          ${isDragging
            ? 'border-accent-purple bg-accent-purple/10 scale-[1.02]'
            : uploadedFiles.length === 0
              ? 'border-border-subtle hover:border-accent-purple/40 hover:bg-bg-tertiary/50 py-8'
              : 'border-transparent py-2'
          }
        `}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
          accept={acceptedTypes.join(',')}
        />

        {uploadedFiles.length === 0 && !children && (
          <div className="flex flex-col items-center gap-3 text-text-tertiary">
            <Upload size={24} className={isDragging ? 'text-accent-purple' : ''} />
            <div className="text-center">
              <p className="text-sm font-medium">Drop files here or click to browse</p>
              <p className="text-[10px] mt-1 opacity-60">Up to {maxSizeMB}MB each</p>
            </div>
          </div>
        )}

        {uploadedFiles.length === 0 && children}

        {/* File List */}
        <AnimatePresence>
          {uploadedFiles.length > 0 && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="flex flex-wrap gap-2"
            >
              {uploadedFiles.map((uploadedFile) => {
                const Icon = getFileIcon(uploadedFile.file);
                return (
                  <motion.div
                    key={uploadedFile.id}
                    layout
                    initial={{ opacity: 0, scale: 0.8 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.8 }}
                    className="group flex items-center gap-2 bg-bg-tertiary border border-border-subtle hover:border-accent-purple/30 rounded-lg px-3 py-2 transition-all"
                  >
                    {uploadedFile.preview ? (
                      <img src={uploadedFile.preview} alt="" className="w-6 h-6 rounded object-cover" />
                    ) : (
                      <Icon size={14} className="text-accent-purple shrink-0" />
                    )}
                    <span className="text-xs text-text-secondary truncate max-w-[120px]">
                      {uploadedFile.file.name}
                    </span>
                    <span className="text-[10px] text-text-tertiary">
                      {(uploadedFile.file.size / 1024).toFixed(0)}KB
                    </span>
                    <button
                      onClick={(e) => { e.stopPropagation(); removeFile(uploadedFile.id); }}
                      className="opacity-0 group-hover:opacity-100 p-0.5 hover:bg-red-500/20 rounded transition-all"
                    >
                      <X size={12} className="text-red-400" />
                    </button>
                  </motion.div>
                );
              })}
              {uploadedFiles.length < maxFiles && (
                <motion.button
                  layout
                  onClick={(e) => { e.stopPropagation(); openFilePicker(); }}
                  className="flex items-center gap-1.5 border border-dashed border-border-subtle hover:border-accent-purple/40 rounded-lg px-3 py-2 text-text-tertiary hover:text-text-secondary transition-all text-xs"
                >
                  <Upload size={12} />
                  Add more
                </motion.button>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};

export default FileUpload;
