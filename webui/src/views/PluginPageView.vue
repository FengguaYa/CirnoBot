<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { NEmpty, NSpin } from 'naive-ui';
import { api, type UiPage } from '../api';
import BlockRenderer from '../components/BlockRenderer.vue';

const props = defineProps<{ plugin: string; pageId: string }>();

const pages = ref<UiPage[]>([]);
const loading = ref(true);

const page = computed(
  () => pages.value.find((p) => p.plugin === props.plugin && p.id === props.pageId) ?? null,
);

async function load(): Promise<void> {
  loading.value = true;
  try {
    pages.value = await api<UiPage[]>('/api/ui/pages');
  } catch {
    pages.value = [];
  } finally {
    loading.value = false;
  }
}

watch(() => [props.plugin, props.pageId], () => void load());
onMounted(() => void load());
</script>

<template>
  <div class="page">
    <NSpin :show="loading">
      <NEmpty v-if="!loading && !page" description="页面不存在或插件已卸载" />

      <template v-else-if="page">
        <div class="head">
          <h2 class="title">{{ page.icon }} {{ page.title }}</h2>
          <p v-if="page.description" class="sub">{{ page.description }}</p>
          <p class="sub mono">来自插件 {{ page.plugin }}</p>
        </div>

        <BlockRenderer v-for="(block, i) in page.blocks" :key="i" :block="block" />
      </template>
    </NSpin>
  </div>
</template>

<style scoped>
.page {
  max-width: 1000px;
}

.head {
  margin-bottom: 18px;
}

.title {
  margin: 0;
  font-size: 20px;
}

.sub {
  margin: 4px 0 0;
  color: #8a8a9c;
  font-size: 12px;
}
</style>
