<script setup lang="ts">
import StickyHeader from '../components/StickyHeader.vue'
import { computed, onMounted, ref, watch } from 'vue'
import VChart from 'vue-echarts'
import { use } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { BarChart, LineChart } from 'echarts/charts'
import { GridComponent, LegendComponent, MarkLineComponent, TooltipComponent } from 'echarts/components'
import type { CategoryTrends, InsightsData } from '@shared/types'
import { formatINR } from '@shared/money'
import { selectedMonth as month } from '../composables/useMonth'
import MonthPicker from '../components/MonthPicker.vue'
import StatCard from '../components/StatCard.vue'
import AnimatedNumber from '../components/AnimatedNumber.vue'
import Icon from '../components/Icon.vue'
import { useSyncStore } from '../stores/sync'
import { accent, alpha, axis, barGradient, base, dark, fg, legend, muted, tooltip, vGradient } from '../composables/useChartTheme'
import { hue, initials, rupees } from '../composables/useAvatar'
import { useTracking } from '../composables/useTracking'
import { useCategoriesStore } from '../stores/categories'
import dayjs from 'dayjs'
import { useRouter } from 'vue-router'

use([CanvasRenderer, BarChart, LineChart, GridComponent, LegendComponent, MarkLineComponent, TooltipComponent])

const router = useRouter()
const data = ref<InsightsData | null>(null)
/** Every category over all tracked months, for the averages card. Doesn't depend on the month shown. */
const trends = ref<CategoryTrends | null>(null)
async function load(): Promise<void> {
  const [d, t] = await Promise.all([window.api.stats.insights(month.value), window.api.stats.categoryTrends()])
  data.value = d
  trends.value = t
}
onMounted(load)
watch(month, load)
// A sync (sidebar button or on launch) can land new transactions while this view is open.
watch(() => useSyncStore().last, load)

const rupee = (v: number): string => formatINR(v, { compact: true })
const signed = (v: number): string => `${v > 0 ? '+' : v < 0 ? '−' : ''}${formatINR(Math.abs(v))}`

const prevMonthLabel = computed(() => (data.value ? dayjs(`${data.value.month}-01`).subtract(1, 'month').format('MMMM') : ''))
const isCurrentMonth = computed(() => data.value?.month === dayjs().format('YYYY-MM'))
const { startMonth, startLabel, isDormantMonth } = useTracking()
const categories = useCategoriesStore()
/** Last month is before tracking began: its transactions are dormant, so nothing is compared with it. */
const noPrevious = computed(() => (data.value ? isDormantMonth(dayjs(`${data.value.month}-01`).subtract(1, 'month').format('YYYY-MM')) : false))
/** Shown in place of the comparison in the first tracked month. */
const topCategory = computed(() => {
  const c = data.value?.comparison[0]
  if (!c || !c.currentPaise || !data.value?.spentPaise) return null
  return { ...c, icon: categories.icon(c.categoryId), share: Math.round((c.currentPaise / data.value.spentPaise) * 100) }
})

/** This month against last month at the same point (the whole month once it's over). */
const vsLast = computed(() => {
  const d = data.value
  if (!d || !d.previousSamePointPaise) return null
  const diff = d.spentPaise - d.previousSamePointPaise
  return { diff, pct: Math.round((diff / d.previousSamePointPaise) * 100) }
})
/** Everyday spending: everything below the big-payment line, per day so far. */
const everyday = computed(() => {
  const d = data.value
  if (!d || !d.daysElapsed) return null
  const perDay = Math.round((d.spentPaise - d.bigPaise) / d.daysElapsed)
  const daysLeft = dayjs(`${d.month}-01`).daysInMonth() - d.daysElapsed
  // Big payments are one-offs, so only the everyday rate carries on for the rest of the month.
  return { perDay, allPerDay: Math.round(d.spentPaise / d.daysElapsed), daysLeft, projected: d.spentPaise + perDay * daysLeft }
})
const bigShare = computed(() => (data.value?.spentPaise ? Math.round((data.value.bigPaise / data.value.spentPaise) * 100) : 0))
const paymentCount = computed(() => (data.value?.sizeBands ?? []).reduce((n, b) => n + b.count, 0))
const small = computed(() => data.value?.sizeBands[0] ?? null)
const smallShare = computed(() => (paymentCount.value && small.value ? Math.round((small.value.count / paymentCount.value) * 100) : 0))
/** e.g. ₹2,000, without paise. */
const bigLabel = computed(() => rupees(data.value?.bigThresholdPaise ?? 0))
const vsTone = computed(() => (prevGap.value || !vsLast.value ? 'amber' : vsLast.value.diff > 0 ? 'rose' : 'green'))

/** Transactions follow the shared month, so open last month's uncategorized expenses there. */
function categorizePrevious(): void {
  month.value = dayjs(`${data.value!.month}-01`).subtract(1, 'month').format('YYYY-MM')
  void router.push('/transactions?category=null')
}
/** Last month's uncategorized expenses make any comparison with it look better or worse than it is. */
const prevGap = computed(() => (data.value?.previousUncategorized.count ? data.value.previousUncategorized : null))

const prevColor = dark ? '#6b7280' : '#a0a7b4'
const pace = computed<Record<string, unknown>>(() => {
  const d = data.value
  if (!d) return {}
  const days = dayjs(`${d.month}-01`).daysInMonth()
  const budget = d.overallMonthlyBudgetPaise
  const prev = d.previousCumulative
  const last = prev[prev.length - 1] ?? 0
  return {
    ...base,
    tooltip: { ...tooltip, trigger: 'axis', valueFormatter: (v: number) => formatINR(v), axisPointer: { lineStyle: { color: alpha(accent, 0.5) } } },
    legend,
    grid: { left: 8, right: 16, top: 36, bottom: 4, containLabel: true },
    xAxis: { type: 'category', data: Array.from({ length: days }, (_, i) => String(i + 1)), ...axis, boundaryGap: false, splitLine: { show: false } },
    yAxis: { type: 'value', ...axis, axisLabel: { color: fg, formatter: rupee } },
    series: [
      {
        name: 'This month', type: 'line', step: 'end', showSymbol: false, symbolSize: 7, z: 3,
        lineStyle: { width: 2.5, color: accent, shadowColor: alpha(accent, 0.5), shadowBlur: 12 },
        itemStyle: { color: accent },
        areaStyle: { color: vGradient(accent, 0.32, 0) },
        emphasis: { focus: 'series' },
        data: d.cumulative.map((c) => c.cumulativePaise),
        animationDuration: 1400
      },
      ...(last
        ? [{ name: prevMonthLabel.value, type: 'line', step: 'end', showSymbol: false, lineStyle: { width: 1.5, color: prevColor, type: [4, 4] }, itemStyle: { color: prevColor }, data: Array.from({ length: days }, (_, i) => prev[Math.min(i, prev.length - 1)]) }]
        : []),
      ...(budget
        ? [{ name: 'Budget pace', type: 'line', showSymbol: false, lineStyle: { type: 'dashed', color: '#f5a524' }, itemStyle: { color: '#f5a524' }, data: Array.from({ length: days }, (_, i) => Math.round((budget * (i + 1)) / days)) }]
        : [])
    ]
  }
})

const hasPrevious = computed(() => (data.value?.comparison ?? []).some((c) => c.previousPaise > 0))
const comparison = computed<Record<string, unknown>>(() => {
  const rows = (data.value?.comparison ?? []).filter((c) => c.currentPaise || c.previousPaise).slice(0, 10).reverse()
  return {
    ...base,
    tooltip: { ...tooltip, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: alpha(accent, 0.06) } }, valueFormatter: (v: number) => formatINR(v) },
    legend,
    grid: { left: 8, right: 16, top: 36, bottom: 4, containLabel: true },
    xAxis: { type: 'value', ...axis, axisLabel: { color: fg, formatter: rupee } },
    yAxis: { type: 'category', data: rows.map((r) => r.name), ...axis, axisLabel: { color: fg }, splitLine: { show: false } },
    series: [
      {
        name: 'This month', type: 'bar', barMaxWidth: 12, barGap: '30%',
        data: rows.map((r) => ({ value: r.currentPaise, itemStyle: { color: barGradient(r.color, true), borderRadius: [0, 6, 6, 0] } })),
        animationDelay: (i: number) => i * 50
      },
      ...(hasPrevious.value
        ? [{ name: prevMonthLabel.value, type: 'bar', barMaxWidth: 12, data: rows.map((r) => r.previousPaise), itemStyle: { color: muted, borderRadius: [0, 6, 6, 0] }, animationDelay: (i: number) => i * 50 + 120 }]
        : [])
    ]
  }
})

/** Bars are money; the label on each is how many payments made it up. */
function countBars(labels: string[], rows: { count: number; totalPaise: number }[], color: string): Record<string, unknown> {
  const top = Math.max(0, ...rows.map((r) => r.totalPaise))
  return {
    ...base,
    tooltip: {
      ...tooltip,
      trigger: 'axis',
      axisPointer: { type: 'shadow', shadowStyle: { color: alpha(color, 0.07) } },
      formatter: (p: { dataIndex: number; name: string }[]) => {
        const r = rows[p[0]!.dataIndex]!
        return `<b>${p[0]!.name.replace('\n', ' · ')}</b><br/>${r.count} ${r.count === 1 ? 'payment' : 'payments'} · ${formatINR(r.totalPaise)}`
      }
    },
    grid: { left: 8, right: 16, top: 26, bottom: 4, containLabel: true },
    xAxis: { type: 'category', data: labels, ...axis, splitLine: { show: false }, axisLabel: { color: fg, lineHeight: 15, interval: 0, fontSize: 11 } },
    yAxis: { type: 'value', ...axis, axisLabel: { color: fg, formatter: rupee } },
    series: [{
      type: 'bar', barMaxWidth: 46,
      // The biggest bar is solid; the rest are softer, so the eye lands on it first.
      data: rows.map((r) => ({ value: r.totalPaise, itemStyle: { color: barGradient(color), opacity: r.totalPaise === top ? 1 : 0.6, borderRadius: [8, 8, 2, 2] } })),
      label: { show: true, position: 'top', color: fg, fontWeight: 600, formatter: (p: { dataIndex: number }) => `${rows[p.dataIndex]!.count}×` },
      emphasis: { itemStyle: { opacity: 1, shadowBlur: 16, shadowColor: alpha(color, 0.6) } },
      animationDelay: (i: number) => i * 90
    }]
  }
}
const sizes = computed(() => countBars((data.value?.sizeBands ?? []).map((b) => b.label), data.value?.sizeBands ?? [], '#a274ff'))
const times = computed(() => {
  const rows = data.value?.timeOfDay ?? []
  return countBars(rows.map((t) => `${t.slot[0]!.toUpperCase()}${t.slot.slice(1)}\n${t.hours}`), rows, '#22c3e6')
})
/** Where in the day most payments happen, and where most of the money goes, when that differs. */
const slotSummary = computed(() => {
  const rows = data.value?.timeOfDay ?? []
  const total = rows.reduce((n, r) => n + r.count, 0)
  if (!total) return null
  const byCount = rows.reduce((a, b) => (b.count > a.count ? b : a))
  const byMoney = rows.reduce((a, b) => (b.totalPaise > a.totalPaise ? b : a))
  const most = `Most payments are in the ${byCount.slot} (${byCount.count} of ${total})`
  return byMoney.slot === byCount.slot ? `${most}, and so is most of the money.` : `${most}, but the most money goes in the ${byMoney.slot} (${formatINR(byMoney.totalPaise)}).`
})
/** Sparkline scale per category, and this month against its average once a month is finished. */
const trendRows = computed(() =>
  (trends.value?.categories ?? []).map((t) => {
    const max = Math.max(1, ...t.months.map((m) => m.totalPaise))
    const vs = !t.averageIsPartial && t.averagePaise ? Math.round(((t.currentPaise - t.averagePaise) / t.averagePaise) * 100) : null
    return { ...t, max, vs }
  })
)
const trendMonthLabel = (m: string): string => dayjs(`${m}-01`).format('MMM YYYY')
const topPayee = computed(() => Math.max(1, ...(data.value?.regularPayees.map((p) => p.totalPaise) ?? [1])))
const notExpense = computed(() => {
  const d = data.value
  if (!d) return []
  return [
    { label: 'Income', hint: 'Salary, refunds', value: d.incomePaise, tone: '#3ccf7e', icon: 'wallet' as const },
    { label: 'Transfers', hint: 'ATM cash, own accounts, sent to people', value: d.transferPaise, tone: '#5b7cff', icon: 'swap' as const },
    { label: 'Ignored', hint: 'Investments, rules', value: d.ignoredPaise, tone: '#9198a8', icon: 'layers' as const }
  ]
})
</script>

<template>
  <div>
    <StickyHeader>
      <div class="row between">
        <h1 style="margin: 0">Insights</h1>
        <MonthPicker v-model="month" :min="startMonth" />
      </div>
    </StickyHeader>
    <div v-if="data?.uncategorized.count" class="callout">
      <span class="callout-icon"><Icon name="alert" :size="16" /></span>
      <strong class="money warn-text">{{ formatINR(data.uncategorized.totalPaise) }}</strong>
      <span class="small muted">{{ data.uncategorized.count }} uncategorized {{ data.uncategorized.count === 1 ? 'expense' : 'expenses' }} this month stay out of these charts until you categorize them.</span>
      <span class="spacer" />
      <RouterLink to="/transactions?category=null" class="small">Categorize them →</RouterLink>
    </div>

    <div v-if="!data" class="grid cols-4">
      <div v-for="i in 4" :key="i" class="skeleton" style="height: 150px" />
    </div>
    <template v-else>
      <div class="grid cols-4" style="margin-bottom: 16px">
        <StatCard
          v-if="noPrevious"
          label="Biggest category"
          icon="pie"
          :tone="'blue'"
          :value="topCategory?.currentPaise ?? null"
          :progress="topCategory?.share"
          :progress-label="topCategory ? `${topCategory.share}% of your spending` : undefined"
          :to="topCategory ? { path: '/transactions', query: { category: String(topCategory.categoryId), sort: 'amount' } } : undefined"
          to-label="See its expenses"
        >
          <span v-if="topCategory" class="chip" :style="{ '--chip': topCategory.color }">{{ topCategory.icon }} {{ topCategory.name }}</span>
          <span v-if="topCategory">{{ topCategory.count }} {{ topCategory.count === 1 ? 'payment' : 'payments' }}</span>
          <span v-else>Nothing categorized yet</span>
          <template #info>
            Tracking began on {{ startLabel }}, so there's no earlier month to compare with yet.
            From next month this tile compares your spending with the month before.
          </template>
        </StatCard>
        <StatCard
          v-else
          :label="isCurrentMonth ? `vs ${prevMonthLabel} by today` : `vs ${prevMonthLabel}`"
          icon="trend"
          :tone="vsTone"
          :value="vsLast ? vsLast.diff : data.spentPaise"
          :format="vsLast ? signed : undefined"
        >
          <template v-if="vsLast">
            <span v-if="!prevGap" class="pill" :class="vsLast.diff > 0 ? 'up' : 'down'">{{ vsLast.diff > 0 ? '▲' : '▼' }} {{ Math.abs(vsLast.pct) }}%</span>
            <span>{{ rupees(data.spentPaise) }} vs {{ rupees(data.previousSamePointPaise) }}</span>
          </template>
          <span v-else>Nothing to compare with in {{ prevMonthLabel }}</span>
          <button v-if="prevGap" class="pill warn" title="Open them in Transactions" @click="categorizePrevious">
            <Icon name="alert" :size="12" :stroke="2.2" /> {{ prevGap.count }} uncategorized in {{ prevMonthLabel.slice(0, 3) }}
          </button>
          <template #info>
            Spending so far this month ({{ formatINR(data.spentPaise) }}) against {{ prevMonthLabel }} up to the same day ({{ formatINR(data.previousSamePointPaise) }}).
            <template v-if="prevGap">
              <br /><br /><span class="warn-text">{{ prevMonthLabel }} has {{ prevGap.count }} uncategorized expenses ({{ formatINR(prevGap.totalPaise) }}) that aren't counted, so this isn't a fair comparison yet.</span>
            </template>
          </template>
        </StatCard>

        <StatCard label="Everyday spending" icon="calendar" tone="violet" :value="everyday?.perDay ?? null" suffix="/day">
          <span>Without payments of {{ bigLabel }}+</span>
          <span v-if="everyday && isCurrentMonth && everyday.daysLeft > 0" class="pill flat">Month-end ≈ {{ rupees(everyday.projected) }}</span>
          <template v-if="everyday" #info>
            A normal day's spending, leaving out one-off payments of {{ bigLabel }} or more.
            <br /><br />With them it's <b>{{ formatINR(everyday.allPerDay) }}/day</b>, the Dashboard's average.
            <template v-if="isCurrentMonth && everyday.daysLeft > 0">
              <br /><br />Month-end estimate: {{ formatINR(data.spentPaise) }} spent so far + {{ everyday.daysLeft }} {{ everyday.daysLeft === 1 ? 'day' : 'days' }} left × {{ formatINR(everyday.perDay) }} = <b>{{ formatINR(everyday.projected) }}</b>.
            </template>
          </template>
        </StatCard>

        <StatCard
          :label="`Big payments (${bigLabel}+)`"
          icon="zap"
          tone="amber"
          :value="data.bigPaise"
          :progress="bigShare"
          :progress-label="`${bigShare}% of your spending`"
          :to="data.bigCount ? { path: '/transactions', query: { sort: 'amount' } } : undefined"
          to-label="See them"
        >
          <span>{{ data.bigCount }} {{ data.bigCount === 1 ? 'payment' : 'payments' }}</span>
          <template #info>One-off payments of {{ bigLabel }} or more, like rent or a hospital bill. They're left out of Everyday spending and Time of day so they don't hide your habits.</template>
        </StatCard>

        <StatCard
          label="Small payments (under ₹100)"
          icon="coins"
          tone="cyan"
          :value="small?.totalPaise ?? 0"
          :progress="smallShare"
          :progress-label="`${smallShare}% of your payments`"
        >
          <span>{{ small?.count ?? 0 }} payments · {{ rupees(small?.count ? small.totalPaise / small.count : 0) }} avg</span>
          <template #info>Tea, snacks, autos: payments under ₹100. Each is small, but there are many of them.</template>
        </StatCard>
      </div>

      <div v-if="trendRows.length" class="card avg-card">
        <div class="row between wrap" style="margin-bottom: 6px">
          <h2 style="margin: 0"><Icon name="calendar" :size="14" /> Category averages</h2>
          <span class="small faint">Since {{ trendMonthLabel(trends!.firstMonth) }} · <RouterLink to="/categories">All categories →</RouterLink></span>
        </div>
        <div class="avg-head">
          <span>Category</span><span>Month by month</span><span class="r">Avg / month</span><span class="r">This month</span><span class="r">Total so far</span><span />
        </div>
        <RouterLink
          v-for="(t, i) in trendRows"
          :key="t.categoryId"
          :to="`/categories/${t.categoryId}`"
          class="avg-row"
          :style="{ '--c': t.color, animationDelay: `${i * 40}ms` }"
        >
          <span class="avg-cat">
            <span class="avg-icon">{{ t.icon }}</span>
            <span class="avg-name"><strong>{{ t.name }}</strong><span class="small faint">{{ t.count }} {{ t.count === 1 ? 'payment' : 'payments' }}</span></span>
          </span>
          <span class="avg-spark" :title="t.months.map((m) => `${trendMonthLabel(m.month)}: ${formatINR(m.totalPaise)}`).join('\n')">
            <span
              v-for="(m, j) in t.months"
              :key="m.month"
              class="avg-bar"
              :class="{ now: m.month === trends!.currentMonth }"
              :style="{ height: `${Math.max(4, (m.totalPaise / t.max) * 100)}%`, animationDelay: `${i * 40 + j * 30}ms` }"
            />
            <span v-if="t.averagePaise" class="avg-line" :style="{ bottom: `${(t.averagePaise / t.max) * 100}%` }" />
          </span>
          <span class="r">
            <span class="money">{{ rupees(t.averagePaise) }}</span>
            <span class="tiny">{{ t.averageIsPartial ? 'so far' : `over ${t.averageMonths.length} mo` }}</span>
          </span>
          <span class="r">
            <span class="money">{{ rupees(t.currentPaise) }}</span>
            <span v-if="t.vs !== null" class="pill" :class="t.vs > 0 ? 'up' : 'down'">{{ t.vs > 0 ? '▲' : '▼' }} {{ Math.abs(t.vs) }}%</span>
            <span v-else class="tiny">in progress</span>
          </span>
          <span class="r">
            <span class="money total">{{ rupees(t.totalPaise) }}</span>
            <span class="tiny">{{ t.yearPaise !== t.totalPaise ? `${rupees(t.yearPaise)} this year` : 'since start' }}</span>
          </span>
          <span class="chev"><Icon name="right" :size="16" /></span>
        </RouterLink>
      </div>

      <div class="grid cols-2">
        <div class="card">
          <h2><Icon name="activity" :size="14" /> Spending pace<template v-if="!noPrevious"> vs {{ prevMonthLabel }}</template></h2>
          <VChart :option="pace" autoresize style="height: 280px" />
          <p class="note">
            Running total through the month. Steep steps are big payments.<template v-if="noPrevious"> Next month, this month's line appears beside it to compare.</template>
          </p>
        </div>
        <div class="card">
          <h2><Icon name="layers" :size="14" /> {{ noPrevious ? 'Categories' : `Categories vs ${prevMonthLabel}` }}</h2>
          <VChart :option="comparison" autoresize style="height: 280px" />
          <p v-if="noPrevious" class="note">Tracking began on {{ startLabel }}. From next month, each category is compared with the month before.</p>
          <p v-else-if="!hasPrevious" class="note">Nothing categorized in {{ prevMonthLabel }} to compare with.</p>
          <p v-else-if="prevGap" class="note warn-text">
            {{ prevMonthLabel }}'s bars leave out {{ prevGap.count }} uncategorized {{ prevGap.count === 1 ? 'expense' : 'expenses' }}.
            <a href="#" @click.prevent="categorizePrevious">Categorize them</a> to compare properly.
          </p>
        </div>
        <div class="card">
          <h2><Icon name="bars" :size="14" /> Payment sizes</h2>
          <VChart :option="sizes" autoresize style="height: 240px" />
          <p class="note">How much each size of payment added up to. The number on each bar is how many there were.</p>
        </div>
        <div class="card">
          <h2><Icon name="clock" :size="14" /> Time of day</h2>
          <VChart :option="times" autoresize style="height: 240px" />
          <p class="note">{{ slotSummary ? `${slotSummary} ` : '' }}Only payments under {{ bigLabel }}.</p>
        </div>
        <div class="card">
          <h2><Icon name="repeat" :size="14" /> Regular payees</h2>
          <div v-if="data.regularPayees.length" class="list">
            <div v-for="p in data.regularPayees" :key="p.payee" class="list-row">
              <span class="avatar" :style="{ '--h': hue(p.payee) }">{{ initials(p.payee) }}</span>
              <div class="grow">
                <div class="row between">
                  <span class="name">{{ p.payee }}</span>
                  <span class="money">{{ formatINR(p.totalPaise) }}</span>
                </div>
                <div class="row between small muted">
                  <div class="mini-bar"><span :style="{ width: `${(p.totalPaise / topPayee) * 100}%`, background: `hsl(${hue(p.payee)} 70% 60%)` }" /></div>
                  <span>{{ p.count }}× · {{ rupees(p.totalPaise / p.count) }} each</span>
                </div>
              </div>
            </div>
          </div>
          <div v-else class="empty">No payee was paid more than once this month.</div>
        </div>
        <div class="card">
          <h2><Icon name="trophy" :size="14" /> Largest expenses</h2>
          <div class="list">
            <div v-for="(l, i) in data.largest" :key="l.payee + l.postedAt" class="list-row">
              <span class="rank" :class="`r${i + 1}`">{{ i + 1 }}</span>
              <div class="grow">
                <div class="row between">
                  <span class="name">{{ l.payee }}</span>
                  <span class="money">{{ formatINR(l.amountPaise) }}</span>
                </div>
                <div class="small muted">{{ dayjs(l.postedAt).format('ddd, D MMM') }} · {{ l.category }}</div>
              </div>
            </div>
          </div>
        </div>
        <div class="card" style="grid-column: 1 / -1">
          <h2><Icon name="swap" :size="14" /> Money that is not an expense</h2>
          <div class="grid cols-3 not-expense">
            <div v-for="n in notExpense" :key="n.label" class="ne" :style="{ '--tone': n.tone }">
              <span class="ne-icon"><Icon :name="n.icon" :size="16" /></span>
              <div>
                <div class="small muted">{{ n.label }}</div>
                <div class="money ne-value"><AnimatedNumber :value="n.value" /></div>
                <div class="small faint">{{ n.hint }}</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.avg-card { margin-bottom: 16px; }
.avg-head, .avg-row {
  display: grid; grid-template-columns: minmax(150px, 1.5fr) minmax(90px, 1.1fr) 1fr 1fr 1fr 20px; align-items: center; gap: 14px;
}
.avg-head { padding: 8px 10px; font-size: 11px; font-weight: 650; text-transform: uppercase; letter-spacing: 0.07em; color: var(--fg-faint); border-bottom: 1px solid var(--border); }
.avg-row {
  padding: 10px; margin: 2px 0; border-radius: 12px; color: inherit;
  transition: background 0.18s, transform 0.25s var(--ease), box-shadow 0.25s;
  animation: rise 0.45s var(--ease) backwards;
}
.avg-row:hover { background: color-mix(in srgb, var(--c) 9%, transparent); box-shadow: inset 3px 0 0 var(--c); transform: translateX(2px); opacity: 1; }
.r { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; text-align: right; }
.tiny { font-size: 11px; color: var(--fg-faint); }
.total { color: var(--fg); }
.avg-cat { display: flex; align-items: center; gap: 12px; min-width: 0; }
.avg-icon {
  width: 34px; height: 34px; border-radius: 10px; display: grid; place-items: center; font-size: 17px; flex-shrink: 0;
  background: color-mix(in srgb, var(--c) 16%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) 28%, transparent);
  transition: transform 0.3s var(--spring);
}
.avg-row:hover .avg-icon { transform: scale(1.08) rotate(-5deg); }
.avg-name { display: flex; flex-direction: column; min-width: 0; }
.avg-name strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.avg-spark { position: relative; display: flex; align-items: flex-end; gap: 3px; height: 32px; width: max-content; min-width: 16px; max-width: 100%; }
.avg-bar { width: 12px;
  flex: 1; max-width: 16px; border-radius: 4px 4px 1px 1px; transform-origin: bottom;
  background: linear-gradient(180deg, var(--c), color-mix(in srgb, var(--c) 45%, transparent));
  animation: grow-y 0.7s var(--ease) backwards;
}
.avg-bar.now { opacity: 0.5; outline: 1px dashed color-mix(in srgb, var(--c) 80%, transparent); outline-offset: -1px; }
.avg-line { position: absolute; left: -2px; right: 0; height: 0; border-top: 1px dashed color-mix(in srgb, var(--fg) 45%, transparent); }
.chev { color: var(--fg-faint); transition: transform 0.25s var(--ease), color 0.2s; }
.avg-row:hover .chev { color: var(--c); transform: translateX(3px); }
.note { font-size: 12px; color: var(--fg-muted); margin: 8px 0 0; line-height: 1.5; }
.list { display: flex; flex-direction: column; gap: 4px; }
.list-row {
  display: flex; align-items: center; gap: 12px; padding: 8px; margin: 0 -8px; border-radius: 10px;
  transition: background 0.15s, transform 0.2s var(--ease);
  animation: rise 0.45s var(--ease) backwards;
}
.list-row:nth-child(2) { animation-delay: 0.05s; } .list-row:nth-child(3) { animation-delay: 0.1s; }
.list-row:nth-child(4) { animation-delay: 0.15s; } .list-row:nth-child(5) { animation-delay: 0.2s; }
.list-row:nth-child(n + 6) { animation-delay: 0.25s; }
.list-row:hover { background: color-mix(in srgb, var(--fg) 4%, transparent); transform: translateX(2px); }
.grow { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.name { font-weight: 550; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.mini-bar { flex: 1; max-width: 55%; height: 4px; border-radius: 999px; background: color-mix(in srgb, var(--fg) 7%, transparent); overflow: hidden; }
.mini-bar > span { display: block; height: 100%; border-radius: inherit; transform-origin: left; animation: grow-x 0.9s var(--ease) 0.2s backwards; }
.rank {
  width: 28px; height: 28px; border-radius: 9px; display: grid; place-items: center; flex-shrink: 0;
  font-size: 12px; font-weight: 700; color: var(--fg-muted); background: color-mix(in srgb, var(--fg) 7%, transparent);
}
.rank.r1 { color: #f5a524; background: rgba(245, 165, 36, 0.15); }
.rank.r2 { color: #b8c0cc; background: rgba(184, 192, 204, 0.14); }
.rank.r3 { color: #e08a5b; background: rgba(224, 138, 91, 0.15); }
.not-expense { gap: 12px; }
.ne {
  display: flex; gap: 12px; align-items: flex-start; padding: 14px; border-radius: 12px;
  background: color-mix(in srgb, var(--tone) 7%, transparent); border: 1px solid color-mix(in srgb, var(--tone) 18%, transparent);
}
.ne-icon { width: 32px; height: 32px; border-radius: 10px; display: grid; place-items: center; color: var(--tone); background: color-mix(in srgb, var(--tone) 16%, transparent); flex-shrink: 0; }
.ne-value { font-size: 20px; margin: 2px 0; }
</style>
