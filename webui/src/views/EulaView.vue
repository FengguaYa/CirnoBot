<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { NButton, NCard, NSpin } from 'naive-ui';
import { auth, clearToken } from '../api';
import { renderMarkdown } from '../lib/markdown';
import { toast } from '../toast';

const emit = defineEmits<{ accepted: []; rejected: [] }>();

const text = ref('');
const loading = ref(true);
const submitting = ref(false);

const html = computed(() => renderMarkdown(text.value));

async function accept(): Promise<void> {
  submitting.value = true;
  try {
    await auth.acceptEula();
    emit('accepted');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    submitting.value = false;
  }
}

function reject(): void {
  clearToken();
  emit('rejected');
}

onMounted(async () => {
  try {
    text.value = await auth.eulaText();
  } catch {
    text.value = '协议加载失败。';
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <div class="wrap">
    <NCard class="card" title="使用协议" size="large">
      <NSpin :show="loading">
        <div class="doc markdown" v-html="html" />
      </NSpin>

      <template #footer>
        <div class="footer">
          <NButton quaternary @click="reject">不同意并退出</NButton>
          <NButton type="primary" :loading="submitting" :disabled="loading" @click="accept">
            同意并继续
          </NButton>
        </div>
      </template>
    </NCard>
  </div>
</template>

<style scoped>
.wrap {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 32px 16px;
  box-sizing: border-box;
}

.card {
  width: 780px;
  max-width: 100%;
}

.doc {
  max-height: 56vh;
  overflow: auto;
  padding-right: 10px;
  font-size: 13px;
  line-height: 1.75;
  color: var(--text-body);
}

.markdown :deep(h1) {
  font-size: 19px;
  margin: 0 0 12px;
}

.markdown :deep(h2) {
  font-size: 16px;
  margin: 20px 0 8px;
}

.markdown :deep(h3) {
  font-size: 14px;
  margin: 16px 0 6px;
}

.markdown :deep(p) {
  margin: 6px 0;
}

.markdown :deep(ul) {
  margin: 6px 0;
  padding-left: 22px;
}

.markdown :deep(li) {
  margin: 3px 0;
}

.markdown :deep(hr) {
  border: 0;
  border-top: 1px solid rgba(128, 128, 160, 0.22);
  margin: 14px 0;
}

.markdown :deep(blockquote) {
  margin: 10px 0;
  padding: 6px 12px;
  border-left: 3px solid rgba(77, 163, 255, 0.5);
  background: rgba(77, 163, 255, 0.06);
  border-radius: 0 6px 6px 0;
}

.markdown :deep(blockquote p) {
  margin: 2px 0;
}

.markdown :deep(code) {
  background: rgba(128, 128, 160, 0.16);
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 12px;
}

.markdown :deep(a) {
  color: #4da3ff;
}

.markdown :deep(strong) {
  color: inherit;
  font-weight: 600;
}

.footer {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
}
</style>
