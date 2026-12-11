import type { ToastTone } from '../types/git';

export interface Toast { id: number; message: string; detail?: string; tone: ToastTone; expiresAt: number }
class ToastStore {
  items = $state<Toast[]>([]);
  private counter = 0;
  notify(message: string, tone: ToastTone = 'info', detail?: string) {
    const id = ++this.counter;
    const item = { id, message, detail, tone, expiresAt: Date.now() + (tone === 'error' ? 8000 : 4200) };
    this.items = [...this.items, item];
    window.setTimeout(() => this.dismiss(id), item.expiresAt - Date.now());
    return id;
  }
  notifyError(error: unknown) { return this.notify(error instanceof Error ? error.message : String(error), 'error'); }
  dismiss(id: number) { this.items = this.items.filter(item => item.id !== id); }
}
export const toasts = new ToastStore();
