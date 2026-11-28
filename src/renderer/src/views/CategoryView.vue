<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import VChart from 'vue-echarts'
import { use } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { BarChart } from 'echarts/charts'
import { GridComponent, MarkLineComponent, TooltipComponent } from 'echarts/components'
import dayjs from 'dayjs'
import type { CategoryDetail, CategoryTrends } from '@shared/types'
import { formatINR } from '@shared/money'
import StickyHeader from '../components/StickyHeader.vue'
import StatCard from '../components/StatCard.vue'
import AnimatedNumber from '../components/AnimatedNumber.vue'
import Icon from '../components/Icon.vue'
import CategoryEditor from '../components/CategoryEditor.vue'
import { useCategoriesStore } from '../stores/categories'
import { useSyncStore } from '../stores/sync'
import { alpha, axis, base, faint, fg, tooltip } from '../composables/useChartTheme'
import { hue, initials, rupees } from '../composables/useAvatar'
import { useTracking } from '../composables/useTracking'

use([CanvasRenderer, BarChart, GridComponent, MarkLineComponent, TooltipComponent])

const route = useRoute()
const categories = useCategoriesStore()
const editing = ref(false)
const category = computed(() => categories.byId.get(id.value) ?? null)
function onSaved(): void {
  editing.value = false
  void load()
}
function onDeleted(): void {
  editing.value = false
  void router.replace('/categories')
}
const router = useRouter()
const { startLabel } = useTracking()

const detail = ref<CategoryDetail | null>(null)
const trends = ref<CategoryTrends | null>(null)
const id = computed(() => Number(route.params['id']))

async function load(): Promise<void> {
  const [d, t] = await Promise.all([window.api.stats.categoryDetail(id.value), window.api.stats.categoryTrends()])
  detail.value = d
  trends.value = t
}
onMounted(load)
watch(id, load)
watch(() => useSyncStore().last, load)

/** "Nov", or "Nov 26" once the months span more than one year. */
const multiYear = computed(() => !!detail.value && detail.value.firstMonth.slice(0, 4) !== detail.value.currentMonth.slice(0, 4))
const monthName = (m: string): string => dayjs(`${m}-01`).format(multiYear.value ? 'MMM YY' : 'MMM')
const monthsTracked = computed(() => detail.value?.months.length ?? 0)
const c = computed(() => detail.value?.color ?? '#5b7cff')

/** This month against the monthly average, once there is a finished month to compare with. */
const vsAverage = computed(() => {
  const d = detail.value
  if (!d || d.averageIsPartial || !d.averagePaise) return null
  const pct = Math.round(((d.currentPaise - d.averagePaise) / d.averagePaise) * 100)
  return { pct, above: pct > 0 }
})
const perPayment = computed(() => (detail.value?.count ? Math.round(detail.value.totalPaise / detail.value.count) : 0))
const count = (n: number): string => String(n)
const averageSum = computed(() => (detail.value ? detail.value.months.filter((m) => detail.value!.averageMonths.includes(m.month)).reduce((n, m) => n + m.totalPaise, 0) : 0))

/** Tracked months, then empty slots for the months to come until there are six, so one month isn't a lone bar. */
const chartMonths = computed(() => {
  const d = detail.value
  if (!d) return []
  const out: { month: string; totalPaise: number; count: number; future?: boolean }[] = [...d.months]
  while (out.length < 6) out.push({ month: dayjs(`${out[out.length - 1]!.month}-01`).add(1, 'month').format('YYYY-MM'), totalPaise: 0, count: 0, future: true })
  return out
})

const chart = computed<Record<string, unknown>>(() => {
  const d = detail.value
  if (!d) return {}
  const color = c.value
  const months = chartMonths.value
  return {
    ...base,
    tooltip: {
      ...tooltip,
      trigger: 'axis',
      axisPointer: { type: 'shadow', shadowStyle: { color: alpha(color, 0.08) } },
      formatter: (p: { dataIndex: number }[]) => {
        const m = months[p[0]!.dataIndex]!
        if (m.future) return `<b>${dayjs(`${m.month}-01`).format('MMMM YYYY')}</b><br/>Still to come`
        const diff = d.averagePaise && !d.averageIsPartial ? Math.round(((m.totalPaise - d.averagePaise) / d.averagePaise) * 100) : null
        return `<b>${dayjs(`${m.month}-01`).format('MMMM YYYY')}</b>${m.month === d.currentMonth ? ' · so far' : ''}<br/>${formatINR(m.totalPaise)} · ${m.count} ${m.count === 1 ? 'payment' : 'payments'}${diff !== null ? `<br/><span style="color:${diff > 0 ? '#ff6369' : '#3ccf7e'}">${diff > 0 ? '▲' : '▼'} ${Math.abs(diff)}% vs average</span>` : ''}`
      }
    },
    grid: { left: 8, right: 16, top: 30, bottom: 4, containLabel: true },
    xAxis: {
      type: 'category', data: months.map((m) => monthName(m.month)), ...axis, splitLine: { show: false },
      axisLabel: { color: fg, formatter: (v: string, i: number) => (months[i]?.future ? `{f|${v}}` : v), rich: { f: { color: alpha(faint, 0.5) } } }
    },
    yAxis: { type: 'value', ...axis, axisLabel: { color: faint, formatter: (v: number) => formatINR(v, { compact: true }) }, splitNumber: 4 },
    series: [{
      type: 'bar', barMaxWidth: 54,
      data: months.map((m) => ({
        value: m.totalPaise,
        // The month in progress is lighter: it isn't finished yet.
        itemStyle: {
          borderRadius: [8, 8, 2, 2],
          color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: alpha(color, m.month === d.currentMonth ? 0.55 : 1) }, { offset: 1, color: alpha(color, m.month === d.currentMonth ? 0.18 : 0.45) }] },
          borderColor: m.month === d.currentMonth ? alpha(color, 0.9) : 'transparent',
          borderType: 'dashed',
          borderWidth: m.month === d.currentMonth ? 1.5 : 0
        }
      })),
      label: { show: true, position: 'top', color: fg, fontSize: 11, fontWeight: 600, formatter: (p: { value: number }) => (p.value ? formatINR(p.value, { compact: true }) : '') },
      emphasis: { itemStyle: { shadowBlur: 18, shadowColor: alpha(color, 0.6) } },
      animationDelay: (i: number) => i * 70,
      markLine: d.averagePaise
        ? {
            symbol: 'none', silent: true,
            lineStyle: { color: alpha(color, 0.9), type: 'dashed', width: 1.5 },
            label: { formatter: `avg ${formatINR(d.averagePaise, { compact: true })}`, color, fontWeight: 600, position: 'insideEndTop' },
            data: [{ yAxis: d.averagePaise }]
          }
        : undefined
    }]
  }
})

const topPayee = computed(() => Math.max(1, ...(detail.value?.topPayees.map((p) => p.totalPaise) ?? [1])))

/** Every transaction in this category, largest first, across all tracked months. */
function seeTransactions(sort: 'amount' | 'date' = 'amount'): void {
  void router.push({ path: '/transactions', query: { category: String(id.value), sort, all: '1' } })
}
function openTxn(): void {
  seeTransactions('date')
}
/** Share ring: an SVG circle drawn to the category's share of all spending. */
const R = 34
const CIRC = 2 * Math.PI * R
const ringOffset = computed(() => CIRC * (1 - Math.min(100, detail.value?.sharePct ?? 0) / 100))
</script>

<template>
  <div :style="{ '--c': c }">
    <StickyHeader>
      <div class="row between">
        <div class="row" style="gap: 12px">
          <RouterLink to="/categories" class="back" title="Back to Categories"><Icon name="left" :size="16" :stroke="2.4" /></RouterLink>
          <h1 style="margin: 0">{{ detail?.name ?? 'Category' }}</h1>
        </div>
        <div class="row" style="gap: 8px">
          <button v-if="category" title="Rename, recolour or delete" @click="editing = true"><Icon name="pencil" :size="14" /> Edit</button>
          <button class="primary" @click="seeTransactions()"><Icon name="list" :size="15" /> See transactions</button>
        </div>
      </div>
    </StickyHeader>

    <div v-if="trends && trends.categories.length > 1" class="switcher">
      <RouterLink
        v-for="t in trends.categories"
        :key="t.categoryId"
        :to="`/categories/${t.categoryId}`"
        class="switch"
        :class="{ on: t.categoryId === id }"
        :style="{ '--sc': t.color }"
      >
        <span>{{ t.icon }}</span>{{ t.name }}
      </RouterLink>
    </div>

    <div v-if="!detail" class="skeleton" style="height: 180px" />
    <template v-else>
      <section class="hero">
        <div class="hero-glow" aria-hidden="true" />
        <div class="hero-icon">{{ detail.icon }}</div>
        <div class="hero-text">
          <div class="eyebrow">Total so far</div>
          <div class="hero-total money"><AnimatedNumber :value="detail.totalPaise" :duration="1200" /></div>
          <div class="hero-meta">
            <span>Since {{ startLabel || monthName(detail.firstMonth) }}</span>
            <span class="sep">·</span>
            <span>{{ monthsTracked }} {{ monthsTracked === 1 ? 'month' : 'months' }}</span>
            <span class="sep">·</span>
            <span>{{ detail.count }} {{ detail.count === 1 ? 'payment' : 'payments' }}</span>
            <template v-if="detail.yearPaise !== detail.totalPaise">
              <span class="sep">·</span>
              <span>This year {{ rupees(detail.yearPaise) }}</span>
            </template>
          </div>
        </div>
        <div class="ring-wrap" :title="`${detail.sharePct}% of everything you've spent since tracking began`">
          <div class="ring" :style="{ '--circ': CIRC }">
            <svg width="84" height="84" viewBox="0 0 84 84">
              <circle cx="42" cy="42" :r="R" class="ring-track" />
              <circle cx="42" cy="42" :r="R" class="ring-fill" :stroke-dasharray="CIRC" :stroke-dashoffset="ringOffset" />
            </svg>
            <strong class="ring-label">{{ detail.sharePct }}%</strong>
          </div>
          <span class="ring-caption">of spending</span>
        </div>
      </section>

      <div class="grid cols-4" style="margin-bottom: 16px">
        <StatCard label="Monthly average" icon="calendar" :color="c" :value="detail.averagePaise" suffix="/mo">
          <span v-if="detail.averageIsPartial">{{ monthName(detail.currentMonth) }} so far · settles after a full month</span>
          <span v-else>Over {{ detail.averageMonths.length }} finished {{ detail.averageMonths.length === 1 ? 'month' : 'months' }}</span>
          <template #info>
            What you spend on {{ detail.name }} in a typical month: every finished month added up and divided by the number of months.
            Months with nothing spent count too. The month in progress is left out until it's done<template v-if="detail.averageIsPartial">, but for now it's the only month there is</template>.
          </template>
        </StatCard>
        <StatCard label="This month" icon="activity" :color="c" :value="detail.currentPaise">
          <span v-if="vsAverage" class="pill" :class="vsAverage.above ? 'up' : 'down'">{{ vsAverage.above ? '▲' : '▼' }} {{ Math.abs(vsAverage.pct) }}%</span>
          <span>{{ vsAverage ? (vsAverage.above ? 'above your average' : 'below your average') : `${monthName(detail.currentMonth)} in progress` }}</span>
        </StatCard>
        <StatCard label="Payments" icon="list" :color="c" :value="detail.count" :format="count">
          <span>{{ rupees(perPayment) }} each on average</span>
        </StatCard>
        <StatCard label="Biggest payment" icon="trophy" :color="c" :value="detail.biggest?.amountPaise ?? null">
          <template v-if="detail.biggest">
            <span class="ellipsis">{{ detail.biggest.payee }}</span>
            <span class="faint">{{ dayjs(detail.biggest.postedAt).format('D MMM') }}</span>
          </template>
        </StatCard>
      </div>

      <div class="card" style="margin-bottom: 16px">
        <h2><Icon name="bars" :size="14" /> Month by month</h2>
        <VChart :option="chart" autoresize style="height: 260px" />
        <div class="split">
          <span class="split-label">How the average is worked out</span>
          <div class="split-row">
            <template v-for="(m, i) in detail.months.filter((x) => detail!.averageMonths.includes(x.month))" :key="m.month">
              <span v-if="i" class="op">+</span>
              <span class="split-chip" :style="{ animationDelay: `${i * 60}ms` }">
                <span class="muted">{{ monthName(m.month) }}</span> <strong class="money">{{ rupees(m.totalPaise) }}</strong>
              </span>
            </template>
            <template v-if="detail.averageMonths.length > 1">
              <span class="op">=</span>
              <span class="split-chip"><strong class="money">{{ rupees(averageSum) }}</strong></span>
              <span class="op">÷ {{ detail.averageMonths.length }}</span>
            </template>
            <span class="op">=</span>
            <span class="split-chip result"><strong class="money">{{ rupees(detail.averagePaise) }}</strong><span class="muted"> / month</span></span>
          </div>
        </div>
      </div>

      <div class="grid cols-2">
        <div class="card">
          <h2><Icon name="users" :size="14" /> Where it goes</h2>
          <div class="list">
            <div v-for="p in detail.topPayees" :key="p.payee" class="list-row">
              <span class="avatar" :style="{ '--h': hue(p.payee) }">{{ initials(p.payee) }}</span>
              <div class="grow">
                <div class="row between">
                  <span class="name">{{ p.payee }}</span>
                  <span class="money">{{ formatINR(p.totalPaise) }}</span>
                </div>
                <div class="row between small muted">
                  <div class="mini-bar"><span :style="{ width: `${(p.totalPaise / topPayee) * 100}%` }" /></div>
                  <span>{{ p.count }} {{ p.count === 1 ? 'payment' : 'payments' }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div class="card">
          <div class="row between" style="margin-bottom: 14px">
            <h2 style="margin: 0"><Icon name="clock" :size="14" /> Recent payments</h2>
            <a href="#" class="small" @click.prevent="openTxn">All {{ detail.count }} →</a>
          </div>
          <div class="list">
            <div v-for="r in detail.recent" :key="r.txnId" class="list-row">
              <span class="date-chip"><strong>{{ dayjs(r.postedAt).format('D') }}</strong><span>{{ dayjs(r.postedAt).format('MMM') }}</span></span>
              <div class="grow">
                <span class="name">{{ r.payee }}</span>
                <span class="small muted">{{ dayjs(r.postedAt).format('ddd, h:mm a') }}</span>
              </div>
              <span class="money">{{ formatINR(r.amountPaise) }}</span>
            </div>
          </div>
        </div>
      </div>
    </template>
    <CategoryEditor v-if="editing && category" :category="category" @close="editing = false" @saved="onSaved" @deleted="onDeleted" />
  </div>
</template>

<style scoped>
.back {
  width: 32px; height: 32px; border-radius: 10px; display: grid; place-items: center; color: var(--fg-muted);
  border: 1px solid var(--border); background: var(--bg-elev); transition: color 0.15s, transform 0.2s var(--ease), border-color 0.15s;
}
.back:hover { color: var(--fg); border-color: var(--border-strong); transform: translateX(-2px); opacity: 1; }

.switcher { display: flex; gap: 8px; overflow-x: auto; padding: 2px 2px 14px; margin-bottom: 4px; scrollbar-width: none; }
.switcher::-webkit-scrollbar { display: none; }
.switch {
  display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px; white-space: nowrap;
  font-size: 13px; font-weight: 550; color: var(--fg-muted); border: 1px solid var(--border); background: var(--bg-elev);
  transition: color 0.15s, border-color 0.2s, background 0.2s, transform 0.2s var(--ease);
}
.switch:hover { color: var(--fg); border-color: color-mix(in srgb, var(--sc) 50%, var(--border)); transform: translateY(-1px); opacity: 1; }
.switch.on {
  color: var(--fg); border-color: color-mix(in srgb, var(--sc) 70%, transparent);
  background: color-mix(in srgb, var(--sc) 16%, var(--bg-elev));
  box-shadow: 0 6px 18px -8px color-mix(in srgb, var(--sc) 80%, transparent);
}

.hero {
  position: relative; overflow: hidden; display: flex; align-items: center; gap: 22px;
  padding: 26px 28px; margin-bottom: 16px; border-radius: 20px;
  border: 1px solid color-mix(in srgb, var(--c) 30%, var(--border));
  background: linear-gradient(120deg, color-mix(in srgb, var(--c) 16%, var(--bg-elev)), var(--bg-elev) 65%);
  box-shadow: 0 20px 50px -30px color-mix(in srgb, var(--c) 70%, transparent);
}
.hero-glow {
  position: absolute; inset: 0; pointer-events: none;
  background:
    radial-gradient(420px 220px at 0% 0%, color-mix(in srgb, var(--c) 28%, transparent), transparent 70%),
    radial-gradient(300px 200px at 100% 100%, color-mix(in srgb, var(--c) 14%, transparent), transparent 70%);
  animation: breathe 6s ease-in-out infinite;
}
@keyframes breathe { 50% { opacity: 0.6; } }
.hero-icon {
  position: relative; width: 76px; height: 76px; border-radius: 22px; display: grid; place-items: center; font-size: 38px; flex-shrink: 0;
  background: color-mix(in srgb, var(--c) 20%, var(--bg-elev));
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) 40%, transparent), 0 14px 30px -12px color-mix(in srgb, var(--c) 80%, transparent);
  animation: float 5s ease-in-out infinite;
}
@keyframes float { 50% { transform: translateY(-4px) rotate(-3deg); } }
.hero-text { position: relative; flex: 1; min-width: 0; }
.eyebrow { font-size: 12px; font-weight: 650; letter-spacing: 0.08em; text-transform: uppercase; color: color-mix(in srgb, var(--c) 70%, var(--fg)); }
.hero-total { font-size: 40px; font-weight: 750; letter-spacing: -0.04em; line-height: 1.15; margin: 2px 0 6px; }
.hero-meta { display: flex; flex-wrap: wrap; gap: 6px; font-size: 13px; color: var(--fg-muted); }
.sep { color: var(--fg-faint); }

.ring-wrap { position: relative; display: flex; flex-direction: column; align-items: center; gap: 6px; flex-shrink: 0; }
.ring { position: relative; width: 84px; height: 84px; }
.ring svg { transform: rotate(-90deg); }
.ring-track { fill: none; stroke: color-mix(in srgb, var(--fg) 9%, transparent); stroke-width: 7; }
.ring-fill {
  fill: none; stroke: var(--c); stroke-width: 7; stroke-linecap: round;
  filter: drop-shadow(0 0 6px color-mix(in srgb, var(--c) 70%, transparent));
  transition: stroke-dashoffset 1.2s var(--ease); animation: ring-in 1.4s var(--ease) backwards;
}
@keyframes ring-in { from { stroke-dashoffset: var(--circ); } }
.ring-label { position: absolute; inset: 0; display: grid; place-items: center; font-size: 19px; font-weight: 700; letter-spacing: -0.02em; }
/* The caption sits under the ring: inside, it was wider than the hole and ran into the stroke. */
.ring-caption { font-size: 10.5px; font-weight: 600; color: var(--fg-muted); text-transform: uppercase; letter-spacing: 0.07em; white-space: nowrap; }

.split { margin-top: 14px; padding-top: 14px; border-top: 1px dashed var(--border-strong); }
.split-label { display: block; font-size: 11px; font-weight: 650; text-transform: uppercase; letter-spacing: 0.08em; color: var(--fg-faint); margin-bottom: 10px; }
.split-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.split-chip {
  display: inline-flex; align-items: baseline; gap: 6px; padding: 6px 12px; border-radius: 10px; font-size: 13px;
  background: color-mix(in srgb, var(--fg) 5%, transparent); border: 1px solid var(--border);
  animation: rise 0.45s var(--ease) backwards;
}
.split-chip.result {
  border-color: color-mix(in srgb, var(--c) 55%, transparent);
  background: color-mix(in srgb, var(--c) 16%, transparent);
  box-shadow: 0 8px 20px -10px color-mix(in srgb, var(--c) 80%, transparent);
}
.op { color: var(--fg-faint); font-weight: 600; }

.list { display: flex; flex-direction: column; gap: 4px; }
.list-row {
  display: flex; align-items: center; gap: 12px; padding: 8px; margin: 0 -8px; border-radius: 10px;
  transition: background 0.15s, transform 0.2s var(--ease); animation: rise 0.45s var(--ease) backwards;
}
.list-row:nth-child(2) { animation-delay: 0.05s; } .list-row:nth-child(3) { animation-delay: 0.1s; }
.list-row:nth-child(4) { animation-delay: 0.15s; } .list-row:nth-child(n + 5) { animation-delay: 0.2s; }
.list-row:hover { background: color-mix(in srgb, var(--c) 7%, transparent); transform: translateX(2px); }
.grow { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.name { font-weight: 550; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; max-width: 100%; }
.mini-bar { flex: 1; max-width: 60%; height: 4px; border-radius: 999px; background: color-mix(in srgb, var(--fg) 7%, transparent); overflow: hidden; }
.mini-bar > span {
  display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, color-mix(in srgb, var(--c) 50%, transparent), var(--c));
  transform-origin: left; animation: grow-x 0.9s var(--ease) 0.2s backwards;
}
.date-chip {
  width: 38px; height: 40px; border-radius: 10px; flex-shrink: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; line-height: 1.05;
  background: color-mix(in srgb, var(--c) 12%, transparent); border: 1px solid color-mix(in srgb, var(--c) 22%, transparent);
}
.date-chip strong { font-size: 15px; }
.date-chip span { font-size: 9.5px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--fg-muted); }
</style>
