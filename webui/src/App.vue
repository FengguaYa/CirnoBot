<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import {
  darkTheme,
  dateZhCN,
  lightTheme,
  NConfigProvider,
  NDialogProvider,
  NMessageProvider,
  NSpin,
  zhCN,
  type GlobalThemeOverrides,
} from 'naive-ui';
import LoginView from './views/LoginView.vue';
import EulaView from './views/EulaView.vue';
import ChangePasswordView from './views/ChangePasswordView.vue';
import MainLayout from './components/MainLayout.vue';
import ToastHost from './components/ToastHost.vue';
import { auth, clearToken, getToken } from './api';
import { isDark } from './theme';
import { loadHidden } from './ui-visibility';

type Stage = 'loading' | 'login' | 'eula' | 'password' | 'main';

const stage = ref<Stage>('loading');
const passwordIsDefault = ref(false);
const version = ref('');

const darkOverrides: GlobalThemeOverrides = {
  common: {
    primaryColor: '#4da3ff',
    primaryColorHover: '#6fbcff',
    primaryColorPressed: '#2f8be0',
    primaryColorSuppl: '#4da3ff',
    bodyColor: '#0e0e13',
    cardColor: '#16161f',
    modalColor: '#16161f',
    popoverColor: '#1c1c26',
    tableColor: '#16161f',
    tableHeaderColor: '#1e1e29',
  },
};

const lightOverrides: GlobalThemeOverrides = {
  common: {
    primaryColor: '#1f7ae0',
    primaryColorHover: '#3d92f0',
    primaryColorPressed: '#1663bd',
    primaryColorSuppl: '#1f7ae0',
    bodyColor: '#f4f5f9',
  },
};

const overrides = computed(() => (isDark.value ? darkOverrides : lightOverrides));
const currentTheme = computed(() => (isDark.value ? darkTheme : lightTheme));

watch(
  isDark,
  (dark) => {
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.body.style.background = dark ? '#0e0e13' : '#f4f5f9';
    document.documentElement.style.setProperty('--app-bg', dark ? '#0e0e13' : '#f4f5f9');
  },
  { immediate: true },
);

async function resolveStage(): Promise<void> {
  if (!getToken()) {
    stage.value = 'login';
    return;
  }
  try {
    const me = await auth.me();
    version.value = me.version;
    passwordIsDefault.value = me.passwordIsDefault;
    if (!me.eulaAccepted) stage.value = 'eula';
    else if (me.passwordIsDefault) stage.value = 'password';
    else stage.value = 'main';
  } catch {
    clearToken();
    stage.value = 'login';
  }
}

function onLogout(): void {
  clearToken();
  stage.value = 'login';
}

onMounted(() => {
  void loadHidden();
  void resolveStage();
});
</script>

<template>
  <NConfigProvider
    :theme="currentTheme"
    :theme-overrides="overrides"
    :locale="zhCN"
    :date-locale="dateZhCN"
  >
    <NMessageProvider>
      <NDialogProvider>
        <div v-if="stage === 'loading'" class="loading">
          <NSpin size="large" />
        </div>

        <LoginView v-else-if="stage === 'login'" :version="version" @success="resolveStage" />

        <EulaView v-else-if="stage === 'eula'" @accepted="resolveStage" @rejected="onLogout" />

        <ChangePasswordView
          v-else-if="stage === 'password'"
          :forced="passwordIsDefault"
          @changed="resolveStage"
          @skip="stage = 'main'"
        />

        <MainLayout v-else @logout="onLogout" />

        <ToastHost />
      </NDialogProvider>
    </NMessageProvider>
  </NConfigProvider>
</template>

<style scoped>
.loading {
  height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
}
</style>
