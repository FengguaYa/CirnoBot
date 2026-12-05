<script setup lang="ts">
import { computed } from 'vue';
import { NButton, NTooltip } from 'naive-ui';
import { cycleTheme, themeLabel, themeMode } from '../theme';
import { icons } from './icons';

const title = computed(() => `主题：${themeLabel[themeMode.value]}（点击切换）`);
const icon = computed(() => {
  if (themeMode.value === 'light') return icons.sun;
  if (themeMode.value === 'dark') return icons.moon;
  return icons.monitor;
});
</script>

<template>
  <NTooltip>
    <template #trigger>
      <NButton quaternary circle size="small" aria-label="切换主题" @click="cycleTheme()">
        <template #icon>
          <component :is="icon" />
        </template>
      </NButton>
    </template>
    {{ title }}
  </NTooltip>
</template>
