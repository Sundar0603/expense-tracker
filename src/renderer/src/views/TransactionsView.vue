<script setup lang="ts">
import StickyHeader from '../components/StickyHeader.vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import type { Category, CategoryPart, Transaction, TxnKind } from '@shared/types'
import { formatINR } from '@shared/money'
import { useTransactionsStore } from '../stores/transactions'
import { useBudgetsStore } from '../stores/budgets'
import { useCategoriesStore } from '../stores/categories'
import { useFriendsStore } from '../stores/friends'
import { guard, useToast } from '../composables/useToast'
import dayjs from 'dayjs'
import { budgetLabel, budgetState } from '@shared/budgets'
import { fmtDateTime, fmtShort, monthLabel } from '../composables/useDates'
import { selectedMonth } from '../composables/useMonth'
import { useTracking } from '../composables/useTracking'
import Icon from '../components/Icon.vue'
import MonthPicker from '../components/MonthPicker.vue'
import Modal from '../components/Modal.vue'
import TxnForm from '../components/TxnForm.vue'
import CategoryManager from '../components/CategoryManager.vue'

const store = useTransactionsStore()
const categories = useCategoriesStore()
const friends = useFriendsStore()
const toast = useToast()
const route = useRoute()
const budgets = useBudgetsStore()

const showAdd = ref(false)
const editing = ref<Transaction | null>(null)
const saving = ref(false)
const confirmDelete = ref<Transaction | null>(null)
// The filter lives in the store and survives navigation; keep the box in step with it.
const search = ref(store.filter.search ?? '')
const searchInput = ref<HTMLInputElement | null>(null)
/** ⌘F jumps to search, ⌘N adds an expense. Not while a dialog is open. */
function onShortcut(e: KeyboardEvent): void {
  if (!e.metaKey || e.shiftKey || e.altKey || document.querySelector('.modal')) return
  const key = e.key.toLowerCase()
  if (key === 'f') {
    e.preventDefault()
    searchInput.value?.focus()
    searchInput.value?.select()
  } else if (key === 'n') {
    e.preventDefault()
    showAdd.value = true
  }
}
onMounted(() => window.addEventListener('keydown', onShortcut))
onBeforeUnmount(() => window.removeEventListener('keydown', onShortcut))
/** After recategorizing a bank transaction, offer to make it a rule. */
const ruleOffer = ref<{ txn: Transaction; categoryId: number } | null>(null)
const ruleField = ref<'payee' | 'vpa'>('payee')
/** Category manager modal; with a transaction, the category created there is assigned to it. */
const manageCategories = ref<{ assignTo: Transaction | null } | null>(null)
/** Filing an expense under a category that needs a description (e.g. Other) from the list. */
const describe = ref<{ txn: Transaction; categoryId: number; note: string } | null>(null)
/** Filed under a catch-all category without saying what it was (a rule can do that). */
function needsDescription(t: Transaction): boolean {
  if (t.kind !== 'expense' || t.note?.trim()) return false
  return [t.categoryId, ...t.categoryParts.map((p) => p.categoryId)].some((id) => id !== null && categories.byId.get(id)?.needsNote)
}
/** Marking an incoming payment as a friend paying back their share. */
const payback = ref<{ txn: Transaction; name: string } | null>(null)
const paybackFriend = computed(() => {
  const name = payback.value?.name.trim().toLowerCase()
  return name ? (friends.items.find((f) => f.name.toLowerCase() === name) ?? null) : null
})

onMounted(async () => {
  const reviewAll = route.query['review'] === 'all'
  const review = route.query['review'] === '1' || reviewAll
  const category = route.query['category']
  const budgetId = Number(route.query['budget'])
  const sort = route.query['sort'] === 'amount' ? 'amount' : undefined
  // Fresh statuses: the budget dropdown lists them and a budget's period moves with the date.
  await budgets.load()
  if (budgetId) {
    // From a budget card: exactly that budget's view, not whatever filter was left behind.
    store.filter = { kind: 'expense', limit: store.filter.limit ?? 100, offset: 0 }
    search.value = ''
    applyBudget(budgetId)
  } else if (store.filter.budgetId !== undefined) {
    // A budget picked earlier: follow it into its current period, or drop it if it was deleted.
    applyBudget(store.filter.budgetId)
  } else if (review || typeof category === 'string' || sort) {
    // A deep link (dashboard card) asks for exactly that view, not whatever filter was left behind.
    store.filter = { kind: review || typeof category === 'string' ? 'all' : 'expense', limit: store.filter.limit ?? 100, offset: 0, sort }
    search.value = ''
    // Dashboard figures cover the month it shows, so the link opens that month; "see all" (or a
    // category's page) opens every month.
    store.allTime = reviewAll || route.query['all'] === '1'
    store.range = null
    if (review) store.filter.needsReview = true
    if (typeof category === 'string') store.filter.categoryId = category === 'null' ? null : Number(category)
  }
  void store.load()
  void friends.load()
})

/** Newest first, or largest first to see the big ones. */
function setSort(sort: 'date' | 'amount'): void {
  store.filter.sort = sort === 'amount' ? 'amount' : undefined
  store.filter.offset = 0
  void store.load()
}

let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(search, (v) => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    store.filter.search = v
    store.filter.offset = 0
    void store.load()
  }, 250)
})

const { isDormant, isDormantMonth, startLabel } = useTracking()
/** Transactions listed here that are before tracking began, for the note above the list. */
const dormantShown = computed(() => store.items.filter((t) => isDormant(t.postedAt)).length)
const month = computed<string | null>({
  get: () => (store.allTime ? null : selectedMonth.value),
  set: (m) => {
    store.allTime = m === null
    store.range = null
    if (m !== null) selectedMonth.value = m
    store.filter.offset = 0
    void store.load()
  }
})

/** The budget whose expenses are listed (picked here or opened from its card). */
const listedBudget = computed(() => budgets.statuses.find((s) => s.id === store.filter.budgetId) ?? null)
/** Colour a running total like the budget card, so the row where it crossed into warn or over stands out. */
function runningClass(runningPaise: number): string {
  if (!listedBudget.value) return ''
  const state = budgetState(runningPaise, listedBudget.value)
  return state === 'over' ? 'danger-text' : state === 'warn' ? 'warn-text' : ''
}
/** store.range.to is exclusive; show the last day inside it. */
const rangeLabel = computed(() =>
  store.range ? `${fmtShort(store.range.from)} – ${fmtShort(dayjs(store.range.to).subtract(1, 'day').format('YYYY-MM-DD'))}` : ''
)
/**
 * List only the expenses a budget adds up, over its current period (a week need not fit a month).
 * Null, or a budget that no longer exists, goes back to browsing by month. Does not load.
 */
function applyBudget(id: number | null): void {
  const b = id === null ? undefined : budgets.statuses.find((s) => s.id === id)
  store.filter.offset = 0
  if (!b) {
    store.filter.budgetId = undefined
    store.range = null
    return
  }
  store.filter.budgetId = b.id
  // Budgets count expenses only; any other type would list nothing.
  store.filter.kind = 'expense'
  store.allTime = false
  store.range = { from: b.periodStart, to: b.periodEnd }
}
function setBudget(e: Event): void {
  const v = (e.target as HTMLSelectElement).value
  applyBudget(v === '' ? null : Number(v))
  void store.load()
}

function setKind(k: TxnKind | 'all'): void {
  store.filter.kind = k
  store.filter.offset = 0
  void store.load()
}
function setCategory(e: Event): void {
  const v = (e.target as HTMLSelectElement).value
  store.filter.categoryId = v === '' ? undefined : v === 'null' ? null : Number(v)
  store.filter.offset = 0
  void store.load()
}
function toggleReview(): void {
  store.filter.needsReview = store.filter.needsReview ? undefined : true
  store.filter.offset = 0
  void store.load()
}
function page(delta: number): void {
  const limit = store.filter.limit ?? 100
  store.filter.offset = Math.max(0, (store.filter.offset ?? 0) + delta * limit)
  void store.load()
}

/** Name the counterparty column for what the filter shows: who was paid, who paid, or either. */
const payeeHeader = computed(() => {
  const k = store.filter.kind
  if (k === 'expense') return 'Paid to'
  if (k === 'income' || k === 'settlement') return 'Received from'
  return 'Payee'
})

const pageInfo = computed(() => {
  const limit = store.filter.limit ?? 100
  const from = (store.filter.offset ?? 0) + 1
  const to = Math.min(store.total, (store.filter.offset ?? 0) + limit)
  return store.total === 0 ? 'No transactions' : `${from}–${to} of ${store.total}`
})

type SavePayload = {
  create?: Parameters<typeof store.create>[0]
  patch?: Parameters<typeof store.update>[1]
  /** The user's share of a bill split with friends; null removes the split. */
  myShare?: number | null
  parts?: CategoryPart[]
  waiver?: { amountPaise: number; note: string | null }
}

async function onSave(payload: SavePayload): Promise<void> {
  if (saving.value) return
  saving.value = true
  try {
    await saveTxn(payload)
  } finally {
    saving.value = false
  }
}

async function saveTxn(payload: SavePayload): Promise<void> {
  const { myShare, parts, waiver } = payload
  if (payload.create) {
    const created = await guard(() => store.create(payload.create!), 'Could not add')
    if (created && myShare) await guard(() => store.setMyShare(created.id, myShare), 'Added, but the split was not saved')
    if (created && waiver?.amountPaise) await guard(() => store.setWaiver(created.id, waiver.amountPaise, waiver.note), 'Added, but the waiver was not saved')
    if (created && parts?.length) await guard(() => store.setCategorySplit(created.id, parts), 'Added, but the category split was not saved')
    if (created) {
      showAdd.value = false
      toast.info('Added')
    }
  } else if (payload.patch && editing.value) {
    const before = editing.value
    const ok = await guard(async () => {
      const resplit = myShare !== undefined
      // A new amount is checked against the old share, so drop the old split before changing both.
      // The waiver can't be more than the user's share, so it goes too while the amount or split changes.
      if (waiver && before.waivedPaise > 0 && (resplit || payload.patch!.amountPaise !== undefined)) await store.setWaiver(before.id, 0, null)
      if (resplit && payload.patch!.amountPaise !== undefined && before.mySharePaise != null) await store.setMyShare(before.id, null)
      let t = await store.update(before.id, payload.patch!)
      if (resplit) t = await store.setMyShare(before.id, myShare)
      if (waiver) t = await store.setWaiver(before.id, waiver.amountPaise, waiver.note)
      // Last: the parts must add up to the user's share, which the steps above may have changed.
      if (parts) t = await store.setCategorySplit(before.id, parts)
      return t
    }, 'Could not save')
    if (ok !== undefined) {
      editing.value = null
      toast.info('Saved')
      // A rule can only file a payee under one category.
      if (!parts?.length) offerRule(before, payload.patch.categoryId)
    }
  }
}

async function doDelete(): Promise<void> {
  if (!confirmDelete.value) return
  const id = confirmDelete.value.id
  const ok = await guard(() => store.remove(id), 'Could not delete')
  if (ok !== undefined) toast.info('Deleted permanently')
  confirmDelete.value = null
}

async function quickCategory(t: Transaction, e: Event): Promise<void> {
  const select = e.target as HTMLSelectElement
  if (select.value === 'new') {
    // Keep showing the current category until the new one exists.
    select.value = t.categoryId === null ? 'null' : String(t.categoryId)
    manageCategories.value = { assignTo: t }
    return
  }
  const id = select.value === 'null' ? null : Number(select.value)
  if (id !== null && categories.byId.get(id)?.needsNote && !t.note?.trim()) {
    // Ask what it was first; until then the row keeps its current category.
    select.value = t.categoryId === null ? 'null' : String(t.categoryId)
    describe.value = { txn: t, categoryId: id, note: '' }
    return
  }
  await setTxnCategory(t, id)
}

async function saveDescribed(): Promise<void> {
  if (!describe.value?.note.trim()) return
  const { txn, categoryId, note } = describe.value
  const ok = await guard(() => store.update(txn.id, { categoryId, note: note.trim(), needsReview: false }), 'Could not save')
  if (ok !== undefined) {
    describe.value = null
    toast.info(`Filed under ${categories.name(categoryId)}`)
  }
}

async function setTxnCategory(t: Transaction, categoryId: number | null): Promise<void> {
  const ok = await guard(() => store.update(t.id, { categoryId, needsReview: false }), 'Could not update')
  if (ok !== undefined) offerRule(t, categoryId)
}

async function onCategoryCreated(c: Category): Promise<void> {
  const t = manageCategories.value?.assignTo
  if (!t) return
  manageCategories.value = null
  await setTxnCategory(t, c.id)
}

async function savePayback(): Promise<void> {
  if (!payback.value?.name.trim()) return
  const { txn, name } = payback.value
  const ok = await guard(async () => {
    const friendId = await window.api.friends.ensure(name)
    return store.update(txn.id, { kind: 'settlement', friendId, needsReview: false })
  }, 'Could not save')
  if (ok !== undefined) {
    payback.value = null
    toast.info(`Marked as ${friends.name(ok.friendId)} paying you back`)
  }
}

/** Offer a rule when a bank transaction moves to a new category. UPI IDs are steadier than parsed names. */
function offerRule(t: Transaction, categoryId: number | null | undefined): void {
  if (categoryId == null || t.source === 'manual' || t.categoryId === categoryId) return
  // Each expense in a catch-all category needs its own description, so a rule would not help.
  if (categories.byId.get(categoryId)?.needsNote) return
  ruleField.value = t.vpa ? 'vpa' : 'payee'
  ruleOffer.value = { txn: t, categoryId }
}

async function createRuleFromOffer(): Promise<void> {
  if (!ruleOffer.value) return
  const { txn, categoryId } = ruleOffer.value
  const pattern = ruleField.value === 'vpa' && txn.vpa ? txn.vpa : txn.payee
  const ok = await guard(
    () => window.api.rules.create({ field: ruleField.value, match: 'contains', pattern, action: 'categorize', categoryId, priority: 100, enabled: true }),
    'Could not create rule'
  )
  if (ok) {
    const res = await guard(() => window.api.rules.applyAll())
    await Promise.all([store.load(), useBudgetsStore().load()])
    toast.info(`Rule created${res ? `, ${res.updated} transaction${res.updated === 1 ? '' : 's'} updated` : ''}`)
  }
  ruleOffer.value = null
}

const kindLabel: Record<TxnKind, string> = { expense: 'Expense', income: 'Income', transfer: 'Transfer', ignored: 'Ignored', settlement: 'Payback' }
const channelLabel: Record<Transaction['channel'], string> = {
  upi: 'UPI', card: 'Card', neft: 'NEFT', imps: 'IMPS', ach: 'Auto-debit', atm: 'ATM', cash: 'Cash', manual: 'Manual', other: 'Other'
}
</script>

<template>
  <div>
    <StickyHeader>
      <div class="row between">
        <h1 style="margin: 0">Transactions</h1>
        <div class="row">
          <div v-if="store.range" class="row">
            <strong>{{ rangeLabel }}</strong>
            <button class="sm" title="Browse by month instead" @click="month = selectedMonth">By month</button>
          </div>
          <MonthPicker v-else v-model="month" allow-all />
          <button class="primary" title="Add expense (⌘N)" @click="showAdd = true"><Icon name="plus" :size="15" :stroke="2.4" /> Add expense</button>
        </div>
      </div>

      <div class="card filter-card">
        <div class="row wrap">
          <label class="search">
            <Icon name="search" :size="15" />
            <input ref="searchInput" v-model="search" placeholder="Search payee, narration, note…" />
            <kbd>⌘F</kbd>
          </label>
          <select :value="store.filter.categoryId === undefined ? '' : String(store.filter.categoryId)" @change="setCategory">
            <option value="">All categories</option>
            <option value="null">Uncategorized</option>
            <option v-for="c in categories.items" :key="c.id" :value="String(c.id)">{{ c.icon }} {{ c.name }}</option>
          </select>
          <select v-if="budgets.statuses.length" :value="store.filter.budgetId === undefined ? '' : String(store.filter.budgetId)"
            :class="{ 'budget-on': store.filter.budgetId !== undefined }" title="Only the expenses a budget counts, over its current period" @change="setBudget">
            <option value="">All budgets</option>
            <option v-for="b in budgets.statuses" :key="b.id" :value="String(b.id)">{{ budgetLabel(b, categories.name) }}</option>
          </select>
          <button class="sm" title="Add or delete categories" @click="manageCategories = { assignTo: null }">Manage categories</button>
          <div class="row" style="gap: 4px">
            <button v-for="k in (['all', 'expense', 'income', 'settlement', 'transfer', 'ignored'] as const)" :key="k" class="sm"
              :class="{ primary: store.filter.kind === k }" @click="setKind(k)">
              {{ k === 'all' ? 'All' : kindLabel[k] }}
            </button>
          </div>
          <button class="sm" :class="{ primary: store.filter.needsReview }" @click="toggleReview">Needs review</button>
          <span class="spacer" />
          <div class="seg" role="group" aria-label="Order">
            <button class="sm" :class="{ on: store.filter.sort !== 'amount' }" title="Newest first" @click="setSort('date')"><Icon name="clock" :size="13" /> Newest</button>
            <button class="sm" :class="{ on: store.filter.sort === 'amount' }" title="Largest first" @click="setSort('amount')"><Icon name="bars" :size="13" /> Largest</button>
          </div>
          <span class="small muted">{{ pageInfo }}</span>
          <button class="sm" :disabled="!store.filter.offset" @click="page(-1)">‹</button>
          <button class="sm" :disabled="(store.filter.offset ?? 0) + (store.filter.limit ?? 100) >= store.total" @click="page(1)">›</button>
        </div>
      </div>
    </StickyHeader>

    <div v-if="dormantShown" class="callout dormant-note">
      <span class="callout-icon"><Icon name="clock" :size="16" /></span>
      <span class="small">
        <strong>{{ month && isDormantMonth(month) ? monthLabel(month) : 'Some of these' }}</strong>
        {{ month && isDormantMonth(month) ? 'is' : 'are' }} before tracking began on {{ startLabel }}. These transactions are kept but dormant: no total,
        budget or chart counts them.
      </span>
      <span class="spacer" />
      <RouterLink to="/settings" class="small">Change the start date →</RouterLink>
    </div>

    <div class="card" style="padding: 0">
      <table v-if="store.items.length">
        <thead>
          <tr>
            <th>Date</th>
            <th>{{ payeeHeader }}</th>
            <th>Category</th>
            <th>Via</th>
            <th class="num">Amount</th>
            <th v-if="store.filter.budgetId !== undefined" class="num running" title="Budget spending up to and including each transaction">Running total</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="t in store.items" :key="t.id" class="clickable" :class="{ dormant: isDormant(t.postedAt) }" :style="t.kind !== 'expense' ? 'opacity:.65' : ''" @click="editing = t">
            <td class="small muted" style="white-space: nowrap">{{ fmtDateTime(t.postedAt) }}</td>
            <td>
              <div style="font-weight: 500">{{ t.payee }}</div>
              <div v-if="t.note || t.vpa" class="small muted">{{ t.note || t.vpa }}</div>
              <span v-if="isDormant(t.postedAt)" class="chip" :title="`Before tracking began on ${startLabel}; not counted anywhere`">dormant</span>
              <span v-else-if="t.needsReview" class="chip" style="--chip: var(--warn)">needs review</span>
              <span v-if="needsDescription(t)" class="chip" style="--chip: var(--warn)" title="Open it and say what this was">what was it?</span>
              <span v-if="t.kind !== 'expense'" class="chip" style="margin-left: 4px">{{ kindLabel[t.kind] }}</span>
            </td>
            <td v-if="t.kind === 'income'" class="small muted" @click.stop>
              Income
              <button v-if="t.direction === 'credit'" class="ghost sm" title="A friend paying back their share of a bill" @click="payback = { txn: t, name: '' }">Friend paying back?</button>
            </td>
            <td v-else-if="t.kind === 'settlement'" class="small muted">From {{ friends.name(t.friendId) }}</td>
            <td v-else-if="t.categoryParts.length" title="Split across categories. Open to change it.">
              <div v-for="p in t.categoryParts" :key="p.categoryId" class="small row" style="gap: 6px">
                <span class="dot" :style="{ background: categories.color(p.categoryId) }" />{{ categories.icon(p.categoryId) }} {{ categories.name(p.categoryId) }}
                <span class="muted money">{{ formatINR(p.amountPaise) }}</span>
              </div>
            </td>
            <td v-else @click.stop>
              <select class="sm" :value="t.categoryId === null ? 'null' : String(t.categoryId)" :style="`border-color:${categories.color(t.categoryId)}55`" @change="quickCategory(t, $event)">
                <option value="null">Uncategorized</option>
                <option v-for="c in categories.items" :key="c.id" :value="String(c.id)">{{ c.icon }} {{ c.name }}</option>
                <option value="new">+ New category…</option>
              </select>
            </td>
            <td class="small muted" style="white-space: nowrap">{{ channelLabel[t.channel] }}<span v-if="t.source !== 'manual'"> · {{ t.source }}</span></td>
            <td class="num money" :class="t.direction === 'credit' ? 'ok-text' : ''">
              {{ t.direction === 'credit' ? '+' : '' }}{{ formatINR(t.amountPaise) }}
              <div v-if="t.mySharePaise != null && t.mySharePaise !== t.amountPaise" class="small muted" style="font-family: inherit" title="Split with friends; only your share counts as spending">
                your share {{ formatINR(t.mySharePaise) }}
              </div>
              <div
                v-if="t.waivedPaise > 0"
                class="small muted"
                style="font-family: inherit"
                :title="`${formatINR(t.waivedPaise)} waived${t.waiverNote ? ` (${t.waiverNote})` : ''}; only ${formatINR(t.spendPaise)} counts as spending`"
              >
                {{ formatINR(t.waivedPaise) }} waived · counts {{ formatINR(t.spendPaise) }}
              </div>
            </td>
            <td v-if="store.filter.budgetId !== undefined" class="num money running">
              <template v-if="t.budgetShare">
                <span :class="runningClass(t.budgetShare.runningPaise)" :title="`Budget spending up to and including this one`">{{ formatINR(t.budgetShare.runningPaise) }}</span>
                <div class="small muted" style="font-family: inherit" :title="`What this transaction adds to the budget`">+{{ formatINR(t.budgetShare.countedPaise) }}</div>
              </template>
            </td>
            <td @click.stop><button class="ghost sm danger" title="Delete permanently" @click="confirmDelete = t">✕</button></td>
          </tr>
        </tbody>
      </table>
      <div v-else-if="!store.loading" class="empty">
        No transactions match{{ store.range ? ` between ${rangeLabel}` : month ? ` in ${monthLabel(month)}` : '' }}. Add one with the button above, or set up Gmail sync in Settings.
      </div>
    </div>

    <Modal v-if="showAdd" title="Add expense" @close="showAdd = false">
      <TxnForm :saving="saving" @save="onSave" @cancel="showAdd = false" />
    </Modal>
    <Modal v-if="editing" title="Edit transaction" @close="editing = null">
      <TxnForm :existing="editing" :saving="saving" @save="onSave" @cancel="editing = null" />
    </Modal>
    <Modal v-if="manageCategories" :title="manageCategories.assignTo ? 'New category' : 'Manage categories'" @close="manageCategories = null">
      <CategoryManager :assigning="!!manageCategories.assignTo" @created="onCategoryCreated" @close="manageCategories = null" />
    </Modal>
    <Modal v-if="describe" :title="`What was it? (${categories.name(describe.categoryId)})`" @close="describe = null">
      <p>
        <strong>{{ formatINR(describe.txn.amountPaise) }}</strong> to {{ describe.txn.payee }} on {{ fmtDateTime(describe.txn.postedAt) }}
      </p>
      <form @submit.prevent="saveDescribed">
        <label class="field">
          Description
          <input v-model="describe.note" placeholder="e.g. Parking at the mall" autofocus />
        </label>
        <p class="small muted">
          {{ categories.name(describe.categoryId) }} needs a description, so you can tell later what this was and move it to a better category.
          It shows here in Transactions, not in the charts.
        </p>
        <div class="actions">
          <button type="button" @click="describe = null">Cancel</button>
          <button type="submit" class="primary" :disabled="!describe.note.trim()">Save</button>
        </div>
      </form>
    </Modal>
    <Modal v-if="payback" title="Friend paying you back?" @close="payback = null">
      <p>
        <strong>+{{ formatINR(payback.txn.amountPaise) }}</strong> from {{ payback.txn.payee }}
        <span v-if="payback.txn.vpa" class="muted">({{ payback.txn.vpa }})</span>
      </p>
      <form @submit.prevent="savePayback">
        <label class="field">
          Which friend?
          <input v-model="payback.name" list="payback-friends" placeholder="e.g. Arun" autofocus />
        </label>
        <datalist id="payback-friends">
          <option v-for="f in friends.items" :key="f.id" :value="f.name" />
        </datalist>
        <div v-if="!paybackFriend && friends.owing.length" class="row wrap" style="gap: 6px; margin-top: 8px">
          <span class="small muted">Owes you:</span>
          <button v-for="f in friends.owing" :key="f.id" type="button" class="sm" @click="payback.name = f.name">{{ f.name }} · {{ formatINR(f.balancePaise) }}</button>
        </div>
        <p v-else-if="paybackFriend" class="small muted">
          {{ paybackFriend.balancePaise > 0 ? `${paybackFriend.name} owes you ${formatINR(paybackFriend.balancePaise)}.` : `${paybackFriend.name} doesn't owe you anything right now.` }}
        </p>
        <p class="small muted">
          It won't count as income.<span v-if="payback.txn.vpa"> Future payments from this UPI ID are suggested as their paybacks while they owe you.</span>
        </p>
        <div class="actions">
          <button type="button" @click="payback = null">Cancel</button>
          <button type="submit" class="primary" :disabled="!payback.name.trim()">Mark as payback</button>
        </div>
      </form>
    </Modal>
    <Modal v-if="ruleOffer" title="Always categorize like this?" @close="ruleOffer = null">
      <p>
        Create a rule so future payments to <strong>{{ ruleOffer.txn.payee }}</strong> are filed under
        <strong>{{ categories.icon(ruleOffer.categoryId) }} {{ categories.name(ruleOffer.categoryId) }}</strong>?
      </p>
      <div class="row" style="gap: 14px; margin: 10px 0">
        <label class="row" style="gap: 6px"><input v-model="ruleField" type="radio" value="payee" /> Match payee name “{{ ruleOffer.txn.payee }}”</label>
        <label v-if="ruleOffer.txn.vpa" class="row" style="gap: 6px"><input v-model="ruleField" type="radio" value="vpa" /> Match UPI ID “{{ ruleOffer.txn.vpa }}”</label>
      </div>
      <p class="small muted">Existing transactions that match will be recategorized too. You can edit or delete the rule later under Rules.</p>
      <div class="actions">
        <button @click="ruleOffer = null">Just this one</button>
        <button class="primary" @click="createRuleFromOffer">Create rule</button>
      </div>
    </Modal>
    <Modal v-if="confirmDelete" title="Delete permanently?" @close="confirmDelete = null">
      <p>
        <strong>{{ confirmDelete.payee }}</strong> · {{ formatINR(confirmDelete.amountPaise) }} on {{ fmtDateTime(confirmDelete.postedAt) }}
      </p>
      <p class="small muted">
        This removes the record and overwrites its storage. Only an anonymous hash is kept so a future sync won't re-import it.
        This cannot be undone.
      </p>
      <div class="actions">
        <button @click="confirmDelete = null">Cancel</button>
        <button class="danger" @click="doDelete">Delete permanently</button>
      </div>
    </Modal>
  </div>
</template>

<style scoped>
.budget-on { border-color: var(--accent); color: var(--accent); }
.running { white-space: nowrap; }
.dormant-note { --tone: var(--fg-muted); }
.search { position: relative; display: flex; align-items: center; width: 280px; color: var(--fg-faint); }
.search > svg { position: absolute; left: 11px; pointer-events: none; }
.search > input { width: 100%; padding-left: 33px; padding-right: 44px; }
.search > kbd { position: absolute; right: 8px; pointer-events: none; }
.search:focus-within { color: var(--accent); }
.search:focus-within > kbd { opacity: 0; }
tr.dormant td { opacity: 0.5; }
tr.dormant:hover td { opacity: 0.8; }
</style>
