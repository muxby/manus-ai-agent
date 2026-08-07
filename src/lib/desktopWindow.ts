type ResizeDirection =
  | 'East'
  | 'North'
  | 'NorthEast'
  | 'NorthWest'
  | 'South'
  | 'SouthEast'
  | 'SouthWest'
  | 'West';

type TauriWindowApi = {
  getCurrentWindow: () => {
    minimize: () => Promise<void>;
    toggleMaximize: () => Promise<void>;
    close: () => Promise<void>;
    startDragging: () => Promise<void>;
    startResizeDragging: (direction: ResizeDirection) => Promise<void>;
    setResizable: (resizable: boolean) => Promise<void>;
    setMaximizable: (maximizable: boolean) => Promise<void>;
    setMinimizable: (minimizable: boolean) => Promise<void>;
    setClosable: (closable: boolean) => Promise<void>;
    setSizeConstraints: (constraints: { minWidth: number; minHeight: number } | null) => Promise<void>;
  };
};

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && (
    '__TAURI_INTERNALS__' in window ||
    '__TAURI__' in window
  );
}

async function getCurrentDesktopWindow() {
  const tauriWindow = await import('@tauri-apps/api/window' as any) as TauriWindowApi;
  return tauriWindow.getCurrentWindow();
}

export async function ensureDesktopWindowBehavior(): Promise<void> {
  if (!isTauriRuntime()) return;
  const currentWindow = await getCurrentDesktopWindow();
  await Promise.all([
    currentWindow.setResizable(true),
    currentWindow.setMaximizable(true),
    currentWindow.setMinimizable(true),
    currentWindow.setClosable(true),
    currentWindow.setSizeConstraints({ minWidth: 1280, minHeight: 640 }),
  ]);
}

export async function minimizeDesktopWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await (await getCurrentDesktopWindow()).minimize();
}

export async function toggleMaximizeDesktopWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await (await getCurrentDesktopWindow()).toggleMaximize();
}

export async function closeDesktopWindow(): Promise<void> {
  if (!isTauriRuntime()) {
    window.close();
    return;
  }
  await (await getCurrentDesktopWindow()).close();
}

export async function startDesktopWindowDrag(): Promise<void> {
  if (!isTauriRuntime()) return;
  await (await getCurrentDesktopWindow()).startDragging();
}

export async function startDesktopWindowResize(direction: ResizeDirection): Promise<void> {
  if (!isTauriRuntime()) return;
  await (await getCurrentDesktopWindow()).startResizeDragging(direction);
}
