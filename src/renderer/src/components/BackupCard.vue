<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import dayjs from 'dayjs'
import type { BackupFile, BackupStatus } from '@shared/types'
import { guard, useToast } from '../composables/useToast'
import Icon from './Icon.vue'

/** Automatic backups: where they go, how fresh the last one is, and every copy kept, each one click from restoring. */
const toast = useToast()
const status = ref<BackupStatus | null>(null)
const working = ref(false)
const showAll = ref(false)
// Re-rendered each minute so "5 min ago" stays true, and an hourly copy shows up on its own.
const now = ref(dayjs())

async function load(): Promise<void> {
  status.value = (await guard(() => window.api.data.backupStatus())) ?? status.value
  now.value = dayjs()
}
let timer: number | undefined
onMounted(() => {
  void load()
  timer = window.setInterval(() => void load(), 60_000)
  // The first copy after launch is taken ~15 s in: catch it rather than saying "No backups yet" for a minute.
  window.setTimeout(() => void load(), 17_000)
})
onBeforeUnmount(() => window.clearInterval(timer))

function ago(iso: string): string {
  const mins = now.value.diff(dayjs(iso), 'minute')
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hours = now.value.diff(dayjs(iso), 'hour')
  if (hours < 24) return `${hours} h ago`
  return dayjs(iso).format('D MMM, h:mm a')
}
function when(f: BackupFile): { day: string; time: string } {
  const d = dayjs(f.at)
  const day = d.isSame(now.value, 'day') ? 'Today' : d.isSame(now.value.subtract(1, 'day'), 'day') ? 'Yesterday' : d.format('ddd, D MMM YYYY')
  return { day, time: d.format('h:mm a') }
}
function size(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** ok: a copy in the last 8 days; stale: older (the weekly one is overdue); bad: none, or the folder can't be reached. */
const health = computed<'ok' | 'stale' | 'bad'>(() => {
  const s = status.value
  if (!s || !s.files.length || !s.available) return 'bad'
  return now.value.diff(dayjs(s.lastAt ?? s.files[0]!.at), 'day') < 8 ? 'ok' : 'stale'
})
const headline = computed(() => {
  const s = status.value
  if (!s) return 'Checking…'
  if (!s.files.length) return 'No backups yet'
  return `Backed up ${ago(s.lastAt ?? s.files[0]!.at)}`
})
/** "on Fri, 5 Dec", or "when the app next opens" once it's overdue. */
const nextLabel = computed(() => {
  const next = status.value?.nextAt ? dayjs(status.value.nextAt) : null
  if (!next) return ''
  return next.isAfter(now.value) ? `on ${next.format('ddd, D MMM')}` : 'within a few hours'
})
const visible = computed(() => (showAll.value ? status.value?.files : status.value?.files.slice(0, 5)) ?? [])

async function backupNow(): Promise<void> {
  working.value = true
  const s = await guard(() => window.api.data.backupNow(), 'Backup failed')
  working.value = false
  if (s) {
    status.value = s
    now.value = dayjs()
    toast.info(s.lastError ? s.lastError : 'Backed up')
  }
}
async function choose(): Promise<void> {
  const s = await guard(() => window.api.data.chooseBackupDir())
  if (s) status.value = s
}
async function reveal(): Promise<void> {
  await guard(() => window.api.data.showBackups(), "Couldn't open the folder")
}
async function restore(f: BackupFile): Promise<void> {
  working.value = true
  const ok = await guard(() => window.api.data.restoreBackup(f.path), 'Restore failed')
  working.value = false
  if (ok) {
    toast.info('Restored. Your data from just before is in the list too.')
    window.setTimeout(() => window.location.reload(), 700)
  }
}
</script>

<template>
  <div class="card backup" :class="health">
    <div class="glow" aria-hidden="true" />
    <div class="top">
      <span class="badge-icon"><Icon :name="health === 'bad' ? 'alert' : 'shield'" :size="20" /></span>
      <div class="title">
        <h2 style="margin: 0">Backups</h2>
        <div class="headline">
          <span class="dot" />
          <strong>{{ headline }}</strong>
          <span v-if="status?.nextAt" class="muted">· next one {{ nextLabel }}</span>
        </div>
      </div>
      <button class="primary" :disabled="working" @click="backupNow">
        <Icon name="refresh" :size="15" :class="{ spin: working }" /> Back up now
      </button>
    </div>

    <div class="folder">
      <span class="folder-icon"><Icon name="folder" :size="16" /></span>
      <!-- Right-to-left so a long path is cut at its start; <bdi> keeps the path itself reading left to right. -->
      <span class="path mono" :title="status?.dir"><bdi>{{ status?.dir ?? '…' }}</bdi></span>
      <button class="sm" @click="choose">Change…</button>
      <button class="sm" @click="reveal">Show in Finder</button>
    </div>
    <div v-if="status && (!status.available || status.lastError)" class="callout warn small">
      <Icon name="alert" :size="15" />
      <span v-if="!status.available">That folder can't be reached. Is its drive connected? Until it's back, copies go to the app's own folder, listed below.</span>
      <span v-else>{{ status.lastError }}</span>
    </div>

    <div class="chips">
      <span class="chip-i"><Icon name="calendar" :size="13" /> Once a week</span>
      <span class="chip-i"><Icon name="layers" :size="13" /> Only when something changed</span>
      <span v-if="status?.files.length" class="chip-i"><Icon name="inbox" :size="13" /> {{ status.files.length }} {{ status.files.length === 1 ? 'copy' : 'copies' }} · {{ size(status.totalBytes) }}</span>
    </div>

    <div v-if="status?.files.length" class="list">
      <div v-for="(f, i) in visible" :key="f.path" class="item" :style="{ animationDelay: `${i * 40}ms` }">
        <span class="tick" :class="{ latest: i === 0 }" />
        <div class="item-text">
          <strong>{{ when(f).day }}</strong>
          <span class="muted">{{ when(f).time }}</span>
          <span v-if="f.note" class="note">{{ f.note.replace(/-/g, ' ') }}</span>
          <span v-if="i === 0" class="note latest-note">latest</span>
        </div>
        <span class="small faint">{{ size(f.sizeBytes) }}</span>
        <button class="ghost sm restore" :disabled="working" title="Replace your data with this copy" @click="restore(f)">
          <Icon name="history" :size="14" /> Restore
        </button>
      </div>
      <button v-if="status.files.length > 5" class="ghost sm more" @click="showAll = !showAll">
        {{ showAll ? 'Show fewer' : `Show all ${status.files.length}` }}
      </button>
    </div>
    <p class="small faint" style="margin: 12px 0 0">
      Each copy is the whole database as a plain SQLite file, minus the Gmail and AI keys, which stay in this Mac's Keychain.
      Every copy from the last 2 months is kept, then one a month. Use Back up now before a big clean-up.
    </p>
  </div>
</template>

<style scoped>
.backup { --state: var(--ok, #3ccf7e); position: relative; overflow: hidden; }
.backup.stale { --state: var(--warn); }
.backup.bad { --state: var(--danger); }
.glow {
  position: absolute; inset: 0; pointer-events: none;
  background: radial-gradient(420px 160px at 0% 0%, color-mix(in srgb, var(--state) 12%, transparent), transparent 70%);
}
.top { position: relative; display: flex; align-items: center; gap: 14px; margin-bottom: 16px; }
.badge-icon {
  width: 44px; height: 44px; border-radius: 13px; display: grid; place-items: center; flex-shrink: 0; color: var(--state);
  background: color-mix(in srgb, var(--state) 14%, var(--bg-elev));
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--state) 30%, transparent), 0 10px 24px -14px var(--state);
}
.title { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.headline { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; font-size: 13px; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--state); box-shadow: 0 0 0 0 var(--state); animation: beat 2.4s ease-out infinite; }
@keyframes beat { 0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--state) 60%, transparent); } 70%, 100% { box-shadow: 0 0 0 7px transparent; } }

.folder {
  position: relative; display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 12px;
  background: color-mix(in srgb, var(--fg) 4%, transparent); border: 1px solid var(--border);
}
.folder-icon { color: var(--accent); display: grid; }
.path { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; direction: rtl; text-align: left; }
.callout { margin: 10px 0 0; display: flex; align-items: center; gap: 8px; }

.chips { position: relative; display: flex; flex-wrap: wrap; gap: 8px; margin: 14px 0; }
.chip-i {
  display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; font-size: 12px;
  color: var(--fg-muted); background: color-mix(in srgb, var(--fg) 5%, transparent); border: 1px solid var(--border);
}

.list { position: relative; display: flex; flex-direction: column; }
.item {
  position: relative; display: flex; align-items: center; gap: 12px; padding: 9px 8px 9px 24px; margin: 0 -8px; border-radius: 10px;
  animation: rise 0.4s var(--ease) backwards; transition: background 0.15s;
}
.item:hover { background: color-mix(in srgb, var(--fg) 4%, transparent); }
/* A timeline down the left edge. */
.item::before { content: ''; position: absolute; left: 12px; top: 0; bottom: 0; width: 1.5px; background: var(--border-strong); }
.item:first-child::before { top: 50%; }
.item:last-of-type::before { bottom: 50%; }
.tick {
  position: absolute; left: 8px; width: 10px; height: 10px; border-radius: 50%;
  background: var(--bg-elev); border: 2px solid var(--border-strong);
}
.tick.latest { border-color: var(--state); background: var(--state); box-shadow: 0 0 10px color-mix(in srgb, var(--state) 70%, transparent); }
.item-text { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; font-size: 13px; }
.note {
  padding: 1px 7px; border-radius: 6px; font-size: 10.5px; font-weight: 650; text-transform: uppercase; letter-spacing: 0.05em;
  color: var(--warn); background: color-mix(in srgb, var(--warn) 14%, transparent);
}
.note.latest-note { color: var(--state); background: color-mix(in srgb, var(--state) 14%, transparent); }
.restore { opacity: 0; transform: translateX(4px); transition: opacity 0.2s, transform 0.25s var(--ease); }
.item:hover .restore, .restore:focus-visible { opacity: 1; transform: none; }
.more { align-self: flex-start; margin-top: 6px; }
</style>
