<script setup lang="ts">
import { computed, ref } from 'vue';
import { NAlert, NButton, NCard, NForm, NFormItem, NInput } from 'naive-ui';
import { auth } from '../api';
import { toast } from '../toast';
import { icons } from '../components/icons';

const props = defineProps<{ forced: boolean }>();
const emit = defineEmits<{ changed: []; skip: [] }>();

const oldPassword = ref('');
const newPassword = ref('');
const confirm = ref('');
const loading = ref(false);
const error = ref('');

const rules = computed(() => [
  { label: '8-16 位', ok: newPassword.value.length >= 8 && newPassword.value.length <= 16 },
  { label: '小写字母', ok: /[a-z]/.test(newPassword.value) },
  { label: '大写字母', ok: /[A-Z]/.test(newPassword.value) },
  { label: '数字', ok: /[0-9]/.test(newPassword.value) },
  { label: '特殊符号', ok: /[^A-Za-z0-9]/.test(newPassword.value) },
]);

const strengthOk = computed(() => rules.value.every((r) => r.ok));

async function submit(): Promise<void> {
  error.value = '';
  if (!oldPassword.value) {
    error.value = '请输入当前口令';
    return;
  }
  if (!strengthOk.value) {
    error.value = '新口令不满足强度要求';
    return;
  }
  if (newPassword.value !== confirm.value) {
    error.value = '两次输入的口令不一致';
    return;
  }
  loading.value = true;
  try {
    await auth.changePassword(oldPassword.value, newPassword.value);
    toast.success('口令已更新');
    emit('changed');
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="wrap">
    <NCard class="card" :title="props.forced ? '设置新口令' : '修改口令'" size="large">
      <NAlert v-if="props.forced" type="warning" style="margin-bottom: 18px">
        当前仍是自动生成的默认口令。为了安全，请设置一个只有你知道的新口令。
      </NAlert>

      <NForm label-placement="top">
        <NFormItem label="当前口令" :validation-status="error && !oldPassword ? 'error' : undefined">
          <NInput
            v-model:value="oldPassword"
            type="password"
            show-password-on="click"
            placeholder="启动日志里的口令"
            size="large"
          />
        </NFormItem>
        <NFormItem label="新口令" :validation-status="error && oldPassword ? 'error' : undefined" :feedback="oldPassword ? error : undefined">
          <NInput
            v-model:value="newPassword"
            type="password"
            show-password-on="click"
            placeholder="请输入新口令"
            size="large"
          />
        </NFormItem>
        <NFormItem label="确认新口令">
          <NInput
            v-model:value="confirm"
            type="password"
            show-password-on="click"
            placeholder="再输入一次"
            size="large"
            @keyup.enter="submit"
          />
        </NFormItem>
      </NForm>

      <div class="rules">
        <span v-for="rule in rules" :key="rule.label" class="rule" :class="{ ok: rule.ok }">
          <component :is="rule.ok ? icons.check : icons.alertCircle" />
          {{ rule.label }}
        </span>
      </div>

      <template #footer>
        <div class="footer">
          <NButton v-if="!props.forced" quaternary @click="emit('skip')">稍后再说</NButton>
          <NButton type="primary" :disabled="!strengthOk" :loading="loading" @click="submit">
            保存并进入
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
  width: 460px;
  max-width: 100%;
}

.rules {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  margin: 2px 0 4px;
}

.rule {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--text-dim);
}

.rule.ok {
  color: #34d399;
}

.footer {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
}
</style>
