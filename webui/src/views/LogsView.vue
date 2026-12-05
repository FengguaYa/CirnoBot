<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { NButton, NCheckbox, NCheckboxGroup, NEmpty, NTag } from 'naive-ui';
import { api, getToken, type LogEntry } from '../api';

const logs = ref<LogEntry[]>([]);
const levels = ref<string[]>(['info', 'warn', 'error']);
const autoScroll = ref(true);
const connected = ref(false);

const listEl = ref<HTMLElement | null>(null);
let es: EventSource | null = null;

const LEVELS = [
  { label: 'DEBUG', value: 'debug' },
  { label: 'INFO', value: 'info' },
  { label: 'WARN', value: 'warn' },
  { label: 'ERROR', value: 'error' },
];

const filtered = computed(() => logs.value.filter((e) => levels.value.includes(e.level)));

function scrollToBottom(): void {
  if (!autoScroll.value) return;
  void nextTick(() => {
    const el = listEl.value;
    if (el) el.scrollTop = el.scrollHeight;
  });
}

function append(entry: LogEntry): void {
  logs.value.push(entry);
  if (logs.value.length > 2000) logs.value.splice(0, logs.value.length - 2000);
  scrollToBottom();
}

async function loadInitial(): Promise<void> {
  try {
    const data = await api<{ logs: LogEntry[] }>('/api/logs?limit=300');
    logs.value = data.logs;
    scrollToBottom();
  } catch {
    // ignore
  }
}

function connect(): void {
  const token = getToken();
  es = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
  es.addEventListener('hello', () => {
    connected.value = true;
  });
  es.addEventListener('log', (event: MessageEvent) => {
    try {
      append(JSON.parse(event.data) as LogEntry);
    } catch {
      // ignore
    }
  });
  es.onerror = () => {
    connected.value = false;
  };
  es.onopen = () => {
    connected.value = true;
  };
}

function levelType(level: LogEntry['level']): 'default' | 'info' | 'warning' | 'error' {
  if (level === 'error') return 'error';
  if (level === 'warn') return 'warning';
  if (level === 'debug') return 'default';
  return 'info';
}

watch(levels, () => scrollToBottom());

onMounted(() => {
  void loadInitial();
  connect();
});

onUnmounted(() => {
  es?.close();
  es = null;
});
</script>

<template>
  <div class="page">
    <div class="head">
      <div class="head-left">
        <h2 class="title">日志</h2>
        <NTag :type="connected ? 'success' : 'default'" size="small" round>
          {{ connected ? '实时' : '未连接' }}
        </NTag>
      </div>
      <div class="head-right">
        <NCheckboxGroup v-model:value="levels">
          <NCheckbox v-for="l in LEVELS" :key="l.value" :value="l.value" :label="l.label" />
        </NCheckboxGroup>
        <NCheckbox v-model:checked="autoScroll" label="自动滚动" />
        <NButton size="tiny" quaternary @click="logs = []">清空</NButton>
      </div>
    </div>

    <div ref="listEl" class="log-list">
      <NEmpty v-if="filtered.length === 0" description="暂无日志" style="margin-top: 40px" />
      <div v-for="(entry, i) in filtered" :key="`${entry.ts}-${i}`" class="log-row">
        <span class="time mono">{{ entry.time }}</span>
        <NTag :type="levelType(entry.level)" size="tiny" class="lvl">{{ entry.level.toUpperCase() }}</NTag>
        <span v-if="entry.scope" class="scope mono">{{ entry.scope }}</span>
        <span class="msg">{{ entry.msg }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.page {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}

.head-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.head-right {
  display: flex;
  align-items: center;
  gap: 18px;
  flex-wrap: wrap;
}

.title {
  margin: 0;
  font-size: 20px;
}

.log-list {
  flex: 1;
  overflow: auto;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 8px;
  padding: 8px 12px;
  background: #0c0c10;
}

.log-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 3px 0;
  font-size: 12.5px;
  line-height: 1.55;
  border-bottom: 1px solid rgba(255, 255, 255, 0.03);
}

.time {
  color: #6a6a7c;
  flex-shrink: 0;
}

.lvl {
  flex-shrink: 0;
}

.scope {
  color: #7f7fd0;
  flex-shrink: 0;
}

.msg {
  color: #d6d6e2;
  word-break: break-all;
  white-space: pre-wrap;
}
</style>
