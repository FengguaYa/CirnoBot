/**
 * 主题模式：light / dark / system
 * 默认跟随系统，选择持久化到 localStorage。
 */
import { computed, ref } from 'vue';

export type ThemeMode = 'light' | 'dark' | 'system';

const KEY = 'cirno_theme';

const stored = localStorage.getItem(KEY);
const mode = ref<ThemeMode>(stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system');

const media = window.matchMedia('(prefers-color-scheme: dark)');
const systemDark = ref(media.matches);
media.addEventListener('change', (e) => {
  systemDark.value = e.matches;
});

export const themeMode = mode;

/** 当前是否暗色 */
export const isDark = computed(() => (mode.value === 'system' ? systemDark.value : mode.value === 'dark'));

export function setThemeMode(next: ThemeMode): void {
  mode.value = next;
  localStorage.setItem(KEY, next);
}

/** 循环切换：system → light → dark */
export function cycleTheme(): ThemeMode {
  const order: ThemeMode[] = ['system', 'light', 'dark'];
  const index = order.indexOf(mode.value);
  const next = order[(index + 1) % order.length] ?? 'system';
  setThemeMode(next);
  return next;
}

export const themeLabel: Record<ThemeMode, string> = {
  system: '跟随系统',
  light: '白天模式',
  dark: '暗色模式',
};
