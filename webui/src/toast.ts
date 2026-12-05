/**
 * 右下角 Toast（替代居中弹出的 message）
 *
 * 动效：从右侧滑入，消失时向下滑出。
 */
import { reactive } from 'vue';

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: number;
  type: ToastType;
  text: string;
}

let seq = 0;
const timers = new Map<number, number>();

export const toasts = reactive<ToastItem[]>([]);

function dismiss(id: number): void {
  const index = toasts.findIndex((t) => t.id === id);
  if (index >= 0) toasts.splice(index, 1);
  const handle = timers.get(id);
  if (handle !== undefined) {
    window.clearTimeout(handle);
    timers.delete(id);
  }
}

function push(type: ToastType, text: string, duration = 3000): number {
  const id = ++seq;
  toasts.push({ id, type, text });
  timers.set(
    id,
    window.setTimeout(() => dismiss(id), duration),
  );
  // 最多同时显示 5 条
  if (toasts.length > 5) {
    const oldest = toasts[0];
    if (oldest) dismiss(oldest.id);
  }
  return id;
}

export function removeToast(id: number): void {
  dismiss(id);
}

export const toast = {
  success: (text: string, duration?: number) => push('success', text, duration),
  error: (text: string, duration?: number) => push('error', text, duration),
  warning: (text: string, duration?: number) => push('warning', text, duration),
  info: (text: string, duration?: number) => push('info', text, duration),
};
