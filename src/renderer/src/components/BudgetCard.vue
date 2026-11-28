<script setup lang="ts">
import type { BudgetStatus } from '@shared/types'
import { formatINR } from '@shared/money'
import { budgetLabel } from '@shared/budgets'
import { useCategoriesStore } from '../stores/categories'
import { fmtShort } from '../composables/useDates'
import dayjs from 'dayjs'

defineProps<{ status: BudgetStatus; compact?: boolean }>()
const categories = useCategoriesStore()
/** periodEnd is exclusive (the first day of the next period); show the last day inside it. */
const lastDay = (end: string): string => fmtShort(dayjs(end).subtract(1, 'day').format('YYYY-MM-DD'))
/** Named or several categories: the categories are listed (or, compact, counted) under the title. */
const isGroup = (s: BudgetStatus): boolean => s.scope === 'category' && (s.name !== null || s.categoryIds.length > 1)
const soloIcon = (s: BudgetStatus): string => (s.scope === 'category' && !isGroup(s) && s.categoryIds[0] !== undefined ? `${categories.icon(s.categoryIds[0])} ` : '')
</script>

<template>
  <div class="budget" :class="{ compact }">
    <div class="head">
      <div class="title">
        <strong class="name" :title="budgetLabel(status, categories.name)">{{ soloIcon(status) }}{{ budgetLabel(status, categories.name) }}</strong>
        <span class="small muted">
          <span style="text-transform: capitalize">{{ status.period }}</span> · {{ fmtShort(status.periodStart) }} – {{ lastDay(status.periodEnd) }}<template v-if="compact && isGroup(status)">
            · {{ status.categoryIds.length }} {{ status.categoryIds.length === 1 ? 'category' : 'categories' }}</template>
        </span>
      </div>
      <div class="amount money" :class="{ 'danger-text': status.state === 'over', 'warn-text': status.state === 'warn' }">
        {{ formatINR(status.spentPaise) }}
        <span class="muted limit">of {{ formatINR(status.limitPaise) }}</span>
      </div>
      <slot name="actions" />
    </div>
    <div v-if="!compact && isGroup(status)" class="cats">
      <span v-for="id in status.categoryIds" :key="id" class="chip" :style="{ '--chip': categories.color(id) }">{{ categories.icon(id) }} {{ categories.name(id) }}</span>
    </div>
    <div class="bar" :class="status.state"><span :style="{ width: `${Math.min(100, status.pct)}%` }" /></div>
    <div class="foot small muted">
      <span>{{ status.pct }}% used · {{ status.daysLeft }} day{{ status.daysLeft === 1 ? '' : 's' }} left</span>
      <span v-if="status.state === 'over'" class="danger-text">Over by {{ formatINR(status.spentPaise - status.limitPaise) }}</span>
      <span v-else>Safe today: <strong class="money">{{ formatINR(status.safeToSpendTodayPaise) }}</strong></span>
    </div>
  </div>
</template>

<style scoped>
.head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 8px; }
.title { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.amount { display: flex; flex-direction: column; align-items: flex-end; flex-shrink: 0; white-space: nowrap; line-height: 1.25; }
.limit { font-size: 12px; font-weight: 400; }
.cats { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
.foot { display: flex; justify-content: space-between; gap: 12px; margin-top: 6px; }
</style>
