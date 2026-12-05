<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  NAlert,
  NButton,
  NCard,
  NDescriptions,
  NDescriptionsItem,
  NDivider,
  NInput,
  NSelect,
  NTag,
} from 'naive-ui';
import { api, auth, updateApi, type ReleaseInfo, type UpdateCheckResult, type UpdateMirror, type UpdateSource } from '../api';
import { toast } from '../toast';

interface AboutInfo {
  name: string;
  version: string;
  node: string;
  platform: string;
  uptime: number;
  plugins: number;
  license: string;
}

const info = ref<AboutInfo | null>(null);
const error = ref('');
const isAdmin = ref(false);

const source = ref<UpdateSource>('auto');
const mirror = ref('');
const mirrors = ref<UpdateMirror[]>([]);
const mirrorsText = ref('');
const checking = ref(false);
const savingMirrors = ref(false);
const applying = ref(false);
const result = ref<UpdateCheckResult | null>(null);

const sourceOptions = [
  { label: '自动切换（依次尝试）', value: 'auto' },
  { label: 'GitHub 直连', value: 'direct' },
  { label: '指定镜像', value: 'mirror' },
];

const mirrorOptions = computed(() =>
  mirrors.value.map((m) => ({ label: m.name, value: m.prefix })),
);

function fmtUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d} 天 ${h} 小时 ${m} 分`;
  if (h > 0) return `${h} 小时 ${m} 分`;
  return `${m} 分`;
}

async function loadUpdateConfig(): Promise<void> {
  try {
    const cfg = await updateApi.config();
    source.value = cfg.source;
    mirror.value = cfg.mirror || cfg.mirrors[1]?.prefix || '';
    mirrors.value = cfg.mirrors;
    // 直连不需要写进列表（始终可用），这里只列真正的镜像前缀
    mirrorsText.value = cfg.mirrors
      .filter((m) => m.prefix !== '')
      .map((m) => m.prefix)
      .join('\n');
  } catch {
    // 非管理员会 403，忽略
  }
}

async function check(): Promise<void> {
  checking.value = true;
  result.value = null;
  try {
    result.value = await updateApi.check(source.value, source.value === 'mirror' ? mirror.value : undefined);
    if (result.value.ok && result.value.hasUpdate) {
      toast.warning(`发现新版本 ${result.value.latest}`);
    } else if (result.value.ok) {
      toast.success('已是最新版本');
    } else {
      toast.error(result.value.error ?? '检查失败');
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    checking.value = false;
  }
}

async function saveMirrors(): Promise<void> {
  savingMirrors.value = true;
  try {
    const list = mirrorsText.value
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    // 第一行留空表示直连；这里统一把「直连」放在最前
    const normalized = ['', ...list.filter((l) => l !== '')];
    await updateApi.saveConfig({ mirrors: normalized });
    toast.success('镜像列表已保存');
    await loadUpdateConfig();
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingMirrors.value = false;
  }
}

/** 下载并安装更新（覆盖程序文件，保留配置/日志/用户插件） */
async function applyUpdate(): Promise<void> {
  if (!result.value?.hasUpdate) return;
  const tag = result.value.latest;
  applying.value = true;
  try {
    const res = await updateApi.apply(tag);
    toast.success(
      `已更新到 ${res.tag}（覆盖 ${res.updated} 个文件，备份在 backup/）。请重启服务生效。`,
      6000,
    );
  } catch (err) {
    toast.error((err as Error).message, 6000);
  } finally {
    applying.value = false;
  }
}

function releaseDate(release: ReleaseInfo): string {
  return release.publishedAt ? release.publishedAt.slice(0, 10) : '';
}

onMounted(async () => {
  try {
    info.value = await api<AboutInfo>('/api/about');
  } catch (err) {
    error.value = (err as Error).message;
  }

  try {
    const me = await auth.me();
    isAdmin.value = me.role === 'admin';
    if (isAdmin.value) await loadUpdateConfig();
  } catch {
    // ignore
  }
});
</script>

<template>
  <div class="page">
    <h2 class="title">关于</h2>

    <NCard size="small" class="card">
      <div class="hero">
        <img class="logo" src="/logo-192.png" alt="CirnoBot" />
        <div>
          <div class="name">CirnoBot</div>
          <div class="desc">可扩展的多平台聊天机器人插件框架</div>
          <NTag v-if="info" size="small" type="info" round style="margin-top: 6px">
            v{{ info.version }}
          </NTag>
        </div>
      </div>
    </NCard>

    <NCard v-if="info" title="运行信息" size="small" class="card">
      <NDescriptions :column="1" label-placement="left" bordered size="small">
        <NDescriptionsItem label="版本">{{ info.version }}</NDescriptionsItem>
        <NDescriptionsItem label="Node.js">{{ info.node }}</NDescriptionsItem>
        <NDescriptionsItem label="平台">{{ info.platform }}</NDescriptionsItem>
        <NDescriptionsItem label="已运行">{{ fmtUptime(info.uptime) }}</NDescriptionsItem>
        <NDescriptionsItem label="插件数">{{ info.plugins }}</NDescriptionsItem>
        <NDescriptionsItem label="许可证">{{ info.license }}</NDescriptionsItem>
      </NDescriptions>
    </NCard>

    <NCard v-if="isAdmin" title="检查更新" size="small" class="card">
      <div class="update-row">
        <NSelect v-model:value="source" :options="sourceOptions" style="width: 210px" />
        <NSelect
          v-if="source === 'mirror'"
          v-model:value="mirror"
          :options="mirrorOptions"
          placeholder="选择镜像"
          style="width: 220px"
        />
        <NButton type="primary" :loading="checking" @click="check">检查更新</NButton>
        <span v-if="info" class="muted">当前 v{{ info.version }}</span>
      </div>

      <div v-if="result" class="result">
        <NAlert
          :type="result.ok ? (result.hasUpdate ? 'warning' : 'success') : 'error'"
          :bordered="false"
        >
          <template v-if="result.ok">
            <template v-if="result.hasUpdate">
              发现新版本 <b>{{ result.latest }}</b>（当前 {{ result.current }}），来源：{{ result.source }}
            </template>
            <template v-else>
              已是最新版本 {{ result.current }}（来源：{{ result.source }}）
            </template>
          </template>
          <template v-else>{{ result.error }}</template>
        </NAlert>

        <div v-if="result.ok && result.hasUpdate" class="update-actions">
          <NButton type="primary" :loading="applying" @click="applyUpdate">
            下载并安装 {{ result.latest }}
          </NButton>
          <span class="hint">
            会下载 Release 里的 CirnoBot.zip 并覆盖程序文件；配置、日志与你自己的插件会保留
          </span>
        </div>

        <div v-if="result.ok && result.releases.length" class="releases">
          <div v-for="release in result.releases.slice(0, 6)" :key="release.tag" class="release">
            <a :href="release.htmlUrl" target="_blank" rel="noopener noreferrer" class="tag mono">
              {{ release.tag }}
            </a>
            <span v-if="release.name && release.name !== release.tag" class="name">{{ release.name }}</span>
            <span class="muted">{{ releaseDate(release) }}</span>
            <NTag v-if="release.prerelease" size="tiny" :bordered="false">预发布</NTag>
          </div>
        </div>
      </div>

      <NDivider style="margin: 16px 0 12px" />

      <div class="mirror-block">
        <div class="mirror-title">
          镜像源列表（每行一个前缀）<span class="hint">· GitHub 直连始终可用，无需填写</span>
        </div>
        <NInput
          v-model:value="mirrorsText"
          type="textarea"
          :autosize="{ minRows: 3, maxRows: 10 }"
          class="mono"
          placeholder="https://gh-proxy.com"
        />
        <div class="mirror-actions">
          <NButton size="small" :loading="savingMirrors" @click="saveMirrors">保存镜像列表</NButton>
        </div>
      </div>
    </NCard>

    <NCard title="说明" size="small" class="card">
      <p class="text">
        CirnoBot 是一个开源的聊天机器人插件框架。它与任何即时通讯平台均无隶属或合作关系，
        请自行确保使用行为符合所在地区法律法规与平台服务条款。
      </p>
      <p class="text">
        插件以完全信任的方式运行，只应安装来源可信的插件。
        账号凭据、配置与日志仅保存在你部署的这台机器上。
      </p>
    </NCard>

    <NCard title="技术栈" size="small" class="card">
      <p class="text">
        后端：Node.js + TypeScript + Fastify + esbuild；前端：Vue 3 + Naive UI + Vite。
        插件加载采用「esbuild 打包 + 内存执行」，卸载即可回收内存。
      </p>
    </NCard>

    <p v-if="error" class="error">{{ error }}</p>
  </div>
</template>

<style scoped>
.page {
  max-width: 900px;
}

.title {
  margin: 0 0 18px;
  font-size: 20px;
}

.card {
  margin-bottom: 16px;
}

.hero {
  display: flex;
  align-items: center;
  gap: 18px;
}

.logo {
  width: 64px;
  height: 64px;
  border-radius: 16px;
  object-fit: cover;
}

.name {
  font-size: 20px;
  font-weight: 700;
}

.desc {
  font-size: 13px;
  color: var(--text-muted);
  margin-top: 4px;
}

.update-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.muted {
  color: var(--text-muted);
  font-size: 12px;
}

.result {
  margin-top: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.releases {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.update-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.release {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12.5px;
  flex-wrap: wrap;
}

.tag {
  color: #4da3ff;
  text-decoration: none;
}

.tag:hover {
  text-decoration: underline;
}

.name {
  font-size: 12.5px;
}

.mirror-title {
  font-size: 12px;
  color: var(--text-muted);
  margin-bottom: 8px;
}

.hint {
  opacity: 0.7;
  margin-left: 4px;
}

.mirror-actions {
  margin-top: 10px;
  display: flex;
  justify-content: flex-end;
}

.text {
  margin: 0 0 10px;
  line-height: 1.8;
  font-size: 13px;
  color: var(--text-body);
}

.text:last-child {
  margin-bottom: 0;
}

.error {
  color: #ff7b7b;
  font-size: 13px;
}
</style>
