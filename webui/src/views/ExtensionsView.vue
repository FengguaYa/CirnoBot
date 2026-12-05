<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { NEmpty, NSpin, NTab, NTabs } from 'naive-ui';
import { useRoute, useRouter } from 'vue-router';
import { api, getToken, type UiExtension } from '../api';

const route = useRoute();
const router = useRouter();

const extensions = ref<UiExtension[]>([]);
const loading = ref(true);
const current = ref('');

function keyOf(ext: UiExtension): string {
  return `${ext.plugin}/${ext.id}`;
}

function labelOf(ext: UiExtension): string {
  return ext.icon ? `${ext.icon} ${ext.title}` : ext.title;
}

const active = computed(() => extensions.value.find((e) => keyOf(e) === current.value));

const src = computed(() => {
  const ext = active.value;
  if (!ext) return '';
  return `/api/ext/${encodeURIComponent(ext.plugin)}/${encodeURIComponent(ext.id)}/?token=${encodeURIComponent(getToken())}`;
});

onMounted(async () => {
  try {
    extensions.value = await api<UiExtension[]>('/api/ui/extensions');
    const qPlugin = typeof route.query['plugin'] === 'string' ? route.query['plugin'] : '';
    const qId = typeof route.query['id'] === 'string' ? route.query['id'] : '';
    const fromQuery = qPlugin && qId ? `${qPlugin}/${qId}` : '';
    const first = extensions.value[0];
    current.value = fromQuery || (first ? keyOf(first) : '');
  } catch {
    extensions.value = [];
  } finally {
    loading.value = false;
  }
});

watch(current, (value) => {
  const [plugin, id] = value.split('/');
  if (!plugin || !id) return;
  void router.replace({ path: '/extensions', query: { plugin, id } });
});
</script>

<template>
  <div class="page">
    <!-- 横排选择：哪个扩展页面 -->
    <NTabs
      v-if="extensions.length > 0"
      v-model:value="current"
      type="line"
      size="medium"
      class="tabs"
    >
      <NTab v-for="ext in extensions" :key="keyOf(ext)" :name="keyOf(ext)">
        {{ labelOf(ext) }}
      </NTab>
    </NTabs>

    <NSpin :show="loading">
      <NEmpty
        v-if="!loading && extensions.length === 0"
        description="还没有插件注册扩展页面"
        style="margin-top: 60px"
      />

      <iframe
        v-else-if="src"
        :key="src"
        class="frame"
        :src="src"
        sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-modals"
      />
    </NSpin>
  </div>
</template>

<style scoped>
.page {
  height: 100%;
  display: flex;
  flex-direction: column;
}

.tabs {
  margin-bottom: 12px;
  max-width: 100%;
}

.frame {
  width: 100%;
  height: calc(100vh - 140px);
  border: 1px solid var(--panel-border);
  border-radius: 8px;
  background: transparent;
}
</style>
