<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import dayjs from 'dayjs'
import type { Category, CategoryTrend, CategoryTrends } from '@shared/types'
import { formatINR } from '@shared/money'
import { useCategoriesStore } from '../stores/categories'
import { useSyncStore } from '../stores/sync'
import { guard } from '../composables/useToast'
import { rupees } from '../composables/useAvatar'
import { useTracking } from '../composables/useTracking'
import StickyHeader from '../components/StickyHeader.vue'
import AnimatedNumber from '../components/AnimatedNumber.vue'
import Icon from '../components/Icon.vue'
import CategoryEditor from '../components/CategoryEditor.vue'

const categories = useCategoriesStore()
const router = useRouter()
const { startLabel } = useTracking()
// Opened from the Transactions page's category manager: offer a way straight back.
const cameFromTransactions = useRoute().query['from'] === 'transactions'

const trends = ref<CategoryTrends | null>(null)
async function load(): Promise<void> {
  trends.value = await window.api.stats.categoryTrends()
}
onMounted(load)
watch(() => useSyncStore().last, load)
// Renames, colours and deletes show up in the figures straight away.
watch(() => categories.items, load)

/** "Most spent" puts the biggest first; "My order" is the order used in every category list, and can be changed. */
type Order = 'spent' | 'mine'
const order = ref<Order>(readOrder())
function readOrder(): Order {
  try {
    return localStorage.getItem('categories.order') === 'mine' ? 'mine' : 'spent'
  } catch {
    return 'spent'
  }
}
watch(order, (o) => {
  try {
    localStorage.setItem('categories.order', o)
  } catch {
    // Only a convenience.
  }
})

interface Card {
  c: Category
  t: CategoryTrend | null
  share: number
  /** Tracked months, then empty slots up to six, for the little chart. */
  bars: { month: string; pct: number; now: boolean; future: boolean; label: string }[]
  avgPct: number | null
  vs: number | null
}
const all = computed(() => trends.value?.allPaise ?? 0)
const cards = computed<Card[]>(() => {
  const tr = trends.value
  const byId = new Map((tr?.categories ?? []).map((t) => [t.categoryId, t]))
  const list = categories.items.map((c): Card => {
    const t = byId.get(c.id) ?? null
    const months = t?.months ?? []
    const max = Math.max(1, ...months.map((m) => m.totalPaise))
    const bars = months.map((m) => ({
      month: m.month,
      pct: (m.totalPaise / max) * 100,
      now: m.month === tr?.currentMonth,
      future: false,
      label: `${dayjs(`${m.month}-01`).format('MMM YYYY')}: ${formatINR(m.totalPaise)}`
    }))
    let last = tr?.currentMonth ?? dayjs().format('YYYY-MM')
    while (bars.length < 6) {
      last = dayjs(`${last}-01`).add(1, 'month').format('YYYY-MM')
      bars.push({ month: last, pct: 0, now: false, future: true, label: `${dayjs(`${last}-01`).format('MMM YYYY')}: still to come` })
    }
    return {
      c,
      t,
      share: t && all.value ? Math.round((t.totalPaise / all.value) * 100) : 0,
      bars,
      // A line at the only bar's own height says nothing: draw it once a finished month sets it.
      avgPct: t?.averagePaise && !t.averageIsPartial ? (t.averagePaise / max) * 100 : null,
      vs: t && !t.averageIsPartial && t.averagePaise ? Math.round(((t.currentPaise - t.averagePaise) / t.averagePaise) * 100) : null
    }
  })
  return order.value === 'mine' ? list : [...list].sort((a, b) => (b.t?.totalPaise ?? 0) - (a.t?.totalPaise ?? 0))
})

/** The share bar across the top: every category with spending, then the uncategorized part. */
const segments = computed(() => {
  const tr = trends.value
  if (!tr || !tr.allPaise) return []
  const segs = tr.categories.map((t) => ({ key: String(t.categoryId), id: t.categoryId as number | null, name: t.name, icon: t.icon, color: t.color, paise: t.totalPaise }))
  if (tr.uncategorizedPaise) segs.push({ key: 'none', id: null, name: 'Uncategorized', icon: '·', color: '#8b8b8b', paise: tr.uncategorizedPaise })
  return segs.map((s) => ({ ...s, pct: (s.paise / tr.allPaise) * 100 }))
})
const legend = computed(() => segments.value.slice(0, 6))
const payments = computed(() => trends.value?.categories.reduce((n, t) => n + t.count, 0) ?? 0)
const hovered = ref<string | null>(null)

function open(id: number | null): void {
  void router.push(id === null ? { path: '/transactions', query: { category: 'null', all: '1' } } : `/categories/${id}`)
}
function openCard(e: MouseEvent, id: number): void {
  if ((e.target as HTMLElement).closest('button')) return
  open(id)
}

const editing = ref<Category | null>(null)
const creating = ref(false)

async function move(c: Category, delta: number): Promise<void> {
  const list = [...categories.items]
  const i = list.findIndex((x) => x.id === c.id)
  const j = i + delta
  if (j < 0 || j >= list.length) return
  ;[list[i], list[j]] = [list[j]!, list[i]!]
  // Renumber everything: after deletes/creates the stored orders have gaps and ties, so swapping
  // two indices alone may not change the visible order.
  await guard(async () => {
    for (const [k, x] of list.entries()) if (x.sortOrder !== k) await window.api.categories.update(x.id, { sortOrder: k })
    await categories.load()
  })
}
const position = (c: Category): number => categories.items.findIndex((x) => x.id === c.id)
</script>

<template>
  <div>
    <RouterLink v-if="cameFromTransactions" to="/transactions" class="small" style="display: inline-block; margin-bottom: 8px">← Back to Transactions</RouterLink>
    <StickyHeader>
      <div class="row between">
        <h1 style="margin: 0">Categories</h1>
        <div class="row" style="gap: 10px">
          <div class="seg" role="group" aria-label="Order">
            <button class="sm" :class="{ on: order === 'spent' }" @click="order = 'spent'">Most spent</button>
            <button class="sm" :class="{ on: order === 'mine' }" title="The order used in every category list. Rearrange it here." @click="order = 'mine'">My order</button>
          </div>
          <button class="primary" @click="creating = true"><Icon name="plus" :size="15" :stroke="2.4" /> New category</button>
        </div>
      </div>
    </StickyHeader>

    <section v-if="segments.length" class="card mix">
      <div class="mix-top">
        <div>
          <div class="eyebrow">Spent since {{ startLabel || 'tracking began' }}</div>
          <div class="mix-total money"><AnimatedNumber :value="all" :duration="1100" /></div>
        </div>
        <div class="mix-meta small muted">
          <span><strong>{{ trends!.categories.length }}</strong> {{ trends!.categories.length === 1 ? 'category' : 'categories' }} in use</span>
          <span class="sep">·</span>
          <span><strong>{{ payments }}</strong> payments</span>
        </div>
      </div>
      <div class="mix-bar" @mouseleave="hovered = null">
        <button
          v-for="(s, i) in segments"
          :key="s.key"
          class="seg-part"
          :class="{ dim: hovered && hovered !== s.key }"
          :style="{ flexGrow: s.pct, '--sc': s.color, animationDelay: `${i * 60}ms` }"
          :title="`${s.name} · ${formatINR(s.paise)} · ${Math.round(s.pct)}%`"
          @mouseenter="hovered = s.key"
          @click="open(s.id)"
        />
      </div>
      <div class="mix-legend">
        <button
          v-for="s in legend"
          :key="s.key"
          class="legend-item"
          :class="{ dim: hovered && hovered !== s.key }"
          :style="{ '--sc': s.color }"
          @mouseenter="hovered = s.key"
          @mouseleave="hovered = null"
          @click="open(s.id)"
        >
          <span class="legend-dot" />{{ s.name }} <strong>{{ Math.round(s.pct) }}%</strong>
        </button>
        <span v-if="segments.length > legend.length" class="small faint">+{{ segments.length - legend.length }} more below</span>
      </div>
    </section>

    <TransitionGroup tag="div" name="cat" class="cat-grid">
      <div
        v-for="(k, i) in cards"
        :key="k.c.id"
        class="cat-card"
        :class="{ unused: !k.t }"
        :style="{ '--c': k.c.color, animationDelay: `${Math.min(i, 10) * 35}ms` }"
        role="link"
        tabindex="0"
        @click="openCard($event, k.c.id)"
        @keydown.enter="open(k.c.id)"
      >
        <div class="cat-glow" aria-hidden="true" />
        <div class="cat-head">
          <span class="cat-icon">{{ k.c.icon }}</span>
          <div class="cat-title">
            <strong>{{ k.c.name }}</strong>
            <span class="small muted">
              <template v-if="k.t">{{ k.share }}% of spending</template>
              <template v-else>No spending yet</template>
              <span v-if="k.c.needsNote" class="note-tag" title="Expenses here ask what they were for">needs a note</span>
            </span>
          </div>
          <div class="cat-actions">
            <template v-if="order === 'mine'">
              <button class="icon-btn" :disabled="position(k.c) === 0" title="Move up" @click="move(k.c, -1)"><Icon name="up" :size="14" :stroke="2.4" /></button>
              <button class="icon-btn" :disabled="position(k.c) === categories.items.length - 1" title="Move down" @click="move(k.c, 1)"><Icon name="down" :size="14" :stroke="2.4" /></button>
            </template>
            <button class="icon-btn" title="Edit" @click="editing = k.c"><Icon name="pencil" :size="14" /></button>
          </div>
        </div>

        <div class="cat-body">
          <div>
            <div class="tiny-label">Total so far</div>
            <div class="cat-total money">{{ k.t ? formatINR(k.t.totalPaise) : '₹0' }}</div>
          </div>
          <div class="spark" aria-hidden="true">
            <span
              v-for="(b, j) in k.bars"
              :key="b.month"
              class="spark-bar"
              :class="{ now: b.now, future: b.future }"
              :style="{ height: b.future ? '' : `${Math.max(6, b.pct)}%`, animationDelay: `${Math.min(i, 10) * 35 + j * 40}ms` }"
              :title="b.label"
            />
            <span v-if="k.avgPct !== null" class="spark-avg" :style="{ bottom: `${k.avgPct}%` }" />
          </div>
        </div>

        <div class="cat-foot">
          <div>
            <span class="tiny-label">Avg / month</span>
            <span class="money">{{ k.t ? rupees(k.t.averagePaise) : '—' }}</span>
            <span v-if="k.t" class="tiny">{{ k.t.averageIsPartial ? 'so far' : `over ${k.t.averageMonths.length} mo` }}</span>
          </div>
          <div>
            <span class="tiny-label">This month</span>
            <span class="money">{{ k.t ? rupees(k.t.currentPaise) : '—' }}</span>
            <span v-if="k.vs !== null" class="pill" :class="k.vs > 0 ? 'up' : 'down'">{{ k.vs > 0 ? '▲' : '▼' }} {{ Math.abs(k.vs) }}%</span>
            <span v-else-if="k.t" class="tiny">in progress</span>
          </div>
          <span class="cat-go"><Icon name="right" :size="16" :stroke="2.2" /></span>
        </div>
      </div>
      <button key="new" class="cat-new" @click="creating = true">
        <span class="cat-new-icon"><Icon name="plus" :size="20" :stroke="2.2" /></span>
        New category
      </button>
    </TransitionGroup>

    <CategoryEditor v-if="creating || editing" :category="editing" @close="creating = false; editing = null" @saved="creating = false; editing = null" @deleted="editing = null" />
  </div>
</template>

<style scoped>
.eyebrow { font-size: 11.5px; font-weight: 650; letter-spacing: 0.08em; text-transform: uppercase; color: var(--fg-faint); }
.sep { color: var(--fg-faint); }

/* Where the money goes: one bar split by category. */
.mix { margin-bottom: 18px; }
.mix-top { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 14px; }
.mix-total { font-size: 30px; font-weight: 750; letter-spacing: -0.035em; line-height: 1.15; margin-top: 2px; }
.mix-meta { display: flex; gap: 6px; }
.mix-meta strong { color: var(--fg); }
.mix-bar { display: flex; gap: 3px; height: 14px; }
.seg-part {
  min-width: 6px; height: 100%; padding: 0; border: none; border-radius: 4px; cursor: pointer;
  background: linear-gradient(180deg, color-mix(in srgb, var(--sc) 100%, white 12%), var(--sc));
  box-shadow: 0 4px 14px -6px color-mix(in srgb, var(--sc) 90%, transparent);
  transform-origin: left; animation: grow-x 0.8s var(--ease) backwards;
  transition: opacity 0.2s, transform 0.25s var(--ease), filter 0.2s;
}
.seg-part:first-child { border-radius: 999px 4px 4px 999px; }
.seg-part:last-child { border-radius: 4px 999px 999px 4px; }
.seg-part:only-child { border-radius: 999px; }
.seg-part:hover { transform: scaleY(1.35); filter: brightness(1.12); }
.seg-part.dim, .legend-item.dim { opacity: 0.35; }
.mix-legend { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; margin-top: 12px; }
.legend-item {
  display: inline-flex; align-items: center; gap: 6px; padding: 2px 0; border: none; background: none; cursor: pointer;
  font-size: 12.5px; color: var(--fg-muted); transition: opacity 0.2s, color 0.15s;
}
.legend-item:hover { color: var(--fg); }
.legend-item strong { color: var(--fg); font-weight: 600; }
.legend-dot { width: 9px; height: 9px; border-radius: 3px; background: var(--sc); box-shadow: 0 0 8px color-mix(in srgb, var(--sc) 70%, transparent); }

/* Category cards. */
.cat-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; }
.cat-card {
  position: relative; overflow: hidden; display: flex; flex-direction: column; gap: 14px; min-width: 0;
  padding: 16px 16px 14px; border-radius: 18px; cursor: pointer; outline: none;
  border: 1px solid var(--border); background: var(--bg-elev); box-shadow: var(--shadow);
  animation: rise 0.5s var(--ease) backwards;
  transition: transform 0.3s var(--ease), border-color 0.2s, box-shadow 0.3s;
}
.cat-card::before {
  content: ''; position: absolute; left: 0; right: 0; top: 0; height: 3px;
  background: linear-gradient(90deg, var(--c), color-mix(in srgb, var(--c) 20%, transparent));
  opacity: 0.85;
}
.cat-card:hover, .cat-card:focus-visible {
  transform: translateY(-3px);
  border-color: color-mix(in srgb, var(--c) 45%, var(--border));
  box-shadow: 0 18px 40px -22px color-mix(in srgb, var(--c) 75%, transparent), var(--shadow);
}
.cat-glow {
  position: absolute; inset: 0; pointer-events: none; opacity: 0.7; transition: opacity 0.3s;
  background: radial-gradient(260px 140px at 0% 0%, color-mix(in srgb, var(--c) 15%, transparent), transparent 70%);
}
.cat-card:hover .cat-glow { opacity: 1; }
.cat-card.unused { background: color-mix(in srgb, var(--bg-elev) 70%, transparent); }
.cat-card.unused .cat-glow { opacity: 0.3; }

.cat-head { position: relative; display: flex; align-items: center; gap: 11px; }
.cat-icon {
  width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; font-size: 20px; flex-shrink: 0;
  background: color-mix(in srgb, var(--c) 18%, var(--bg-elev));
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) 35%, transparent);
  transition: transform 0.35s var(--spring);
}
.cat-card:hover .cat-icon { transform: rotate(-8deg) scale(1.08); }
.cat-title { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.cat-title strong { font-size: 14.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.note-tag {
  display: inline-block; white-space: nowrap; margin-left: 6px; padding: 1px 6px; border-radius: 6px; font-size: 10.5px; font-weight: 600;
  color: var(--warn, #f5a524); background: color-mix(in srgb, #f5a524 14%, transparent);
}
.cat-actions { display: flex; gap: 4px; opacity: 0; transform: translateX(4px); transition: opacity 0.2s, transform 0.25s var(--ease); }
.cat-card:hover .cat-actions, .cat-card:focus-within .cat-actions { opacity: 1; transform: none; }
.icon-btn {
  width: 28px; height: 28px; padding: 0; border-radius: 8px; display: grid; place-items: center;
  color: var(--fg-muted); background: color-mix(in srgb, var(--bg-elev-2) 85%, transparent); border: 1px solid var(--border);
}
.icon-btn:hover:not(:disabled) { color: var(--fg); border-color: color-mix(in srgb, var(--c) 50%, var(--border)); }
.icon-btn:disabled { opacity: 0.35; }

.cat-body { position: relative; display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; }
.tiny-label { display: block; font-size: 10.5px; font-weight: 650; letter-spacing: 0.07em; text-transform: uppercase; color: var(--fg-faint); }
.cat-total { font-size: 23px; font-weight: 720; letter-spacing: -0.03em; margin-top: 2px; white-space: nowrap; }
.cat-card.unused .cat-total { color: var(--fg-faint); }
.spark { position: relative; display: flex; align-items: flex-end; gap: 4px; height: 40px; flex-shrink: 0; }
.spark-bar {
  width: 9px; border-radius: 3px 3px 1.5px 1.5px; transform-origin: bottom;
  background: linear-gradient(180deg, var(--c), color-mix(in srgb, var(--c) 40%, transparent));
  animation: grow-y 0.7s var(--ease) backwards;
}
.spark-bar.now { background: color-mix(in srgb, var(--c) 30%, transparent); outline: 1px dashed color-mix(in srgb, var(--c) 85%, transparent); outline-offset: -1px; }
.spark-bar.future { height: 4px; background: color-mix(in srgb, var(--fg) 10%, transparent); animation: none; }
.spark-avg { position: absolute; left: -3px; right: -3px; border-top: 1.5px dashed color-mix(in srgb, var(--c) 80%, var(--fg)); opacity: 0.8; }

.cat-foot {
  position: relative; display: grid; grid-template-columns: 1fr 1fr auto; align-items: end; gap: 10px;
  padding-top: 12px; border-top: 1px solid var(--border);
}
.cat-foot > div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.cat-foot .money { font-size: 14px; font-weight: 640; }
.cat-foot .pill { align-self: flex-start; }
.tiny { font-size: 11px; color: var(--fg-faint); }
.cat-go { color: var(--fg-faint); transition: color 0.2s, transform 0.3s var(--ease); align-self: center; }
.cat-card:hover .cat-go { color: var(--c); transform: translateX(3px); }

.cat-new {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; min-height: 200px;
  border-radius: 18px; border: 1.5px dashed var(--border-strong); background: transparent; color: var(--fg-muted);
  font-size: 13.5px; font-weight: 600; transition: color 0.2s, border-color 0.2s, background 0.2s;
}
.cat-new:hover { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 60%, transparent); background: color-mix(in srgb, var(--accent) 6%, transparent); }
.cat-new-icon {
  width: 42px; height: 42px; border-radius: 14px; display: grid; place-items: center;
  background: color-mix(in srgb, currentColor 12%, transparent); transition: transform 0.35s var(--spring);
}
.cat-new:hover .cat-new-icon { transform: rotate(90deg) scale(1.08); }

/* Switching order slides the cards to their new places. */
.cat-move { transition: transform 0.45s var(--ease); }
</style>
