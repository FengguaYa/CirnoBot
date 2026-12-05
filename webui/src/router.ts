import { createRouter, createWebHistory } from 'vue-router';
import PluginsView from './views/PluginsView.vue';
import LogsView from './views/LogsView.vue';
import SettingsView from './views/SettingsView.vue';
import PluginPageView from './views/PluginPageView.vue';
import ExtensionsView from './views/ExtensionsView.vue';
import AboutView from './views/AboutView.vue';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: '/plugins' },
    { path: '/plugins', name: 'plugins', component: PluginsView },
    { path: '/logs', name: 'logs', component: LogsView },
    { path: '/settings', name: 'settings', component: SettingsView },
    { path: '/extensions', name: 'extensions', component: ExtensionsView },
    { path: '/about', name: 'about', component: AboutView },
    { path: '/p/:plugin/:pageId', name: 'plugin-page', component: PluginPageView, props: true },
    { path: '/ext/:plugin/:id', name: 'extension', component: ExtensionsView, props: true },
  ],
});
