/// <reference types="vite/client" />

interface Window {
  __BRANCHWORK_TITLEBAR__?: boolean;
  __BRANCHWORK_FILE_MENU__?: boolean;
  __TAURI__?: {
    window: { getCurrentWindow(): {
      startDragging(): Promise<void>;
      minimize(): Promise<void>;
      toggleMaximize(): Promise<void>;
      isMaximized(): Promise<boolean>;
      close(): Promise<void>;
    } };
    core: { invoke: <T = unknown>(command: string, args?: Record<string, unknown>) => Promise<T> };
    event?: { listen: (event: string, callback: (event: { payload: unknown }) => void) => Promise<() => void> };
  };
}
