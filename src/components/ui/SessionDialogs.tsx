import React, { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle } from 'lucide-react';

/**
 * Replacements for `window.prompt` / `window.confirm`.
 *
 * Tauri's WebView2 host does not implement `prompt()` — it returns null without
 * showing anything, so "Rename session" silently did nothing on Windows. These
 * also match the app's theme instead of rendering a browser-style prompt.
 */

const overlayClasses =
  'fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm';
const panelClasses =
  'w-full max-w-md overflow-hidden rounded-xl border border-border-subtle bg-bg-secondary shadow-2xl';

function useDismissOnEscape(open: boolean, onCancel: () => void) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);
}

export const PromptDialog: React.FC<{
  open: boolean;
  title: string;
  label?: string;
  initialValue?: string;
  confirmLabel?: string;
  validateValue?: (value:string)=>string|undefined;
  error?:string;
  onConfirm: (value: string) => void;
  onCancel: () => void;
}> = ({ open, title, label, initialValue = '', confirmLabel = 'Save', validateValue, error, onConfirm, onCancel }) => {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);
  const errorId=useId();
  const validationError=validateValue?.(value);
  const shownError=validationError||error;

  useEffect(() => {
    if (open) setValue(initialValue);
  }, [open, initialValue]);

  useEffect(() => {
    if (open) requestAnimationFrame(() => inputRef.current?.select());
  }, [open]);

  useDismissOnEscape(open, onCancel);

  const submit = () => {
    const trimmed = value.trim();
    if (!trimmed || validationError) return;
    onConfirm(trimmed);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className={overlayClasses}
          onClick={onCancel}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            className={panelClasses}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="px-5 pt-5">
              <h2 className="text-sm font-semibold text-text-primary">{title}</h2>
              {label && <p className="mt-1 text-xs text-text-tertiary">{label}</p>}
              <input
                ref={inputRef}
                aria-label={label||title}
                aria-invalid={!!shownError}
                aria-describedby={shownError?errorId:undefined}
                value={value}
                onChange={(event) => setValue(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    submit();
                  }
                }}
                className="mt-4 w-full rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-2 text-sm text-text-primary outline-none transition-colors focus:border-accent-purple/50"
              />
              {shownError&&<p id={errorId} role="alert" className="mt-2 text-xs text-red-400">{shownError}</p>}
            </div>
            <div className="mt-5 flex items-center justify-end gap-2 border-t border-border-subtle px-5 py-4">
              <button
                onClick={onCancel}
                className="rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-medium text-text-secondary transition-colors hover:bg-hover-overlay"
                type="button"
              >
                Cancel
              </button>
              <button
                onClick={submit}
                disabled={!value.trim() || !!validationError}
                className="rounded-lg bg-accent-purple px-3 py-1.5 text-xs font-semibold text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
                type="button"
              >
                {confirmLabel}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export const ConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  confirmDisabled?: boolean;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({ open, title, description, confirmLabel = 'Confirm', confirmDisabled = false, destructive = false, onConfirm, onCancel }) => {
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) {
      const frame = requestAnimationFrame(() => (confirmDisabled ? cancelRef : confirmRef).current?.focus());
      return () => cancelAnimationFrame(frame);
    }
  }, [open, confirmDisabled]);

  useDismissOnEscape(open, onCancel);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className={overlayClasses}
          onClick={onCancel}
        >
          <motion.div
            role="alertdialog"
            aria-modal="true"
            aria-label={title}
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            className={panelClasses}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex gap-3 px-5 pt-5">
              {destructive && (
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-500/10 text-red-400">
                  <AlertTriangle size={16} />
                </div>
              )}
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-text-primary">{title}</h2>
                {description && (
                  <p className="mt-1 text-xs leading-5 text-text-tertiary">{description}</p>
                )}
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2 border-t border-border-subtle px-5 py-4">
              <button
                onClick={onCancel}
                ref={cancelRef}
                className="rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-medium text-text-secondary transition-colors hover:bg-hover-overlay"
                type="button"
              >
                Cancel
              </button>
              <button
                ref={confirmRef}
                onClick={onConfirm}
                disabled={confirmDisabled}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold text-white transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  destructive ? 'bg-red-600 hover:bg-red-500' : 'bg-accent-purple hover:bg-accent-purple/90'
                }`}
                type="button"
              >
                {confirmLabel}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
