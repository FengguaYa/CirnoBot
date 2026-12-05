<script setup lang="ts">
import { computed } from 'vue';
import { NTooltip } from 'naive-ui';
import ThemeToggle from './ThemeToggle.vue';
import { icons } from './icons';
import { isHidden } from '../ui-visibility';

const showGithub = computed(() => !isHidden('layout.header.github'));
const showTheme = computed(() => !isHidden('layout.header.theme'));
const showSep = computed(() => showGithub.value && showTheme.value);
</script>

<template>
  <div v-if="showGithub || showTheme" class="top-actions">
    <NTooltip v-if="showGithub">
      <template #trigger>
        <a
          class="gh"
          href="https://github.com/FengguaYa/CirnoBot"
          target="_blank"
          rel="noopener noreferrer"
          aria-label="GitHub 仓库"
        >
          <component :is="icons.github" />
        </a>
      </template>
      GitHub 仓库
    </NTooltip>

    <!-- 灰色细线分隔 -->
    <span v-if="showSep" class="sep" />

    <ThemeToggle v-if="showTheme" />
  </div>
</template>

<style scoped>
.top-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.gh {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  color: var(--text-muted);
  transition:
    color 0.18s ease,
    background-color 0.18s ease;
}

.gh:hover {
  color: #4da3ff;
  background: rgba(128, 128, 160, 0.16);
}

.sep {
  width: 1px;
  height: 16px;
  background: rgba(128, 128, 155, 0.38);
}
</style>
