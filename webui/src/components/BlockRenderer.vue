<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import {
  NButton,
  NCard,
  NDataTable,
  NEmpty,
  NForm,
  NFormItem,
  NInput,
  NInputNumber,
  NSelect,
  NSpace,
  NSwitch,
  NTag,
} from 'naive-ui';
import { api, post, type UiBlock } from '../api';
import { toast } from '../toast';

const props = defineProps<{ block: UiBlock }>();

const tableData = ref<Array<Record<string, unknown>>>([]);
const tableLoading = ref(false);

const formValues = ref<Record<string, unknown>>({});
const submitting = ref(false);

const tableColumns = computed(() => {
  if (props.block.type !== 'table') return [];
  return props.block.columns.map((c) => ({
    title: c.label,
    key: c.key,
    width: c.width,
    ellipsis: { tooltip: true },
    render: (row: Record<string, unknown>) => {
      const value = row[c.key];
      if (typeof value === 'number' && (c.key === 'addedAt' || c.key.endsWith('At'))) {
        return new Date(value).toLocaleString();
      }
      return value === undefined || value === null ? '' : String(value);
    },
  }));
});

async function loadTable(source: string): Promise<void> {
  tableLoading.value = true;
  try {
    const data = await api<unknown>(source);
    tableData.value = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
  } catch (err) {
    toast.error((err as Error).message);
    tableData.value = [];
  } finally {
    tableLoading.value = false;
  }
}

function initForm(): void {
  if (props.block.type !== 'form') return;
  const values: Record<string, unknown> = {};
  for (const field of props.block.fields) {
    const fallback =
      field.type === 'switch' ? false : field.type === 'number' ? 0 : field.type === 'tags' ? [] : '';
    values[field.key] = field.default ?? fallback;
  }
  formValues.value = values;
}

async function submit(): Promise<void> {
  if (props.block.type !== 'form') return;
  submitting.value = true;
  try {
    await post(props.block.action, formValues.value);
    toast.success('提交成功');
    // 提交后刷新同页中的所有表格
    if (props.block.type === 'form') {
      initForm();
    }
    window.dispatchEvent(new CustomEvent('cirno:refresh-tables'));
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    submitting.value = false;
  }
}

async function runAction(button: { action: string; method?: 'POST' | 'GET' }): Promise<void> {
  try {
    if ((button.method ?? 'POST') === 'GET') {
      await api(button.action);
    } else {
      await post(button.action);
    }
    toast.success('已执行');
    window.dispatchEvent(new CustomEvent('cirno:refresh-tables'));
  } catch (err) {
    toast.error((err as Error).message);
  }
}

function refresh(): void {
  if (props.block.type === 'table') void loadTable(props.block.source);
}

onMounted(() => {
  refresh();
  initForm();
  window.addEventListener('cirno:refresh-tables', refresh);
});

watch(
  () => props.block,
  () => {
    refresh();
    initForm();
  },
);
</script>

<template>
  <!-- 表格 -->
  <NCard v-if="block.type === 'table'" size="small" class="block">
    <NDataTable
      :columns="tableColumns"
      :data="tableData"
      :loading="tableLoading"
      :bordered="false"
      size="small"
      :max-height="420"
    />
    <NEmpty v-if="!tableLoading && tableData.length === 0" :description="block.emptyText ?? '暂无数据'" />
  </NCard>

  <!-- 表单 -->
  <NCard v-else-if="block.type === 'form'" size="small" class="block" :title="block.title ?? '表单'">
    <NForm label-placement="top" @submit.prevent="submit">
      <NFormItem v-for="field in block.fields" :key="field.key" :label="field.label">
        <NSwitch
          v-if="field.type === 'switch'"
          :value="Boolean(formValues[field.key])"
          @update:value="(v: boolean) => (formValues[field.key] = v)"
        />
        <NInputNumber
          v-else-if="field.type === 'number'"
          :value="formValues[field.key] as number"
          style="width: 100%"
          @update:value="(v: number | null) => (formValues[field.key] = v ?? 0)"
        />
        <NSelect
          v-else-if="field.type === 'select'"
          :value="formValues[field.key] as string"
          :options="field.options ?? []"
          @update:value="(v: string) => (formValues[field.key] = v)"
        />
        <NInput
          v-else-if="field.type === 'textarea'"
          type="textarea"
          :value="String(formValues[field.key] ?? '')"
          :placeholder="field.placeholder"
          :autosize="{ minRows: 3, maxRows: 8 }"
          @update:value="(v: string) => (formValues[field.key] = v)"
        />
        <NInput
          v-else
          :value="String(formValues[field.key] ?? '')"
          :type="field.type === 'password' ? 'password' : 'text'"
          :placeholder="field.placeholder"
          @update:value="(v: string) => (formValues[field.key] = v)"
        />
      </NFormItem>
    </NForm>
    <template #footer>
      <NButton type="primary" :loading="submitting" @click="submit">
        {{ block.submitText ?? '提交' }}
      </NButton>
    </template>
  </NCard>

  <!-- 指标 -->
  <NCard v-else-if="block.type === 'stats'" size="small" class="block">
    <NSpace>
      <div v-for="(item, i) in block.items" :key="i" class="stat">
        <div class="stat-value">{{ item.value }}</div>
        <div class="stat-label">{{ item.label }}</div>
      </div>
    </NSpace>
  </NCard>

  <!-- 文本 -->
  <NCard v-else-if="block.type === 'text'" size="small" class="block">
    <p class="text">{{ block.content }}</p>
  </NCard>

  <!-- 原始 HTML（逃生口） -->
  <NCard v-else-if="block.type === 'html'" size="small" class="block">
    <div v-html="block.content" />
  </NCard>

  <!-- 按钮组 -->
  <NCard v-else-if="block.type === 'actions'" size="small" class="block">
    <NSpace>
      <NButton
        v-for="(button, i) in block.buttons"
        :key="i"
        :type="button.variant === 'danger' ? 'error' : button.variant === 'primary' ? 'primary' : 'default'"
        @click="runAction(button)"
      >
        {{ button.label }}
      </NButton>
    </NSpace>
  </NCard>

  <NTag v-else type="warning" size="small">未知区块类型</NTag>
</template>

<style scoped>
.block {
  margin-bottom: 14px;
}

.stat {
  padding: 8px 18px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.04);
  min-width: 120px;
}

.stat-value {
  font-size: 22px;
  font-weight: 700;
}

.stat-label {
  font-size: 12px;
  color: #8a8a9c;
  margin-top: 2px;
}

.text {
  margin: 0;
  line-height: 1.7;
  white-space: pre-wrap;
}
</style>

