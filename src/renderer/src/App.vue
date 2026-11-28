<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import Icon, { type IconName } from './components/Icon.vue'
import { useCategoriesStore } from './stores/categories'
import { useBudgetsStore } from './stores/budgets'
import { useFriendsStore } from './stores/friends'
import { useSettingsStore } from './stores/settings'
import { useSyncStore } from './stores/sync'
import ToastHost from './components/ToastHost.vue'
import { fmtDateTime } from './composables/useDates'

const nav: { to: string; label: string; icon: IconName }[] = [
  { to: '/', label: 'Dashboard', icon: 'dashboard' },
  { to: '/transactions', label: 'Transactions', icon: 'list' },
  { to: '/insights', label: 'Insights', icon: 'trend' },
  { to: '/ai', label: 'AI assistant', icon: 'sparkles' },
  { to: '/budgets', label: 'Budgets', icon: 'target' },
  { to: '/categories', label: 'Categories', icon: 'tag' },
  { to: '/rules', label: 'Rules', icon: 'filter' },
  { to: '/settings', label: 'Settings', icon: 'sliders' }
]
/** Nav rows are 36px with a 2px gap; the highlight slides to the open page's row. */
const route = useRoute()
const activeIndex = computed(() => nav.findIndex((n) => (n.to === '/' ? route.path === '/' : route.path.startsWith(n.to))))

/** The scrolling content pane: each page opens at its top, not where the last page was scrolled to. */
const pane = ref<HTMLElement | null>(null)
const resetScroll = (): void => {
  if (pane.value) pane.value.scrollTop = 0
}

const categories = useCategoriesStore()
const budgets = useBudgetsStore()
const settings = useSettingsStore()
const sync = useSyncStore()

onMounted(async () => {
  await Promise.all([categories.load(), budgets.load(), useFriendsStore().load(), settings.load(), sync.loadStatus()])
  if (settings.bool('sync_on_launch') && sync.gmail?.configured) {
    void sync.run({ silent: true })
  }
})
</script>

<template>
  <div class="shell">
    <aside class="sidebar">
      <div class="drag-region" />
      <div class="brand">
        <span class="brand-mark"><Icon name="wallet" :size="17" :stroke="2.1" /></span>
        <span>Expense Tracker<small>Personal finance</small></span>
      </div>
      <nav class="nav">
        <div class="nav-pill" :style="{ transform: `translateY(${Math.max(0, activeIndex) * 38}px)`, opacity: activeIndex < 0 ? 0 : 1 }" />
        <RouterLink v-for="n in nav" :key="n.to" :to="n.to" class="nav-link" :class="{ active: nav[activeIndex] === n }" active-class="" exact-active-class="">
          <span class="nav-icon"><Icon :name="n.icon" :size="17" /></span>
          <span>{{ n.label }}</span>
          <span v-if="n.to === '/budgets' && budgets.overCount" class="badge danger">{{ budgets.overCount }}</span>
        </RouterLink>
      </nav>
      <div class="spacer" />
      <div class="sync-box">
        <button class="primary sync-btn" :disabled="sync.running || !sync.gmail?.configured" @click="sync.run()">
          <Icon name="refresh" :size="15" :class="{ spin: sync.running }" />
          {{ sync.running ? 'Syncing…' : 'Sync now' }}
        </button>
        <div class="small muted sync-status">
          <span class="live-dot" :class="{ on: sync.gmail?.configured, busy: sync.running }" />
          <template v-if="!sync.gmail?.configured"><RouterLink to="/settings">Connect Gmail</RouterLink> to sync</template>
          <template v-else-if="sync.gmail?.lastSyncAt">Last sync {{ fmtDateTime(sync.gmail.lastSyncAt) }}</template>
          <template v-else>Never synced</template>
        </div>
      </div>
    </aside>
    <main ref="pane" class="content">
      <div class="content-drag" />
      <RouterView v-slot="{ Component, route: r }">
        <Transition name="page" mode="out-in" @before-enter="resetScroll">
          <component :is="Component" :key="r.path" class="page" />
        </Transition>
      </RouterView>
    </main>
    <ToastHost />
  </div>
</template>

<style scoped>
.sync-btn { width: 100%; padding: 9px 12px; }
.sync-status { margin-top: 8px; display: flex; align-items: center; justify-content: center; gap: 6px; }
.live-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--fg-faint); flex-shrink: 0; }
.live-dot.on { background: var(--ok); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 20%, transparent); }
.live-dot.busy { background: var(--accent); animation: blink 1s ease-in-out infinite; }
@keyframes blink { 50% { opacity: 0.3; } }
</style>
