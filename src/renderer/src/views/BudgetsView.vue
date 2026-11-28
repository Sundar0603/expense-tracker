<script setup lang="ts">
import StickyHeader from '../components/StickyHeader.vue'
import { computed, nextTick, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { Budget, BudgetPeriod, BudgetStatus } from '@shared/types'
import { parseRupees } from '@shared/money'
import { useBudgetsStore } from '../stores/budgets'
import { useCategoriesStore } from '../stores/categories'
import { guard, useToast } from '../composables/useToast'
import Modal from '../components/Modal.vue'
import BudgetCard from '../components/BudgetCard.vue'

const budgets = useBudgetsStore()
const categories = useCategoriesStore()
const toast = useToast()
// Status depends on today's date (period, days left), so don't trust what was loaded at startup.
const route = useRoute()
const router = useRouter()
/** A card opens the transactions that make up its spending; the edit button opens the form. */
function openTransactions(b: BudgetStatus): void {
  void router.push({ path: '/transactions', query: { budget: String(b.id) } })
}
/** Opened from the dashboard: point out the budget that was clicked. */
const focused = ref<number | null>(null)
onMounted(async () => {
  await budgets.load()
  const id = Number(route.query['focus'])
  if (!id) return
  focused.value = id
  await nextTick()
  document.getElementById(`budget-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  setTimeout(() => (focused.value = null), 2000)
})

const editing = ref<BudgetStatus | null>(null)
const creating = ref(false)
const scope = ref<Budget['scope']>('overall')
const categoryIds = ref<number[]>([])
const name = ref('')
const period = ref<BudgetPeriod>('monthly')
const weekStart = ref(1)
const limit = ref('')
const warnPct = ref(80)

function openCreate(): void {
  scope.value = 'overall'
  categoryIds.value = []
  name.value = ''
  period.value = 'monthly'
  weekStart.value = 1
  limit.value = ''
  warnPct.value = 80
  creating.value = true
}
function openEdit(b: BudgetStatus): void {
  scope.value = b.scope
  categoryIds.value = [...b.categoryIds]
  name.value = b.name ?? ''
  period.value = b.period
  weekStart.value = b.weekStart
  limit.value = String(b.limitPaise / 100)
  warnPct.value = b.warnPct
  editing.value = b
}
const limitPaise = computed(() => parseRupees(limit.value))
// v-model.number leaves '' in an emptied number input, so check for a real number in range.
const warnValid = computed(() => Number.isInteger(warnPct.value) && warnPct.value >= 1 && warnPct.value <= 99)
const valid = computed(
  () => limitPaise.value !== null && limitPaise.value > 0 && warnValid.value && (scope.value === 'overall' || categoryIds.value.length > 0)
)

async function save(): Promise<void> {
  if (!valid.value) return
  const input: Omit<Budget, 'id'> = {
    scope: scope.value,
    // A plain copy: a reactive array can't cross IPC.
    categoryIds: scope.value === 'category' ? [...categoryIds.value] : [],
    name: scope.value === 'category' ? name.value.trim() || null : null,
    period: period.value,
    weekStart: weekStart.value,
    limitPaise: limitPaise.value!,
    warnPct: warnPct.value
  }
  const ok = editing.value
    ? await guard(() => budgets.update(editing.value!.id, input), 'Could not save budget')
    : await guard(() => budgets.create(input), 'Could not create budget')
  if (ok !== undefined) {
    creating.value = false
    editing.value = null
    toast.info('Budget saved')
  }
}
function toggleCategory(id: number): void {
  const i = categoryIds.value.indexOf(id)
  if (i >= 0) categoryIds.value.splice(i, 1)
  else categoryIds.value.push(id)
}
async function remove(id: number): Promise<void> {
  await guard(() => budgets.remove(id), 'Could not delete budget')
  editing.value = null
}
const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
</script>

<template>
  <div>
    <StickyHeader>
      <div class="row between">
        <h1 style="margin: 0">Budgets</h1>
        <button class="primary" @click="openCreate">+ New budget</button>
      </div>
    </StickyHeader>
    <div v-if="!budgets.statuses.length" class="card empty">
      No budgets yet. Set a weekly or monthly limit for all spending, or for one or more categories together, and the app will warn you as you approach it.
    </div>
    <div class="grid cols-2">
      <div v-for="b in budgets.statuses" :id="`budget-${b.id}`" :key="b.id" class="card clickable" :class="{ focused: focused === b.id }" style="cursor: pointer"
        title="Show the transactions counted in this budget" @click="openTransactions(b)">
        <BudgetCard :status="b">
          <template #actions>
            <button class="ghost sm edit" title="Edit budget" aria-label="Edit budget" @click.stop="openEdit(b)">✎ Edit</button>
          </template>
        </BudgetCard>
      </div>
    </div>

    <Modal v-if="creating || editing" :title="editing ? 'Edit budget' : 'New budget'" @close="creating = false; editing = null">
      <form @submit.prevent="save">
        <div class="form-grid">
          <label class="field">
            Applies to
            <select v-model="scope">
              <option value="overall">All spending</option>
              <option value="category">Pick categories</option>
            </select>
          </label>
          <label v-if="scope === 'category'" class="field">
            Name (optional)
            <input v-model="name" :placeholder="categoryIds.length > 1 ? 'e.g. Eating out' : 'Optional'" />
          </label>
          <div v-if="scope === 'category'" class="full picker-field">
            <span>Categories <span class="muted">({{ categoryIds.length }} picked)</span></span>
            <div class="cat-picker">
              <label v-for="c in categories.items" :key="c.id" class="cat-option" :class="{ on: categoryIds.includes(c.id) }">
                <input type="checkbox" :checked="categoryIds.includes(c.id)" @change="toggleCategory(c.id)" />
                {{ c.icon }} {{ c.name }}
              </label>
            </div>
            <span class="small muted">Spending in all the picked categories counts toward this one limit.</span>
          </div>
          <label class="field">
            Period
            <select v-model="period">
              <option value="monthly">Monthly (calendar month)</option>
              <option value="weekly">Weekly</option>
            </select>
          </label>
          <label v-if="period === 'weekly'" class="field">
            Week starts on
            <select v-model.number="weekStart">
              <option v-for="(d, i) in days" :key="i" :value="i">{{ d }}</option>
            </select>
          </label>
          <label class="field">
            Limit (₹)
            <input v-model="limit" inputmode="numeric" placeholder="e.g. 15000" />
          </label>
          <label class="field">
            Warn at (%)
            <input v-model.number="warnPct" type="number" min="1" max="99" />
          </label>
        </div>
        <div class="actions">
          <button v-if="editing" type="button" class="danger" style="margin-right: auto" @click="remove(editing.id)">Delete</button>
          <button type="button" @click="creating = false; editing = null">Cancel</button>
          <button type="submit" class="primary" :disabled="!valid">Save</button>
        </div>
      </form>
    </Modal>
  </div>
</template>

<style scoped>
.edit { flex-shrink: 0; margin: -4px -6px 0 0; }
.card.focused { outline: 2px solid var(--accent); outline-offset: 2px; transition: outline-color 0.4s; }
.picker-field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--fg-muted); }
.cat-option { color: var(--fg); }
.cat-picker { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
.cat-option {
  display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border: 1px solid var(--border);
  border-radius: 999px; font-size: 13px; cursor: pointer; user-select: none;
}
.cat-option input { margin: 0; }
.cat-option.on { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 10%, transparent); }
</style>
