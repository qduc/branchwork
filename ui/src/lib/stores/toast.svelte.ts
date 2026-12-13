import type { ToastTone } from '../types/git';

export interface Toast { id: number; message: string; detail?: string; tone: ToastTone }
class ToastStore {
  items = $state<Toast[]>([]);
  private counter = 0;
  private timers = new Map<number, number>();
  notify(message: string, tone: ToastTone = 'info', detail?: string) {
    const duplicate = this.items.find(item => item.message === message && item.tone === tone && item.detail === detail);
    if (duplicate) {
      if (this.timers.has(duplicate.id)) this.resume(duplicate);
      return duplicate.id;
    }
    const id = ++this.counter;
    const item = { id, message, detail, tone };
    // Fast repeated staging should leave the latest receipt, never a stack over the diff.
    if (tone === 'success') this.dismissSuccess();
    this.items = [...this.items, item];
    this.resume(item);
    return id;
  }
  dismissSuccess() {
    const previous = this.items.find(toast => toast.tone === 'success');
    if (previous) this.dismiss(previous.id);
  }
  notifyError(error: unknown) { return this.notify(error instanceof Error ? error.message : String(error), 'error'); }
  pause(id: number) {
    window.clearTimeout(this.timers.get(id));
    this.timers.delete(id);
  }
  resume(item: Toast) {
    this.pause(item.id);
    this.timers.set(item.id, window.setTimeout(() => this.dismiss(item.id), item.tone === 'error' ? 8000 : 4200));
  }
  dismiss(id: number) {
    this.pause(id);
    this.items = this.items.filter(item => item.id !== id);
  }
}
export const toasts = new ToastStore();
