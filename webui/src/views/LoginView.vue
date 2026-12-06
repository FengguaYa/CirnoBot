<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { NButton, NCard, NForm, NFormItem, NInput, NSpin, NTooltip } from 'naive-ui';
import {
  auth,
  setToken,
  uiApi,
  type LoginMethodInfo,
  type UiLoginOverride,
  type UiSlot,
} from '../api';
import BlockRenderer from '../components/BlockRenderer.vue';
import TopActions from '../components/TopActions.vue';
import { icons } from '../components/icons';
import { isHidden, loadHidden } from '../ui-visibility';

const props = defineProps<{ version: string }>();
const emit = defineEmits<{ success: [] }>();

const password = ref('');
const loading = ref(false);
const error = ref('');
const slots = ref<UiSlot[]>([]);
const slotsLoading = ref(true);
const override = ref<UiLoginOverride>({});

// 插件注册的自定义登录方式（如「用 QQ 号登录」）
const methods = ref<LoginMethodInfo[]>([]);
const activeMethod = ref<string>('');
const methodInput = ref<Record<string, string>>({});
const methodLoading = ref(false);

const beforeSlots = computed(() => slots.value.filter((s) => s.name === 'login.before'));
const afterSlots = computed(() => slots.value.filter((s) => s.name === 'login.after'));

const title = computed(() => override.value.title ?? 'CirnoBot');
const subtitle = computed(
  () => override.value.subtitle ?? (props.version ? `v${props.version}` : '聊天机器人插件框架'),
);
const logo = computed(() => override.value.logo ?? '/logo-192.png');
const hint = computed(() => override.value.hint ?? '请输入访问口令');
const footer = computed(
  () => override.value.footer ?? `© ${new Date().getFullYear()} CirnoBot. All rights reserved.`,
);

function openMethod(id: string): void {
  if (activeMethod.value === id) {
    activeMethod.value = '';
    return;
  }
  activeMethod.value = id;
  methodInput.value = {};
  error.value = '';
}

async function submitMethod(method: LoginMethodInfo): Promise<void> {
  const missing = method.fields.filter(
    (f) => f.required && !String(methodInput.value[f.key] ?? '').trim(),
  );
  if (missing.length) {
    error.value = `请填写：${missing.map((f) => f.label).join('、')}`;
    return;
  }

  methodLoading.value = true;
  error.value = '';
  try {
    const result = await auth.loginWithMethod(method.id, methodInput.value);
    setToken(result.token);
    emit('success');
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    methodLoading.value = false;
  }
}

async function submit(): Promise<void> {
  if (!password.value.trim()) {
    error.value = '请输入访问口令';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const result = await auth.login(password.value.trim());
    setToken(result.token);
    emit('success');
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

onMounted(async () => {
  void loadHidden();
  try {
    const [slotList, loginOverride, methodList] = await Promise.all([
      uiApi.publicSlots(),
      uiApi.publicLogin(),
      auth.loginMethods().catch(() => [] as LoginMethodInfo[]),
    ]);
    slots.value = slotList;
    override.value = loginOverride ?? {};
    methods.value = methodList ?? [];
  } catch {
    slots.value = [];
  } finally {
    slotsLoading.value = false;
  }
});
</script>

<template>
  <div class="login-page">
    <div class="top-corner">
      <TopActions />
    </div>

    <div class="login-col">
      <!-- 插件注入：登录卡片上方 -->
      <template v-for="(slot, i) in beforeSlots" :key="`b-${i}`">
        <BlockRenderer :block="slot.content" />
      </template>

      <NCard class="login-card" size="large" :bordered="true">
        <div v-if="!isHidden('login.brand')" class="brand">
          <img class="brand-logo" :src="logo" alt="logo" />
          <div>
            <div class="brand-name">{{ title }}</div>
            <div class="brand-ver">{{ subtitle }}</div>
          </div>
        </div>

        <div v-if="!isHidden('login.hint')" class="hint-row">
          <NTooltip placement="top">
            <template #trigger>
              <span class="hint-icon" aria-label="提示">
                <component :is="icons.alertCircle" />
              </span>
            </template>
            如果是初次启动，请翻阅启动日志以获取访问口令
          </NTooltip>
          <span class="hint">{{ hint }}</span>
        </div>

        <NForm @submit.prevent="submit">
          <NFormItem
            :show-label="false"
            :validation-status="error ? 'error' : undefined"
            :feedback="error"
          >
            <NInput
              v-model:value="password"
              type="password"
              show-password-on="click"
              placeholder="访问口令"
              size="large"
              @keyup.enter="submit"
            />
          </NFormItem>
          <NButton type="primary" block size="large" :loading="loading" @click="submit">
            进入
          </NButton>
        </NForm>
      </NCard>

      <!-- 插件注册的其他登录方式 -->
      <div v-if="methods.length" class="alt-login">
        <div class="alt-title">其他登录方式</div>
        <div v-for="m in methods" :key="m.id" class="alt-item">
          <NButton block quaternary @click="openMethod(m.id)">
            <span v-if="m.icon" class="alt-icon">{{ m.icon }}</span>{{ m.label }}
          </NButton>
          <div v-if="activeMethod === m.id" class="alt-form">
            <p v-if="m.description" class="alt-desc">{{ m.description }}</p>
            <NForm label-placement="top">
              <NFormItem v-for="f in m.fields" :key="f.key" :label="f.label">
                <NInput
                  v-model:value="methodInput[f.key]"
                  :type="f.type === 'password' ? 'password' : 'text'"
                  :placeholder="f.placeholder ?? f.label"
                  :show-password-on="f.type === 'password' ? 'click' : undefined"
                />
              </NFormItem>
              <NButton type="primary" block :loading="methodLoading" @click="submitMethod(m)">
                登录
              </NButton>
            </NForm>
          </div>
        </div>
      </div>

      <!-- 插件注入：登录卡片下方 -->
      <NSpin v-if="slotsLoading" size="small" style="margin-top: 8px" />
      <template v-for="(slot, i) in afterSlots" :key="`a-${i}`">
        <BlockRenderer :block="slot.content" />
      </template>

      <div v-if="!isHidden('login.footer')" class="footer">{{ footer }}</div>
    </div>
  </div>
</template>

<style scoped>
.login-page {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 32px 16px;
  box-sizing: border-box;
  position: relative;
}

.top-corner {
  position: absolute;
  top: 14px;
  right: 18px;
}

.login-col {
  width: 420px;
  max-width: 100%;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.login-card {
  width: 100%;
}

.brand {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 18px;
}

.brand-logo {
  width: 52px;
  height: 52px;
  border-radius: 14px;
  object-fit: cover;
  box-shadow: 0 4px 18px rgba(77, 163, 255, 0.25);
}

.brand-name {
  font-size: 20px;
  font-weight: 700;
  letter-spacing: 0.4px;
}

.brand-ver {
  font-size: 12px;
  color: var(--text-muted);
  margin-top: 2px;
}

.hint-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 16px;
}

.hint-icon {
  display: inline-flex;
  align-items: center;
  color: var(--text-muted);
  cursor: help;
}

.hint-icon:hover {
  color: #4da3ff;
}

.hint {
  color: var(--text-muted);
  font-size: 13px;
}

.footer {
  text-align: center;
  font-size: 11.5px;
  color: var(--text-dim);
  margin-top: 6px;
}

.alt-login {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.alt-title {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: var(--text-muted);
  margin: 2px 0 2px;
}

.alt-title::before,
.alt-title::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--border-color);
}

.alt-item {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.alt-icon {
  margin-right: 6px;
}

.alt-form {
  padding: 4px 2px 2px;
}

.alt-desc {
  margin: 0 0 10px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-muted);
}
</style>
