<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import {
  NAlert,
  NButton,
  NCard,
  NForm,
  NFormItem,
  NInput,
  NInputNumber,
  NPopconfirm,
  NSelect,
  NSwitch,
  NTooltip,
} from 'naive-ui';
import { api, auth, post } from '../api';
import { toast } from '../toast';
import { icons } from '../components/icons';

interface Settings {
  server: { host: string; port: number; passwordIsDefault: boolean };
  auth: { sessionHours: number; userLogin: boolean };
  logs: { enabled: boolean; maxFileMB: number; maxTotalMB: number; retainDays: number };
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  eulaAccepted: boolean;
}

const settings = ref<Settings | null>(null);
const saving = ref(false);

const form = reactive({
  logsEnabled: true,
  maxFileMB: 50,
  maxTotalMB: 1024,
  retainDays: 7,
  logLevel: 'info' as 'debug' | 'info' | 'warn' | 'error',
});

const host = ref('127.0.0.1');
const port = ref(3081);

const oldPassword = ref('');
const newPassword = ref('');
const confirmPassword = ref('');
const changing = ref(false);

const showTags = ref(localStorage.getItem('cirno_show_tags') !== 'false');
watch(showTags, (v) => localStorage.setItem('cirno_show_tags', String(v)));

const showRealName = ref(localStorage.getItem('cirno_show_realname') !== 'false');
watch(showRealName, (v) => localStorage.setItem('cirno_show_realname', String(v)));

const levelOptions = [
  { label: 'DEBUG', value: 'debug' },
  { label: 'INFO', value: 'info' },
  { label: 'WARN', value: 'warn' },
  { label: 'ERROR', value: 'error' },
];

const rules = computed(() => [
  { label: '8-16 位', ok: newPassword.value.length >= 8 && newPassword.value.length <= 16 },
  { label: '小写字母', ok: /[a-z]/.test(newPassword.value) },
  { label: '大写字母', ok: /[A-Z]/.test(newPassword.value) },
  { label: '数字', ok: /[0-9]/.test(newPassword.value) },
  { label: '特殊符号', ok: /[^A-Za-z0-9]/.test(newPassword.value) },
]);

const strengthOk = computed(() => rules.value.every((r) => r.ok));

function applySettings(s: Settings): void {
  host.value = s.server.host;
  port.value = s.server.port;
  form.logsEnabled = s.logs.enabled;
  form.maxFileMB = s.logs.maxFileMB;
  form.maxTotalMB = s.logs.maxTotalMB;
  form.retainDays = s.logs.retainDays;
  form.logLevel = s.logLevel;
}

async function load(): Promise<void> {
  try {
    const data = await api<Settings>('/api/settings');
    settings.value = data;
    applySettings(data);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function save(): Promise<void> {
  saving.value = true;
  try {
    const res = await post<{ ok: boolean; needRestart: boolean }>('/api/settings', {
      server: { host: host.value.trim(), port: port.value },
      logs: {
        enabled: form.logsEnabled,
        maxFileMB: form.maxFileMB,
        maxTotalMB: form.maxTotalMB,
        retainDays: form.retainDays,
      },
      logLevel: form.logLevel,
    });
    toast.success(
      res.needRestart ? '设置已保存；监听地址/端口变更需重启服务后生效' : '设置已保存',
    );
    await load();
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}

/** 撤销未保存的更改：回到上次从服务器加载的值 */
function revert(): void {
  if (!settings.value) return;
  applySettings(settings.value);
  toast.info('已撤销未保存的更改');
}

/** 丢弃更改：重置为默认值（尚未保存） */
function resetDefaults(): void {
  form.logsEnabled = true;
  form.maxFileMB = 50;
  form.maxTotalMB = 1024;
  form.retainDays = 7;
  form.logLevel = 'info';
  toast.info('已重置为默认值（尚未保存）');
}

/** 清理日志：内存缓冲 + 磁盘文件 */
async function clearLogs(): Promise<void> {
  try {
    const res = await post<{ ok: boolean; removedFiles: number }>('/api/logs/clear');
    toast.success(`已清理日志，删除 ${res.removedFiles} 个文件`);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function changePassword(): Promise<void> {
  if (!oldPassword.value) {
    toast.error('请输入当前口令');
    return;
  }
  if (!strengthOk.value) {
    toast.error('新口令不满足强度要求');
    return;
  }
  if (newPassword.value !== confirmPassword.value) {
    toast.error('两次输入的新口令不一致');
    return;
  }
  changing.value = true;
  try {
    await auth.changePassword(oldPassword.value, newPassword.value);
    toast.success('口令已更新');
    oldPassword.value = '';
    newPassword.value = '';
    confirmPassword.value = '';
    await load();
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    changing.value = false;
  }
}

onMounted(() => void load());
</script>

<template>
  <div class="page">
    <div class="page-head">
      <h2 class="title">设置</h2>

      <div class="head-actions">
        <NTooltip>
          <template #trigger>
            <NButton circle size="small" quaternary aria-label="撤销更改" @click="revert">
              <template #icon><component :is="icons.undo" /></template>
            </NButton>
          </template>
          撤销更改（回到上次保存的状态）
        </NTooltip>

        <NTooltip>
          <template #trigger>
            <NButton circle size="small" quaternary aria-label="丢弃更改" @click="resetDefaults">
              <template #icon><component :is="icons.trash" /></template>
            </NButton>
          </template>
          丢弃更改（恢复默认值）
        </NTooltip>

        <NTooltip>
          <template #trigger>
            <NButton circle size="small" type="primary" :loading="saving" aria-label="保存设置" @click="save">
              <template #icon><component :is="icons.check" /></template>
            </NButton>
          </template>
          保存设置
        </NTooltip>
      </div>
    </div>

    <NAlert v-if="settings?.server.passwordIsDefault" type="warning" style="margin-bottom: 16px">
      当前仍是自动生成的默认口令，建议尽快修改为自定义口令。
    </NAlert>

    <NCard title="服务" size="small" class="card">
      <NForm label-placement="left" label-width="150">
        <NFormItem label="监听地址">
          <NInput v-model:value="host" placeholder="127.0.0.1 或 0.0.0.0" class="mono" style="width: 260px" />
        </NFormItem>
        <NFormItem label="监听端口">
          <NInputNumber v-model:value="port" :min="1" :max="65535" style="width: 180px" />
        </NFormItem>
      </NForm>
      <p class="tip">
        修改后需重启服务生效。`127.0.0.1` 仅本机可访问；`0.0.0.0` 监听所有网卡（公网访问请务必设置强口令）。
      </p>
    </NCard>

    <NCard title="日志文件" size="small" class="card">
      <NForm label-placement="left" label-width="150">
        <NFormItem label="写入日志文件">
          <NSwitch v-model:value="form.logsEnabled" />
        </NFormItem>
        <NFormItem label="单文件上限 (MB)">
          <NInputNumber v-model:value="form.maxFileMB" :min="1" :max="1024" style="width: 180px" />
        </NFormItem>
        <NFormItem label="总量上限 (MB)">
          <NInputNumber v-model:value="form.maxTotalMB" :min="1" :max="102400" style="width: 180px" />
        </NFormItem>
        <NFormItem label="保留天数">
          <NInputNumber v-model:value="form.retainDays" :min="0" :max="3650" style="width: 180px" />
        </NFormItem>
        <NFormItem label="控制台日志级别">
          <NSelect v-model:value="form.logLevel" :options="levelOptions" style="width: 200px" />
        </NFormItem>
      </NForm>
      <p class="tip">日志按天分文件保存在项目根目录的 logs/ 下，超出配额时自动删除最旧的已关闭文件。</p>
      <div class="log-actions">
        <NPopconfirm @positive-click="clearLogs">
          <template #trigger>
            <NButton size="small" type="error" quaternary>清理日志</NButton>
          </template>
          将清空内存中的日志与 logs/ 目录下的全部日志文件，不可恢复。
        </NPopconfirm>
      </div>
    </NCard>

    <NCard title="界面" size="small" class="card">
      <NForm label-placement="left" label-width="150">
        <NFormItem label="显示插件标签">
          <NSwitch v-model:value="showTags" />
        </NFormItem>
        <NFormItem label="显示插件实际名">
          <NSwitch v-model:value="showRealName" />
        </NFormItem>
      </NForm>
      <p class="tip">实际名是插件目录名；关闭后插件卡片只显示显示名。搜索仍会匹配标签与实际名。</p>
    </NCard>

    <NCard title="修改访问口令" size="small" class="card">
      <NForm label-placement="top">
        <NFormItem label="当前口令">
          <NInput
            v-model:value="oldPassword"
            type="password"
            show-password-on="click"
            placeholder="请输入当前口令"
          />
        </NFormItem>
        <NFormItem label="新口令">
          <NInput
            v-model:value="newPassword"
            type="password"
            show-password-on="click"
            placeholder="请输入新口令"
          />
        </NFormItem>
        <NFormItem label="确认新口令">
          <NInput
            v-model:value="confirmPassword"
            type="password"
            show-password-on="click"
            placeholder="再输入一次新口令"
          />
        </NFormItem>
      </NForm>

      <div class="rules">
        <span v-for="rule in rules" :key="rule.label" class="rule" :class="{ ok: rule.ok }">
          <component :is="rule.ok ? icons.check : icons.alertCircle" />
          {{ rule.label }}
        </span>
      </div>

      <div class="pwd-footer">
        <NButton type="primary" :disabled="!strengthOk" :loading="changing" @click="changePassword">
          更新口令
        </NButton>
      </div>
    </NCard>
  </div>
</template>

<style scoped>
.page {
  max-width: 900px;
}

.page-head {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin: 0 0 18px;
  padding: 8px 0 12px;
  background: var(--app-bg, transparent);
}

.title {
  margin: 0;
  font-size: 20px;
}

.head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.card {
  margin-bottom: 16px;
}

.tip {
  margin: 8px 0 0;
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.7;
}

.log-actions {
  margin-top: 12px;
  display: flex;
  justify-content: flex-end;
}

.rules {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  margin: 2px 0 16px;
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

.pwd-footer {
  display: flex;
  justify-content: flex-end;
}
</style>
