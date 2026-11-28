import dayjs from 'dayjs'
import { getDb } from '../connection'
import { toBudget, type BudgetRow } from '../mappers'
import { currentPeriod, safeToSpendTodayPaise } from '../../core/periods'
import type { Budget, BudgetStatus } from '@shared/types'
import { budgetState } from '@shared/budgets'

const COLS = 'id, scope, name, period, week_start, limit_paise, warn_pct'

/** The categories each budget covers, keyed by budget id. */
function categoryIdsByBudget(): Map<number, number[]> {
  const rows = getDb().prepare('SELECT budget_id, category_id FROM budget_categories ORDER BY rowid').all() as { budget_id: number; category_id: number }[]
  const out = new Map<number, number[]>()
  for (const r of rows) out.set(r.budget_id, [...(out.get(r.budget_id) ?? []), r.category_id])
  return out
}

export function listBudgets(): Budget[] {
  const rows = getDb().prepare(`SELECT ${COLS} FROM budgets ORDER BY scope DESC, id`).all() as BudgetRow[]
  const cats = categoryIdsByBudget()
  return rows.map((r) => toBudget(r, cats.get(r.id) ?? []))
}

export function getBudget(id: number): Budget {
  const row = getDb().prepare(`SELECT ${COLS} FROM budgets WHERE id = ?`).get(id) as BudgetRow | undefined
  if (!row) throw new Error(`Budget ${id} not found`)
  const ids = getDb().prepare('SELECT category_id FROM budget_categories WHERE budget_id = ? ORDER BY rowid').all(id) as { category_id: number }[]
  return toBudget(row, ids.map((r) => r.category_id))
}

/** A category budget needs one or more distinct, existing categories; an overall one has none. */
function checkedCategoryIds(b: Pick<Budget, 'scope' | 'categoryIds'>): number[] {
  if (b.scope === 'overall') return []
  const ids = [...new Set(b.categoryIds ?? [])]
  if (!ids.length) throw new Error('Pick at least one category')
  const known = new Set((getDb().prepare('SELECT id FROM categories').all() as { id: number }[]).map((c) => c.id))
  if (ids.some((id) => !known.has(id))) throw new Error('One of the categories no longer exists')
  return ids
}

function saveCategoryIds(budgetId: number, ids: number[]): void {
  const db = getDb()
  db.prepare('DELETE FROM budget_categories WHERE budget_id = ?').run(budgetId)
  const ins = db.prepare('INSERT INTO budget_categories (budget_id, category_id) VALUES (?, ?)')
  for (const id of ids) ins.run(budgetId, id)
}

export function createBudget(input: Omit<Budget, 'id'>): Budget {
  const ids = checkedCategoryIds(input)
  const db = getDb()
  const id = db.transaction(() => {
    const r = db
      .prepare(`INSERT INTO budgets (scope, name, period, week_start, limit_paise, warn_pct) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(input.scope, input.scope === 'category' ? input.name?.trim() || null : null, input.period, input.weekStart ?? 1, input.limitPaise, input.warnPct ?? 80)
    const id = Number(r.lastInsertRowid)
    saveCategoryIds(id, ids)
    return id
  })()
  return getBudget(id)
}

export function updateBudget(id: number, patch: Partial<Omit<Budget, 'id'>>): Budget {
  const next = { ...getBudget(id), ...patch }
  const ids = checkedCategoryIds(next)
  const db = getDb()
  db.transaction(() => {
    db.prepare(`UPDATE budgets SET scope = ?, name = ?, period = ?, week_start = ?, limit_paise = ?, warn_pct = ? WHERE id = ?`).run(
      next.scope,
      next.scope === 'category' ? next.name?.trim() || null : null,
      next.period,
      next.weekStart,
      next.limitPaise,
      next.warnPct,
      id
    )
    saveCategoryIds(id, ids)
  })()
  return getBudget(id)
}

export function deleteBudget(id: number): void {
  getDb().prepare('DELETE FROM budgets WHERE id = ?').run(id)
}

/** After a category is deleted: a category budget left with no categories has nothing to track. */
export function dropEmptyBudgets(): void {
  getDb().prepare(`DELETE FROM budgets WHERE scope = 'category' AND id NOT IN (SELECT budget_id FROM budget_categories)`).run()
}

export function budgetStatuses(today = dayjs()): BudgetStatus[] {
  const db = getDb()
  // Like every other figure: categorized expenses only, and a split expense counts each part in its category.
  const overall = db.prepare(`SELECT IFNULL(SUM(spend_paise), 0) AS s FROM expense_lines WHERE posted_at >= ? AND posted_at < ?`)
  // A budget over several categories adds them up. A split expense counts each part once, in its
  // own category, so one split across two of the budget's categories counts in full, not twice.
  const byCats = db.prepare(
    `SELECT IFNULL(SUM(spend_paise), 0) AS s FROM expense_lines
     WHERE category_id IN (SELECT category_id FROM budget_categories WHERE budget_id = ?) AND posted_at >= ? AND posted_at < ?`
  )
  return listBudgets().map((b) => {
    const p = currentPeriod(b.period, b.weekStart, today)
    const spent =
      b.scope === 'overall'
        ? (overall.get(p.start, p.end) as { s: number }).s
        : (byCats.get(b.id, p.start, p.end) as { s: number }).s
    const pct = Math.round((spent / b.limitPaise) * 100)
    const state = budgetState(spent, b)
    return {
      ...b,
      periodStart: p.start,
      periodEnd: p.end,
      spentPaise: spent,
      pct,
      state,
      daysLeft: p.daysLeft,
      safeToSpendTodayPaise: safeToSpendTodayPaise(b.limitPaise, spent, p)
    }
  })
}
