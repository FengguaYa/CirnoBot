/**
 * UI 元素可见性
 *
 * 插件可以声明隐藏某些元素（ctx.ui.hide），这里统一拉取并判断。
 * 拿不到数据时默认全部显示，不影响正常使用。
 */
import { ref } from 'vue';
import { api } from './api';

const hidden = ref<Set<string>>(new Set());

export async function loadHidden(): Promise<void> {
  try {
    const list = await api<string[]>('/api/ui/public-hidden');
    hidden.value = new Set(Array.isArray(list) ? list : []);
  } catch {
    // 忽略：拿不到就全部显示
  }
}

/** 该元素是否被插件隐藏 */
export function isHidden(id: string): boolean {
  return hidden.value.has(id);
}

/** 全部被隐藏的元素（调试/展示用） */
export function hiddenList(): string[] {
  return [...hidden.value];
}
