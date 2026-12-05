<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { NButton, NCard, NForm, NFormItem, NInput, NSpin, NTooltip } from 'naive-ui';
import { auth, setToken, uiApi, type UiLoginOverride, type UiSlot } from '../api';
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
    const [slotList, loginOverride] = await Promise.all([uiApi.publicSlots(), uiApi.publicLogin()]);
    slots.value = slotList;
    override.value = loginOverride ?? {};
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
</style>
