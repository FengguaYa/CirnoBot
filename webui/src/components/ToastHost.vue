<script setup lang="ts">
import { removeToast, toasts } from '../toast';
</script>

<template>
  <div class="toast-host">
    <TransitionGroup name="toast">
      <div
        v-for="t in toasts"
        :key="t.id"
        class="toast"
        :class="`is-${t.type}`"
        @click="removeToast(t.id)"
      >
        <span class="bar" />
        <span class="text">{{ t.text }}</span>
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.toast-host {
  position: fixed;
  right: 20px;
  bottom: 20px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
  z-index: 9999;
  pointer-events: none;
}

.toast {
  pointer-events: auto;
  display: flex;
  align-items: stretch;
  gap: 12px;
  min-width: 220px;
  max-width: 400px;
  padding: 12px 16px 12px 0;
  border-radius: 10px;
  background: var(--toast-bg, #1c1c26);
  color: var(--toast-text, #e8e8ef);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.32);
  border: 1px solid var(--toast-border, rgba(255, 255, 255, 0.08));
  font-size: 13px;
  line-height: 1.5;
  cursor: pointer;
  overflow: hidden;
}

.bar {
  width: 3px;
  flex-shrink: 0;
  border-radius: 0 2px 2px 0;
  background: #4da3ff;
}

.is-success .bar {
  background: #34d399;
}

.is-error .bar {
  background: #f87171;
}

.is-warning .bar {
  background: #fbbf24;
}

.is-info .bar {
  background: #4da3ff;
}

.text {
  padding-top: 1px;
  word-break: break-word;
}

/* 进入：从右侧滑入 */
.toast-enter-from {
  opacity: 0;
  transform: translateX(64px);
}

.toast-enter-active {
  transition:
    opacity 0.28s ease,
    transform 0.28s cubic-bezier(0.22, 1, 0.36, 1);
}

.toast-enter-to {
  opacity: 1;
  transform: translateX(0);
}

/* 离开：向下滑出 */
.toast-leave-from {
  opacity: 1;
  transform: translateY(0);
}

.toast-leave-active {
  transition:
    opacity 0.25s ease-in,
    transform 0.25s ease-in;
  position: absolute;
  right: 20px;
}

.toast-leave-to {
  opacity: 0;
  transform: translateY(28px);
}

html[data-theme='light'] .toast {
  --toast-bg: #ffffff;
  --toast-text: #1f1f2e;
  --toast-border: rgba(20, 20, 40, 0.12);
  box-shadow: 0 12px 32px rgba(30, 30, 60, 0.14);
}
</style>
