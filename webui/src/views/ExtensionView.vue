<script setup lang="ts">
import { computed } from 'vue';
import { getToken } from '../api';

const props = defineProps<{ plugin: string; id: string }>();

// 结尾的斜杠很关键：扩展页面内部的相对路径（./style.css）会以它作为基准目录
const src = computed(
  () =>
    `/api/ext/${encodeURIComponent(props.plugin)}/${encodeURIComponent(props.id)}/?token=${encodeURIComponent(getToken())}`,
);
</script>

<template>
  <div class="wrap">
    <iframe
      class="frame"
      :src="src"
      sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-modals"
    />
  </div>
</template>

<style scoped>
.wrap {
  height: calc(100vh - 92px);
}

.frame {
  width: 100%;
  height: 100%;
  border: 1px solid rgba(128, 128, 160, 0.18);
  border-radius: 8px;
  background: transparent;
}
</style>
