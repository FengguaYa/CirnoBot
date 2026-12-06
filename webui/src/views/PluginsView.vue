<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  NButton,
  NCard,
  NCheckbox,
  NEmpty,
  NInput,
  NInputNumber,
  NModal,
  NSelect,
  NSpin,
  NTag,
  NSwitch,
} from 'naive-ui';
import { api, post, type ConfigFieldUi, type PluginInfo, type UiPage } from '../api';
import { toast } from '../toast';
import { icons } from '../components/icons';
import { isHidden } from '../ui-visibility';

const router = useRouter();

const loading = ref(true);
const plugins = ref<PluginInfo[]>([]);
const pages = ref<UiPage[]>([]);
const keyword = ref('');
const importing = ref(false);
const showTags = ref(localStorage.getItem('cirno_show_tags') !== 'false');
const showRealName = ref(localStorage.getItem('cirno_show_realname') !== 'false');

const showConfig = ref(false);
const editing = ref<PluginInfo | null>(null);
const draft = ref<Record<string, unknown>>({});

const showDelete = ref(false);
const deleting = ref<PluginInfo | null>(null);
const deleteConfig = ref(false);

const fileInput = ref<HTMLInputElement | null>(null);

const runningCount = computed(() => plugins.value.filter((p) => p.status === 'running').length);

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase();
  if (!k) return plugins.value;
  return plugins.value.filter((p) => {
    const haystack = [p.name, p.displayName ?? '', p.description, p.author ?? '', ...(p.tags ?? [])]
      .join(' ')
      .toLowerCase();
    return haystack.includes(k);
  });
});

async function refresh(): Promise<void> {
  loading.value = true;
  try {
    [plugins.value, pages.value] = await Promise.all([
      api<PluginInfo[]>('/api/plugins'),
      api<UiPage[]>('/api/ui/pages'),
    ]);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    loading.value = false;
  }
}

async function doAction(plugin: PluginInfo, action: 'enable' | 'disable' | 'reload'): Promise<void> {
  try {
    await post(`/api/plugins/${plugin.name}/${action}`);
    toast.success(`${plugin.name} ${{ enable: '已启用', disable: '已禁用', reload: '已重载' }[action]}`);
    await refresh();
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function doRemove(): Promise<void> {
  const plugin = deleting.value;
  if (!plugin) return;
  try {
    await api(`/api/plugins/${encodeURIComponent(plugin.name)}`, {
      method: 'DELETE',
      body: JSON.stringify({ deleteConfig: deleteConfig.value }),
    });
    toast.success(
      `已删除 ${plugin.displayName || plugin.name}${deleteConfig.value ? '（含配置与数据）' : '（配置已保留）'}`,
    );
    showDelete.value = false;
    deleting.value = null;
    await refresh();
  } catch (err) {
    toast.error((err as Error).message);
  }
}

function openDelete(plugin: PluginInfo): void {
  deleting.value = plugin;
  deleteConfig.value = false;
  showDelete.value = true;
}

// ---------- 导入 ----------

function pickFile(): void {
  fileInput.value?.click();
}

async function onFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;

  if (!file.name.toLowerCase().endsWith('.zip')) {
    toast.error('请选择 .zip 压缩包');
    return;
  }

  importing.value = true;
  try {
    const form = new FormData();
    form.append('file', file, file.name);
    const res = await api<{ ok: boolean; plugin: { name: string } }>('/api/plugins/import', {
      method: 'POST',
      body: form,
    });
    toast.success(`已导入插件 ${res.plugin.name}`);
    await refresh();
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    importing.value = false;
  }
}

// ---------- 配置 ----------

function openConfig(plugin: PluginInfo): void {
  editing.value = plugin;
  draft.value = JSON.parse(JSON.stringify(plugin.config ?? {})) as Record<string, unknown>;
  showConfig.value = true;
}

async function saveConfig(): Promise<void> {
  if (!editing.value) return;
  try {
    await post(`/api/plugins/${editing.value.name}/config`, draft.value);
    toast.success('配置已保存并即时生效');
    showConfig.value = false;
    await refresh();
  } catch (err) {
    toast.error((err as Error).message);
  }
}

function openPage(plugin: PluginInfo): void {
  const page = pages.value.find((p) => p.plugin === plugin.name);
  if (!page) {
    toast.warning('该插件没有注册页面');
    return;
  }
  void router.push(`/p/${page.plugin}/${page.id}`);
}

function statusTag(status: PluginInfo['status']): { type: 'success' | 'default' | 'error'; text: string } {
  if (status === 'running') return { type: 'success', text: '运行中' };
  if (status === 'error') return { type: 'error', text: '出错' };
  return { type: 'default', text: '已禁用' };
}

function fieldUi(key: string): ConfigFieldUi {
  return editing.value?.configUi?.[key] ?? {};
}

function fieldType(key: string, value: unknown): string {
  const declared = fieldUi(key).type;
  if (declared) return declared;
  if (typeof value === 'boolean') return 'switch';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'string') return 'text';
  return 'json';
}

function setValue(key: string, value: unknown): void {
  draft.value[key] = value;
}

function isComplex(value: unknown): boolean {
  return typeof value === 'object' && value !== null;
}

function complexValue(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function setComplex(key: string, text: string): void {
  try {
    draft.value[key] = JSON.parse(text) as unknown;
  } catch {
    // 非法 JSON：等用户改对
  }
}

onMounted(() => void refresh());
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h2 class="title">插件</h2>
        <p class="sub">运行中 {{ runningCount }} / {{ plugins.length }}</p>
      </div>

      <div class="tools">
        <NInput
          v-if="!isHidden('plugins.toolbar.search')"
          v-model:value="keyword"
          placeholder="搜索插件 / 描述 / 标签"
          clearable
          class="search"
        >
          <template #prefix>
            <component :is="icons.search" />
          </template>
        </NInput>

        <NButton v-if="!isHidden('plugins.toolbar.import')" size="small" :loading="importing" @click="pickFile">
          <template #icon>
            <component :is="icons.upload" />
          </template>
          导入插件
        </NButton>
        <input ref="fileInput" type="file" accept=".zip" hidden @change="onFileChange" />

        <NButton v-if="!isHidden('plugins.toolbar.refresh')" size="small" quaternary @click="refresh">
          刷新
        </NButton>
      </div>
    </div>

    <NSpin :show="loading">
      <NEmpty
        v-if="!loading && plugins.length === 0"
        description="还没有插件，把插件目录放进 plugins/ 或点击「导入插件」"
      />
      <NEmpty
        v-else-if="!loading && filtered.length === 0"
        :description="`没有匹配「${keyword}」的插件`"
      />

      <div v-else class="grid">
        <NCard v-for="plugin in filtered" :key="plugin.name" size="small" class="card">
          <template #header>
            <div class="card-head">
              <div class="name-block">
                <span class="plugin-name">{{ plugin.displayName || plugin.name }}</span>
                <span
                  v-if="showRealName && plugin.displayName && plugin.displayName !== plugin.name"
                  class="plugin-dir mono"
                >
                  {{ plugin.name }}
                </span>
              </div>
              <NTag :type="statusTag(plugin.status).type" size="small" round>
                {{ statusTag(plugin.status).text }}
              </NTag>
            </div>
          </template>

          <div class="meta">
            <div class="meta-line">
              <span v-if="plugin.version" class="mono version">v{{ plugin.version }}</span>
              <span v-if="plugin.author" class="author">by {{ plugin.author }}</span>
            </div>
            <span v-if="plugin.description" class="desc">{{ plugin.description }}</span>
          </div>

          <div v-if="showTags && plugin.tags && plugin.tags.length" class="tags">
            <NTag v-for="tag in plugin.tags" :key="tag" size="tiny" :bordered="false">{{ tag }}</NTag>
          </div>

          <p v-if="plugin.error" class="error">{{ plugin.error }}</p>

          <template #footer>
            <div class="actions">
              <NButton
                v-if="plugin.status !== 'running'"
                size="tiny"
                type="primary"
                @click="doAction(plugin, 'enable')"
              >
                启用
              </NButton>
              <NButton v-else size="tiny" @click="doAction(plugin, 'disable')">禁用</NButton>

              <NButton v-if="plugin.status === 'running'" size="tiny" quaternary @click="doAction(plugin, 'reload')">
                重载
              </NButton>
              <NButton size="tiny" quaternary @click="openConfig(plugin)">配置</NButton>
              <NButton v-if="plugin.pageCount > 0" size="tiny" quaternary @click="openPage(plugin)">
                打开页面
              </NButton>

              <NButton size="tiny" quaternary type="error" @click="openDelete(plugin)">删除</NButton>
            </div>
          </template>
        </NCard>
      </div>
    </NSpin>

    <NModal
      v-model:show="showConfig"
      preset="card"
      style="width: 640px; max-width: 92vw"
      :title="`${editing?.name ?? ''} 配置`"
    >      <div v-if="!draft || Object.keys(draft).length === 0" class="muted">该插件没有可配置项</div>

      <div v-else class="form">
        <div v-for="(value, key) in draft" :key="key" class="form-row">
          <label class="form-label">{{ fieldUi(key).label ?? key }}</label>

          <NSelect
            v-if="fieldType(key, value) === 'select'"
            :value="value as string"
            :options="fieldUi(key).options ?? []"
            @update:value="(v: string) => setValue(key as string, v)"
          />
          <NSwitch
            v-else-if="fieldType(key, value) === 'switch'"
            :value="value as boolean"
            @update:value="(v: boolean) => setValue(key as string, v)"
          />
          <NInputNumber
            v-else-if="fieldType(key, value) === 'number'"
            :value="value as number"
            style="width: 100%"
            @update:value="(v: number | null) => setValue(key as string, v ?? 0)"
          />
          <NInput
            v-else-if="fieldType(key, value) === 'password'"
            type="password"
            show-password-on="click"
            :value="String(value ?? '')"
            :placeholder="fieldUi(key).placeholder"
            @update:value="(v: string) => setValue(key as string, v)"
          />
          <NInput
            v-else-if="fieldType(key, value) === 'textarea'"
            type="textarea"
            :autosize="{ minRows: 3, maxRows: 10 }"
            :value="String(value ?? '')"
            :placeholder="fieldUi(key).placeholder"
            @update:value="(v: string) => setValue(key as string, v)"
          />
          <NInput
            v-else-if="fieldType(key, value) === 'text'"
            :value="String(value ?? '')"
            :placeholder="fieldUi(key).placeholder"
            @update:value="(v: string) => setValue(key as string, v)"
          />
          <NInput
            v-else
            type="textarea"
            :autosize="{ minRows: 3, maxRows: 10 }"
            :value="complexValue(value)"
            class="mono"
            @update:value="(v: string) => setComplex(key as string, v)"
          />

          <p v-if="fieldUi(key).description" class="field-desc">{{ fieldUi(key).description }}</p>
          <p v-else-if="isComplex(value)" class="field-desc">JSON 格式</p>
        </div>
      </div>

      <template #footer>
        <div class="modal-footer">
          <NButton @click="showConfig = false">取消</NButton>
          <NButton type="primary" @click="saveConfig">保存</NButton>
        </div>
      </template>
    </NModal>

    <NModal
      v-model:show="showDelete"
      preset="card"
      style="width: 460px; max-width: 92vw"
      title="删除插件"
    >
      <p class="del-text">
        确定删除「{{ deleting?.displayName || deleting?.name || '' }}」？插件目录会被移除。
      </p>
      <NCheckbox v-model:checked="deleteConfig">同时删除配置与数据（不可恢复）</NCheckbox>

      <template #footer>
        <div class="modal-footer">
          <NButton @click="showDelete = false">取消</NButton>
          <NButton type="error" @click="doRemove">删除</NButton>
        </div>
      </template>
    </NModal>
  </div>
</template>

<style scoped>
.page {
  max-width: 1280px;
}

.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 18px;
  flex-wrap: wrap;
}

.title {
  margin: 0;
  font-size: 20px;
}

.sub {
  margin: 4px 0 0;
  color: var(--text-muted);
  font-size: 12px;
}

.tools {
  display: flex;
  align-items: center;
  gap: 10px;
}

.search {
  width: 240px;
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 14px;
}

.card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.name-block {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.plugin-name {
  font-weight: 600;
}

.plugin-dir {
  font-size: 10.5px;
  color: var(--text-dim);
  opacity: 0.8;
}

.meta {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  color: var(--text-muted);
}

.meta-line {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.version {
  font-size: 11px;
}

.author {
  font-size: 11px;
  opacity: 0.85;
}

.desc {
  line-height: 1.5;
}

.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}

.error {
  margin: 10px 0 0;
  color: #ff7b7b;
  font-size: 12px;
  word-break: break-all;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.form {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

/* 左标签 + 右控件，同行显示 */
.form-row {
  display: grid;
  grid-template-columns: 190px minmax(0, 1fr);
  align-items: center;
  column-gap: 14px;
  row-gap: 4px;
  padding: 7px 0;
}

.form-label {
  font-size: 13px;
  color: var(--text-body);
  line-height: 1.5;
}

/* 开关靠右 */
.form-row :deep(.n-switch) {
  justify-self: end;
}

.field-desc {
  grid-column: 2;
  margin: 0;
  font-size: 11px;
  color: var(--text-dim);
}

.muted {
  color: var(--text-muted);
  font-size: 13px;
}

.modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

.del-text {
  margin: 0 0 14px;
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-body);
}
</style>
