import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import dayjs from 'dayjs'
import Database from 'better-sqlite3'
import { closeDatabase, openDatabase } from '../src/main/core-db'
import { insertTransaction, listTransactions } from '../src/main/db/repo/transactions'
import { setCategorySplit } from '../src/main/db/repo/category-parts'
import { budgetStatuses, createBudget, getBudget, listBudgets, updateBudget } from '../src/main/db/repo/budgets'
import { createCategory, deleteCategory } from '../src/main/db/repo/categories'
import { budgetLabel } from '../src/shared/budgets'
import { MIGRATIONS, migrate } from '../src/main/db/schema'
import type { NewTransaction, Transaction } from '../src/shared/types'

let dir: string
// Starter categories, in seed order.
const FOOD = 1
const GROCERIES = 2
const TRAVEL = 3

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'et-budget-groups-'))
  openDatabase(join(dir, 'test.sqlite'))
})
afterAll(() => {
  closeDatabase()
  rmSync(dir, { recursive: true, force: true })
})

let seq = 0
function add(t: Partial<NewTransaction> & Pick<NewTransaction, 'amountPaise' | 'payee'>): Transaction {
  const out = insertTransaction({ accountId: 1, postedAt: '2026-11-03T12:00:00', direction: 'debit', channel: 'upi', source: 'email', narration: `b${++seq}`, refNo: `B${seq}`, kind: 'expense', categoryId: FOOD, ...t })
  if (out.status !== 'inserted') throw new Error(out.status)
  return out.txn
}
const statusOf = (id: number) => budgetStatuses(dayjs('2026-11-09')).find((b) => b.id === id)!
const base = { period: 'monthly' as const, weekStart: 1, warnPct: 80 }

describe('budgets over several categories', () => {
  let eating: number

  it('adds up spending across all its categories', () => {
    add({ amountPaise: 30000, payee: 'Cafe', categoryId: FOOD })
    add({ amountPaise: 50000, payee: 'Store', categoryId: GROCERIES })
    add({ amountPaise: 90000, payee: 'Cab', categoryId: TRAVEL })
    const b = createBudget({ ...base, scope: 'category', categoryIds: [FOOD, GROCERIES], name: '  Eating ', limitPaise: 100000 })
    eating = b.id
    expect(b.categoryIds).toEqual([FOOD, GROCERIES])
    expect(b.name).toBe('Eating')
    expect(statusOf(eating).spentPaise).toBe(80000)
    expect(statusOf(eating).state).toBe('warn')
  })

  it('counts an expense split across two of its categories once, in full', () => {
    const t = add({ amountPaise: 20000, payee: 'Mall', categoryId: FOOD })
    setCategorySplit(t.id, [{ categoryId: FOOD, amountPaise: 12000 }, { categoryId: GROCERIES, amountPaise: 8000 }])
    expect(statusOf(eating).spentPaise).toBe(100000)
  })

  it('lists exactly the transactions a budget adds up, newest first', () => {
    const p = statusOf(eating)
    const rows = listTransactions({ budgetId: eating, from: p.periodStart, to: p.periodEnd })
    expect(rows.map((t) => t.payee)).toEqual(['Mall', 'Store', 'Cafe'])
    expect(rows.reduce((n, t) => n + t.spendPaise, 0)).toBe(p.spentPaise)
    // Newest first, so the top running total is the budget's; each step down drops what that row added.
    expect(rows.map((t) => t.budgetShare)).toEqual([
      { countedPaise: 20000, runningPaise: 100000 },
      { countedPaise: 50000, runningPaise: 80000 },
      { countedPaise: 30000, runningPaise: 30000 }
    ])
    // A page further down still carries the total from every older row.
    expect(listTransactions({ budgetId: eating, from: p.periodStart, to: p.periodEnd, limit: 1, offset: 1 })[0]!.budgetShare!.runningPaise).toBe(80000)
    const overall = createBudget({ ...base, scope: 'overall', categoryIds: [], name: null, limitPaise: 500000 })
    expect(listTransactions({ budgetId: overall.id, from: p.periodStart, to: p.periodEnd }).map((t) => t.payee)).toContain('Cab')
  })

  it('needs at least one category that exists', () => {
    expect(() => createBudget({ ...base, scope: 'category', categoryIds: [], name: null, limitPaise: 100 })).toThrow('at least one')
    expect(() => createBudget({ ...base, scope: 'category', categoryIds: [9999], name: null, limitPaise: 100 })).toThrow('no longer exists')
    // Listed twice counts once.
    expect(createBudget({ ...base, scope: 'category', categoryIds: [TRAVEL, TRAVEL], name: null, limitPaise: 100 }).categoryIds).toEqual([TRAVEL])
  })

  it('can change its categories and name', () => {
    const b = updateBudget(eating, { categoryIds: [GROCERIES, TRAVEL], name: '' })
    expect(b.categoryIds).toEqual([GROCERIES, TRAVEL])
    expect(b.name).toBeNull()
    expect(statusOf(eating).spentPaise).toBe(50000 + 8000 + 90000)
    // An overall budget keeps no categories or name.
    const all = updateBudget(eating, { scope: 'overall' })
    expect(all.categoryIds).toEqual([])
    updateBudget(eating, { scope: 'category', categoryIds: [GROCERIES, TRAVEL] })
  })

  it('is labelled by its name, else its categories', () => {
    const name = (id: number): string => ({ [FOOD]: 'Food', [GROCERIES]: 'Groceries' })[id] ?? '?'
    expect(budgetLabel({ scope: 'category', name: 'Eating', categoryIds: [FOOD, GROCERIES] }, name)).toBe('Eating')
    expect(budgetLabel({ scope: 'category', name: null, categoryIds: [FOOD, GROCERIES] }, name)).toBe('Food + Groceries')
    expect(budgetLabel({ scope: 'overall', name: null, categoryIds: [] }, name)).toBe('All spending')
  })

  it('drops a deleted category, and a budget left with none', () => {
    const extra = createCategory({ name: 'Snacks', icon: '🍿', color: '#999999', sortOrder: 99 })
    const solo = createBudget({ ...base, scope: 'category', categoryIds: [extra.id], name: null, limitPaise: 100 })
    const pair = createBudget({ ...base, scope: 'category', categoryIds: [extra.id, FOOD], name: null, limitPaise: 100 })
    deleteCategory(extra.id)
    expect(listBudgets().some((b) => b.id === solo.id)).toBe(false)
    expect(getBudget(pair.id).categoryIds).toEqual([FOOD])
  })
})

describe('migration from one category per budget', () => {
  it('moves the old category into the new list', () => {
    const db = new Database(join(dir, 'old.sqlite'))
    db.pragma('foreign_keys = ON')
    // A database as it was at v6, with an old-style category budget.
    for (const sql of MIGRATIONS.slice(0, 6)) db.exec(sql)
    db.pragma('user_version = 6')
    db.prepare("INSERT INTO categories (id, name) VALUES (3, 'Travel')").run()
    db.prepare("INSERT INTO budgets (scope, category_id, period, week_start, limit_paise, warn_pct) VALUES ('category', 3, 'monthly', 1, 5000, 80)").run()
    db.prepare("INSERT INTO budgets (scope, category_id, period, week_start, limit_paise, warn_pct) VALUES ('overall', NULL, 'monthly', 1, 9000, 80)").run()
    // Saved with no category: tracks nothing, so the migration drops it.
    db.prepare("INSERT INTO budgets (scope, category_id, period, week_start, limit_paise, warn_pct) VALUES ('category', NULL, 'monthly', 1, 7000, 80)").run()
    migrate(db)
    expect(db.prepare('SELECT budget_id, category_id FROM budget_categories').all()).toEqual([{ budget_id: 1, category_id: 3 }])
    expect(db.prepare('SELECT id, scope FROM budgets ORDER BY id').all()).toEqual([{ id: 1, scope: 'category' }, { id: 2, scope: 'overall' }])
    expect(db.prepare('SELECT COUNT(*) AS n FROM budgets WHERE category_id IS NOT NULL').get()).toEqual({ n: 0 })
    db.close()
  })
})
