<script setup lang="ts">
import StickyHeader from '../components/StickyHeader.vue'
import { computed, onMounted, ref, watch } from 'vue'
import type { DashboardStats } from '@shared/types'
import { formatINR } from '@shared/money'
import { useBudgetsStore } from '../stores/budgets'
import { useSyncStore } from '../stores/sync'
import { monthLabel, thisMonth } from '../composables/useDates'
import { selectedMonth as month } from '../composables/useMonth'
import MonthPicker from '../components/MonthPicker.vue'
import BudgetCard from '../components/BudgetCard.vue'
import StatCard from '../components/StatCard.vue'
import Icon from '../components/Icon.vue'
import { useCategoriesStore } from '../stores/categories'
import { hue, initials } from '../composables/useAvatar'
import { useTracking } from '../composables/useTracking'
import { shiftMonth } from '../composables/useDates'
import VChart from 'vue-echarts'
import { use } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { BarChart } from 'echarts/charts'
import { GridComponent, MarkLineComponent, TooltipComponent } from 'echarts/components'
import { accent, accent2, alpha, axis, base, fg, faint, tooltip } from '../composables/useChartTheme'

use([CanvasRenderer, BarChart, GridComponent, MarkLineComponent, TooltipComponent])

const stats = ref<DashboardStats | null>(null)
const budgets = useBudgetsStore()

async function load(): Promise<void> {
  // Budget status depends on today's date (days left, safe-to-spend), so refresh it with the stats.
  const [s] = await Promise.all([window.api.stats.dashboard(month.value), budgets.load()])
  stats.value = s
}
onMounted(load)
watch(month, load)
// A sync (sidebar button or on launch) can land new transactions while this view is open.
watch(() => useSyncStore().last, load)

const delta = computed(() => {
  if (!stats.value || stats.value.prevMonthTotalPaise === 0) return null
  return Math.round(((stats.value.monthTotalPaise - stats.value.prevMonthTotalPaise) / stats.value.prevMonthTotalPaise) * 100)
})
const maxCat = computed(() => Math.max(1, ...(stats.value?.byCategory.map((c) => c.totalPaise) ?? [1])))
const daysInMonth = computed(() => new Date(Number(month.value.slice(0, 4)), Number(month.value.slice(5, 7)), 0).getDate())
const dailySeries = computed(() => {
  const map = new Map(stats.value?.daily.map((d) => [d.day, d.totalPaise]) ?? [])
  return Array.from({ length: daysInMonth.value }, (_, i) => {
    const day = `${month.value}-${String(i + 1).padStart(2, '0')}`
    return { day, total: map.get(day) ?? 0 }
  })
})
const { startMonth, start, isDormantMonth } = useTracking()
/**
 * Up to 12 months ending at the selected one, never before tracking began. While fewer than six
 * months are tracked, the months still to come are drawn as empty slots so the chart fills in.
 */
const monthlySeries = computed(() => {
  const map = new Map(stats.value?.monthly.map((m) => [m.month, m.totalPaise]) ?? [])
  let first = shiftMonth(month.value, -11)
  if (startMonth.value && first < startMonth.value) first = startMonth.value
  const out: { month: string; total: number | null }[] = []
  for (let m = first; m <= month.value; m = shiftMonth(m, 1)) out.push({ month: m, total: map.get(m) ?? 0 })
  while (out.length < 6) out.push({ month: shiftMonth(out[out.length - 1]!.month, 1), total: null })
  return out
})
const firstTrackedMonth = computed(() => isDormantMonth(shiftMonth(month.value, -1)))
/** Days of the month gone so far (all of them for a past month). */
const daysSoFar = computed(() => {
  const last = month.value === thisMonth() ? new Date().getDate() : daysInMonth.value
  // Tracking that began mid-month has only had the days since then.
  const from = start.value && start.value.slice(0, 7) === month.value ? Number(start.value.slice(8)) : 1
  return Math.max(1, last - from + 1)
})
const avgPerDay = computed(() => (stats.value ? Math.round(stats.value.monthTotalPaise / Math.max(1, daysSoFar.value)) : 0))
const categories = useCategoriesStore()
const count = (n: number): string => String(n)
const topPayee = computed(() => Math.max(1, ...(stats.value?.topPayees.map((p) => p.totalPaise) ?? [1])))
const pctOfMonth = (paise: number): number => (stats.value?.monthTotalPaise ? Math.round((paise / stats.value.monthTotalPaise) * 100) : 0)

const gradientBar = (on: boolean): Record<string, unknown> => ({
  type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
  colorStops: on ? [{ offset: 0, color: accent2 }, { offset: 1, color: accent }] : [{ offset: 0, color: alpha(accent, 0.55) }, { offset: 1, color: alpha(accent, 0.25) }]
})
const today = computed(() => (month.value === thisMonth() ? `${month.value}-${String(new Date().getDate()).padStart(2, '0')}` : null))
/** Each day's spending, with today's bar lit up and a dashed line at the daily average. */
const dailyChart = computed<Record<string, unknown>>(() => ({
  ...base,
  tooltip: { ...tooltip, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: alpha(accent, 0.07) } }, valueFormatter: (v: number) => formatINR(v) },
  grid: { left: 4, right: 8, top: 14, bottom: 0, containLabel: true },
  xAxis: { type: 'category', data: dailySeries.value.map((d) => String(Number(d.day.slice(8)))), ...axis, splitLine: { show: false }, axisLabel: { color: faint, interval: 4 } },
  yAxis: { type: 'value', ...axis, axisLabel: { color: faint, formatter: (v: number) => formatINR(v, { compact: true }) }, splitNumber: 3 },
  series: [{
    type: 'bar', barMaxWidth: 14,
    data: dailySeries.value.map((d) => ({ value: d.total, itemStyle: { color: gradientBar(d.day === today.value || !today.value), borderRadius: [4, 4, 1, 1] } })),
    emphasis: { itemStyle: { shadowBlur: 14, shadowColor: alpha(accent, 0.6) } },
    animationDelay: (i: number) => i * 18,
    markLine: avgPerDay.value
      ? { symbol: 'none', silent: true, label: { formatter: 'avg', color: fg, fontSize: 10, position: 'insideEndTop' }, lineStyle: { color: alpha(accent2, 0.8), type: 'dashed' }, data: [{ yAxis: avgPerDay.value }] }
      : undefined
  }]
}))
const monthlyChart = computed<Record<string, unknown>>(() => ({
  ...base,
  tooltip: { ...tooltip, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: alpha(accent, 0.07) } }, valueFormatter: (v: number) => formatINR(v) },
  grid: { left: 4, right: 8, top: 10, bottom: 0, containLabel: true },
  xAxis: {
    type: 'category', data: monthlySeries.value.map((m) => monthLabel(m.month).slice(0, 3)), ...axis, splitLine: { show: false },
    // Months still to come are dimmer.
    axisLabel: { color: faint, formatter: (v: string, i: number) => (monthlySeries.value[i]?.total === null ? `{f|${v}}` : v), rich: { f: { color: alpha(faint, 0.45) } } }
  },
  yAxis: { type: 'value', ...axis, axisLabel: { color: faint, formatter: (v: number) => formatINR(v, { compact: true }) }, splitNumber: 2 },
  series: [{
    type: 'bar', barMaxWidth: 22,
    data: monthlySeries.value.map((m) => ({ value: m.total ?? 0, itemStyle: { color: gradientBar(m.month === month.value), borderRadius: [5, 5, 1, 1] } })),
    animationDelay: (i: number) => i * 40
  }]
}))
</script>

<template>
  <div>
    <StickyHeader>
      <div class="row between">
        <h1 style="margin: 0">Dashboard</h1>
        <MonthPicker v-model="month" :min="startMonth" />
      </div>
    </StickyHeader>

    <div v-if="!stats" class="grid cols-4">
      <div v-for="i in 4" :key="i" class="skeleton" style="height: 150px" />
    </div>
    <div v-else class="grid cols-4" style="margin-bottom: 16px">
      <StatCard label="Spent this month" icon="wallet" tone="blue" :value="stats.monthTotalPaise">
        <span v-if="delta !== null" class="pill" :class="delta > 0 ? 'up' : 'down'">{{ delta > 0 ? '▲' : '▼' }} {{ Math.abs(delta) }}%</span>
        <span>{{ delta !== null ? 'vs last month' : firstTrackedMonth ? 'First month tracked' : 'No data for last month' }}</span>
        <template v-if="stats.uncategorized.count" #info>
          Categorized expenses only. {{ stats.uncategorized.count }} uncategorized {{ stats.uncategorized.count === 1 ? 'expense is' : 'expenses are' }} not counted yet.
        </template>
      </StatCard>
      <StatCard label="Average per day" icon="calendar" tone="violet" :value="avgPerDay" suffix="/day">
        <span>All spending over {{ daysSoFar }} {{ daysSoFar === 1 ? 'day' : 'days' }} · {{ stats.monthCount }} transactions</span>
        <template #info>
          Everything spent this month divided by the days so far, big payments included.
          Insights shows the everyday rate without payments of ₹2,000 or more.
        </template>
      </StatCard>
      <StatCard
        label="Budgets"
        icon="target"
        :tone="budgets.overCount ? 'rose' : budgets.warnCount ? 'amber' : 'green'"
        :value="budgets.overCount"
        :format="count"
        suffix="over"
        :value-class="budgets.overCount ? 'danger-text' : ''"
      >
        <span :class="budgets.warnCount ? 'warn-text' : ''">{{ budgets.warnCount }} warning</span>
        <span class="faint">·</span>
        <span>{{ budgets.statuses.length }} active</span>
        <RouterLink to="/budgets" class="small" style="margin-left: auto">Manage →</RouterLink>
      </StatCard>
      <StatCard label="Needs review" icon="inbox" :tone="stats.needsReviewCount ? 'amber' : 'green'" :value="stats.needsReviewCount" :format="count">
        <RouterLink v-if="stats.needsReviewCount" to="/transactions?review=1">Review them →</RouterLink>
        <span v-else class="ok-text">All caught up</span>
        <span v-if="stats.needsReviewElsewhereCount">
          {{ stats.needsReviewElsewhereCount }} more in other months · <RouterLink to="/transactions?review=all">see all</RouterLink>
        </span>
      </StatCard>
    </div>

    <div v-if="stats?.uncategorized.count" class="callout">
      <span class="callout-icon"><Icon name="alert" :size="16" /></span>
      <strong class="money warn-text">{{ formatINR(stats.uncategorized.totalPaise) }}</strong>
      <span class="small muted">{{ stats.uncategorized.count }} uncategorized {{ stats.uncategorized.count === 1 ? 'expense' : 'expenses' }} this month stay out of these figures until you categorize them.</span>
      <span class="spacer" />
      <RouterLink to="/transactions?category=null" class="small">Categorize them →</RouterLink>
    </div>

    <div v-if="stats" class="grid cols-2" style="margin-bottom: 16px">
      <div class="card">
        <h2><Icon name="pie" :size="14" /> By category</h2>
        <div v-if="!stats.byCategory.length" class="empty">Nothing spent yet this month.</div>
        <RouterLink
          v-for="(c, i) in stats.byCategory"
          :key="c.categoryId ?? 'none'"
          :to="c.categoryId !== null ? `/categories/${c.categoryId}` : '/transactions?category=null'"
          :title="`${c.name}: totals, monthly average and where it goes`"
          class="cat-row"
          :style="{ '--c': c.color, animationDelay: `${i * 40}ms` }"
        >
          <span class="cat-icon">{{ categories.icon(c.categoryId) }}</span>
          <div class="grow">
            <div class="row between">
              <span class="cat-name">{{ c.name }} <span class="small faint">{{ c.count }}</span></span>
              <span class="row" style="gap: 8px">
                <span class="small muted">{{ pctOfMonth(c.totalPaise) }}%</span>
                <span class="money">{{ formatINR(c.totalPaise) }}</span>
              </span>
            </div>
            <div class="bar"><span :style="{ width: `${(c.totalPaise / maxCat) * 100}%`, background: `linear-gradient(90deg, color-mix(in srgb, ${c.color} 60%, transparent), ${c.color})`, animationDelay: `${i * 50}ms` }" /></div>
          </div>
        </RouterLink>
      </div>
      <div class="card">
        <h2><Icon name="bars" :size="14" /> Daily spend</h2>
        <VChart :option="dailyChart" autoresize style="height: 170px" />
        <h2 style="margin-top: 20px"><Icon name="calendar" :size="14" /> {{ monthlySeries.length >= 12 ? 'Last 12 months' : 'Month by month' }}</h2>
        <VChart :option="monthlyChart" autoresize style="height: 130px" />
      </div>
    </div>

    <div v-if="stats" class="grid cols-2">
      <div class="card">
        <h2><Icon name="trophy" :size="14" /> Top payees</h2>
        <div v-if="stats.topPayees.length" class="list">
          <div v-for="p in stats.topPayees" :key="p.payee" class="list-row">
            <span class="avatar" :style="{ '--h': hue(p.payee) }">{{ initials(p.payee) }}</span>
            <div class="grow">
              <div class="row between">
                <span class="cat-name">{{ p.payee }}</span>
                <span class="money">{{ formatINR(p.totalPaise) }}</span>
              </div>
              <div class="row between small muted">
                <div class="mini-bar"><span :style="{ width: `${(p.totalPaise / topPayee) * 100}%`, background: `hsl(${hue(p.payee)} 70% 60%)` }" /></div>
                <span>{{ p.count }} {{ p.count === 1 ? 'payment' : 'payments' }}</span>
              </div>
            </div>
          </div>
        </div>
        <div v-else class="empty">No payees yet.</div>
      </div>
      <div class="card">
        <h2><Icon name="target" :size="14" /> Budget status</h2>
        <div v-if="!budgets.statuses.length" class="empty">No budgets yet. <RouterLink to="/budgets">Create one</RouterLink>.</div>
        <RouterLink
          v-for="b in budgets.statuses"
          :key="b.id"
          :to="{ path: '/budgets', query: { focus: String(b.id) } }"
          class="budget-link"
          title="Open in Budgets to see all its categories"
        >
          <BudgetCard :status="b" compact />
        </RouterLink>
      </div>
    </div>
  </div>
</template>

<style scoped>
.budget-link { display: block; color: inherit; text-decoration: none; padding: 12px 10px; margin: 0 -10px; border-radius: 10px; transition: background 0.15s; }
.budget-link + .budget-link { border-top: 1px solid var(--border); }
.budget-link:hover { background: color-mix(in srgb, var(--fg) 4%, transparent); opacity: 1; }
.cat-row {
  display: flex; align-items: center; gap: 12px; padding: 7px 8px; margin: 0 -8px; border-radius: 10px; color: inherit;
  transition: background 0.15s, transform 0.2s var(--ease); animation: rise 0.45s var(--ease) backwards;
}
.cat-row:hover { background: color-mix(in srgb, var(--c) 9%, transparent); transform: translateX(2px); opacity: 1; }
.cat-icon {
  width: 30px; height: 30px; border-radius: 9px; display: grid; place-items: center; flex-shrink: 0; font-size: 15px;
  background: color-mix(in srgb, var(--c) 16%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) 25%, transparent);
}
.grow { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.cat-name { font-weight: 550; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.bar { height: 6px; }
.list { display: flex; flex-direction: column; gap: 4px; }
.list-row {
  display: flex; align-items: center; gap: 12px; padding: 8px; margin: 0 -8px; border-radius: 10px;
  transition: background 0.15s, transform 0.2s var(--ease); animation: rise 0.45s var(--ease) backwards;
}
.list-row:nth-child(2) { animation-delay: 0.05s; } .list-row:nth-child(3) { animation-delay: 0.1s; }
.list-row:nth-child(4) { animation-delay: 0.15s; } .list-row:nth-child(n + 5) { animation-delay: 0.2s; }
.list-row:hover { background: color-mix(in srgb, var(--fg) 4%, transparent); transform: translateX(2px); }
.mini-bar { flex: 1; max-width: 60%; height: 4px; border-radius: 999px; background: color-mix(in srgb, var(--fg) 7%, transparent); overflow: hidden; }
.mini-bar > span { display: block; height: 100%; border-radius: inherit; transform-origin: left; animation: grow-x 0.9s var(--ease) 0.2s backwards; }
</style>
