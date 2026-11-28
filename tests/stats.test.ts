import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import dayjs from 'dayjs'
import { closeDatabase, openDatabase } from '../src/main/core-db'
import { insertTransaction, updateTransaction } from '../src/main/db/repo/transactions'
import { dashboardStats } from '../src/main/db/repo/stats'
import { insightsData } from '../src/main/db/repo/insights'
import { budgetStatuses, createBudget } from '../src/main/db/repo/budgets'
import type { NewTransaction, Transaction } from '../src/shared/types'

let dir: string

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'et-stats-test-'))
  openDatabase(join(dir, 'test.sqlite'))
})
afterAll(() => {
  closeDatabase()
  rmSync(dir, { recursive: true, force: true })
})

let seq = 0
function add(t: Partial<NewTransaction> & Pick<NewTransaction, 'amountPaise' | 'payee'>): Transaction {
  const out = insertTransaction({ accountId: 1, postedAt: '2026-09-10T20:00:00', direction: 'debit', channel: 'upi', source: 'email', narration: `n${++seq}`, refNo: `S${seq}`, kind: 'expense', ...t })
  if (out.status !== 'inserted') throw new Error(out.status)
  return out.txn
}

describe('uncategorized expenses', () => {
  let pending: Transaction

  it('stay out of dashboard and insights figures', () => {
    add({ amountPaise: 40000, payee: 'Reviewed Cafe', categoryId: 1 })
    pending = add({ amountPaise: 99000, payee: 'Unknown Merchant', categoryId: null })
    expect(pending.categoryId).toBeNull()

    const stats = dashboardStats('2026-09')
    expect(stats.monthTotalPaise).toBe(40000)
    expect(stats.byCategory.map((c) => c.categoryId)).toEqual([1])
    expect(stats.topPayees.map((p) => p.payee)).toEqual(['Reviewed Cafe'])
    expect(stats.daily.reduce((n, d) => n + d.totalPaise, 0)).toBe(40000)
    expect(stats.uncategorized).toEqual({ count: 1, totalPaise: 99000 })

    const ins = insightsData('2026-09')
    expect(ins.comparison.map((c) => c.categoryId)).toEqual([1])
    expect(ins.largest.map((l) => l.payee)).toEqual(['Reviewed Cafe'])
    expect(ins.expenseCount).toBe(1)
    expect(ins.monthTotals).toEqual([{ month: '2026-09', totalPaise: 40000 }])
    expect(ins.uncategorized).toEqual({ count: 1, totalPaise: 99000 })
  })

  it('count once they get a category', () => {
    updateTransaction(pending.id, { categoryId: 2 })
    expect(dashboardStats('2026-09').monthTotalPaise).toBe(139000)
    expect(dashboardStats('2026-09').uncategorized).toEqual({ count: 0, totalPaise: 0 })
  })

  it('stay out of the overall budget', () => {
    add({ amountPaise: 55000, payee: 'Another Unknown', categoryId: null, postedAt: '2026-10-08T09:00:00' })
    add({ amountPaise: 20000, payee: 'Reviewed Store', categoryId: 1, postedAt: '2026-10-08T10:00:00' })
    createBudget({ scope: 'overall', categoryIds: [], name: null, period: 'monthly', weekStart: 1, limitPaise: 100000, warnPct: 80 })
    const [s] = budgetStatuses(dayjs('2026-10-10'))
    expect(s?.spentPaise).toBe(20000)
  })
})

describe('needs review count', () => {
  it('counts the month shown, and the other months apart', () => {
    // Earlier tests may have left rows for review; count from where they leave off.
    const before = dashboardStats('2026-12')
    const base = before.needsReviewCount + before.needsReviewElsewhereCount
    add({ amountPaise: 100, payee: 'Dec one', needsReview: true, postedAt: '2026-12-02T10:00:00' })
    add({ amountPaise: 100, payee: 'Dec two', needsReview: true, postedAt: '2026-12-31T23:59:00' })
    add({ amountPaise: 100, payee: 'Jan one', needsReview: true, postedAt: '2027-01-01T00:00:00' })
    const reviewed = add({ amountPaise: 100, payee: 'Dec done', needsReview: true, postedAt: '2026-12-05T10:00:00' })
    updateTransaction(reviewed.id, { needsReview: false })

    const dec = dashboardStats('2026-12')
    expect(dec.needsReviewCount).toBe(before.needsReviewCount + 2)
    expect(dec.needsReviewCount + dec.needsReviewElsewhereCount).toBe(base + 3)
    // A month with nothing to review shows 0, whatever is waiting elsewhere.
    expect(dashboardStats('2027-03').needsReviewCount).toBe(0)
    expect(dashboardStats('2027-03').needsReviewElsewhereCount).toBe(base + 3)
  })
})

describe('insights payment shape', () => {
  it('sorts payments by size and everyday ones by time of day', () => {
    // A past month with nothing else in it.
    add({ amountPaise: 5000, payee: 'Tea Stall', categoryId: 1, postedAt: '2025-03-03T08:30:00' })
    add({ amountPaise: 8000, payee: 'tea stall', categoryId: 1, postedAt: '2025-03-04T23:15:00' })
    add({ amountPaise: 30000, payee: 'Dinner', categoryId: 1, postedAt: '2025-03-05T02:00:00' })
    add({ amountPaise: 120000, payee: 'Shoes', categoryId: 2, postedAt: '2025-03-06T13:00:00' })
    add({ amountPaise: 1500000, payee: 'Rent', categoryId: 2, postedAt: '2025-03-07T21:30:00' })
    add({ amountPaise: 70000, payee: 'Last month', categoryId: 1, postedAt: '2025-02-10T12:00:00' })
    add({ amountPaise: 99000, payee: 'Not counted', categoryId: null, postedAt: '2025-03-08T12:00:00' })

    const ins = insightsData('2025-03')
    expect(ins.spentPaise).toBe(1663000)
    expect(ins.sizeBands.map((b) => [b.count, b.totalPaise])).toEqual([[2, 13000], [1, 30000], [1, 120000], [1, 1500000]])
    expect(ins.bigCount).toBe(1)
    expect(ins.bigPaise).toBe(1500000)
    // Rent at 9:30pm is big, so it isn't in the late-night slot; 2am counts as late night.
    expect(ins.timeOfDay.map((t) => [t.slot, t.count, t.totalPaise])).toEqual([
      ['morning', 1, 5000],
      ['afternoon', 1, 120000],
      ['evening', 0, 0],
      ['late night', 2, 38000]
    ])
    expect(ins.regularPayees).toEqual([{ payee: expect.stringMatching(/tea stall/i), count: 2, totalPaise: 13000 }])
    // A past month compares with all of the month before.
    expect(ins.previousSamePointPaise).toBe(70000)
    expect(ins.previousCumulative).toHaveLength(28)
    expect(ins.previousCumulative[27]).toBe(70000)
    expect(ins.daysElapsed).toBe(31)
  })
})
