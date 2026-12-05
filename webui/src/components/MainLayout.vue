<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  NButton,
  NDivider,
  NLayout,
  NLayoutContent,
  NLayoutHeader,
  NLayoutSider,
  NMenu,
  NTag,
  type MenuOption,
} from 'naive-ui';
import { api, auth, clearToken, type AuthMe, type StatusInfo, type UiExtension, type UiPage, type UiSlot } from '../api';
import { icons } from './icons';
import BlockRenderer from './BlockRenderer.vue';
import TopActions from './TopActions.vue';
import { isHidden, loadHidden } from '../ui-visibility';

const emit = defineEmits<{ logout: [] }>();

const route = useRoute();
const router = useRouter();

const me = ref<AuthMe | null>(null);
const pages = ref<UiPage[]>([]);
const extensions = ref<UiExtension[]>([]);
const slots = ref<UiSlot[]>([]);
const status = ref<StatusInfo | null>(null);
let timer: number | null = null;

const headerSlots = computed(() => slots.value.filter((s) => s.name === 'layout.header'));
const sidebarSlots = computed(() => slots.value.filter((s) => s.name === 'layout.sidebar'));

const menuOptions = computed<MenuOption[]>(() => {
  const base: MenuOption[] = [
    { label: '插件', key: '/plugins', icon: icons.plugins },
    ...(extensions.value.length
      ? ([{ label: '扩展', key: '/extensions', icon: icons.extensions }] as MenuOption[])
      : []),
    { label: '日志', key: '/logs', icon: icons.logs },
    { label: '设置', key: '/settings', icon: icons.settings },
    { label: '关于', key: '/about', icon: icons.info },
  ];

  const pageItems: MenuOption[] = pages.value.map((p) => ({
    label: p.title,
    key: `/p/${p.plugin}/${p.id}`,
  }));

  return pageItems.length ? [...base, { type: 'divider', key: 'd-pages' }, ...pageItems] : base;
});

const activeKey = computed(() => route.path);
const connected = computed(() => status.value?.adapters.some((a) => a.connected) ?? false);

const uptimeText = computed(() => {
  const seconds = status.value?.uptime ?? 0;
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d} 天 ${h} 小时`;
  if (h > 0) return `${h} 小时 ${m} 分`;
  return `${m} 分`;
});

const isAdmin = computed(() => me.value?.role === 'admin');

async function refresh(): Promise<void> {
  try {
    const tasks: Array<Promise<unknown>> = [
      api<UiPage[]>('/api/ui/pages').then((v) => (pages.value = v)),
      api<UiSlot[]>('/api/ui/slots').then((v) => (slots.value = v)),
      api<UiExtension[]>('/api/ui/extensions').then((v) => (extensions.value = v)),
      loadHidden(),
    ];
    if (isAdmin.value) tasks.push(api<StatusInfo>('/api/status').then((v) => (status.value = v)));
    await Promise.all(tasks);
  } catch {
    // 静默：网络抖动时不打断界面
  }
}

function navigate(key: string): void {
  void router.push(key);
}

async function logout(): Promise<void> {
  try {
    await auth.logout();
  } catch {
    // ignore
  }
  clearToken();
  emit('logout');
}

onMounted(async () => {
  try {
    me.value = await auth.me();
  } catch {
    // ignore
  }
  await refresh();
  timer = window.setInterval(() => void refresh(), 3000);
});

onUnmounted(() => {
  if (timer !== null) window.clearInterval(timer);
});
</script>

<template>
  <NLayout class="layout" has-sider>
    <NLayoutSider class="sider" :width="216" bordered>
      <div v-if="!isHidden('layout.brand')" class="brand">
        <img class="brand-logo" src="/logo-192.png" alt="CirnoBot" />
        <div>
          <div class="brand-name">CirnoBot</div>
          <div class="brand-ver">v{{ me?.version ?? '…' }}</div>
        </div>
      </div>

      <div class="menu-wrap">
        <NMenu :options="menuOptions" :value="activeKey" :indent="16" @update:value="navigate" />
      </div>

      <div class="sider-bottom">
        <!-- 插件注入：侧栏底部（只有插件注入了内容才显示分隔线） -->
        <template v-for="(slot, i) in sidebarSlots" :key="`s-${i}`">
          <BlockRenderer :block="slot.content" />
        </template>

        <NDivider v-if="sidebarSlots.length" style="margin: 10px 0" />

        <NButton size="small" quaternary block @click="logout">退出登录</NButton>
      </div>
    </NLayoutSider>

    <NLayout>
      <NLayoutHeader class="header" bordered>
        <div class="header-left">
          <NTag v-if="!isHidden('layout.header.connection')" :type="connected ? 'success' : 'error'" size="small" round>
            {{ connected ? '已连接' : '未连接' }}
          </NTag>
          <span v-if="isAdmin" class="muted">运行 {{ uptimeText }}</span>
          <span v-else class="muted">普通用户模式</span>
        </div>

        <div class="header-right">
          <!-- 插件注入：顶栏右侧 -->
          <template v-for="(slot, i) in headerSlots" :key="`h-${i}`">
            <BlockRenderer :block="slot.content" />
          </template>
          <span v-if="isAdmin && !isHidden('layout.header.stats')" class="muted mono">
            事件 {{ status?.stats.events ?? 0 }} · 命令 {{ status?.stats.commands ?? 0 }}
          </span>
          <TopActions />
        </div>
      </NLayoutHeader>

      <NLayoutContent
        class="content"
        content-style="padding: 0 20px 20px; height: calc(100vh - 52px); overflow: auto;"
      >
        <div class="page-wrap">
          <RouterView />
        </div>
      </NLayoutContent>
    </NLayout>
  </NLayout>
</template>

<style scoped>
.layout {
  height: 100vh;
  overflow: hidden;
}

.sider {
  height: 100vh;
}

.sider :deep(.n-layout-sider-scroll-container) {
  height: 100vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 16px 16px 10px;
  flex-shrink: 0;
}

.brand-logo {
  width: 34px;
  height: 34px;
  border-radius: 9px;
  object-fit: cover;
}

.brand-name {
  font-weight: 700;
  font-size: 15px;
  letter-spacing: 0.3px;
}

.brand-ver {
  font-size: 11px;
  color: #7a7a8c;
}

.menu-wrap {
  flex: 1;
  overflow-y: auto;
  min-height: 0;
}

.sider-bottom {
  flex-shrink: 0;
  padding: 8px 10px 12px;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}

.user {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 4px 4px 10px;
}

.user-icon {
  color: #8a9ab8;
  display: flex;
}

.user-meta {
  min-width: 0;
}

.user-name {
  font-size: 12.5px;
  color: #d6d6e2;
}

.user-role {
  font-size: 11px;
  color: #6d6d7e;
}

.header {
  height: 52px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 20px;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 12px;
}

.header-right {
  display: flex;
  align-items: center;
  gap: 14px;
}

.muted {
  color: #8a8a9c;
  font-size: 12px;
}

/* 内容区顶部留白放在这里，让页面内的 sticky 工具栏可以贴住内容区顶部 */
.page-wrap {
  padding-top: 20px;
  height: 100%;
  box-sizing: border-box;
}

.mono {
  font-family: 'Cascadia Code', Consolas, monospace;
}
</style>
