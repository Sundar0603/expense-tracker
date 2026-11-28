import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import dayjs from 'dayjs'
import { closeDatabase, openDatabase } from '../src/main/core-db'
import { insertTransaction, listTransactions } from '../src/main/db/repo/transactions'
import { setSetting } from '../src/main/db/repo/settings'
import { categoryDetail, categoryTrends } from '../src/main/db/repo/category-trends'
import { monthlyAverage } from '../src/shared/averages'
import type { NewTransaction } from '../src/shared/types'

describe('monthly average', () => {
  it('averages finished months, counting empty ones', () => {
    const months = [
      { month: '2026-01', totalPaise: 200000 },
      { month: '2026-02', totalPaise: 200000 },
      { month: '2026-03', totalPaise: 500000 },
      { month: '2026-04', totalPaise: 10000 }
    ]
    // April is in progress, so it stays out: (2,000 + 2,000 + 5,000) / 3 = 3,000.
    expect(monthlyAverage(months, '2026-04')).toEqual({ averagePaise: 300000, months: ['2026-01', '2026-02', '2026-03'], partial: false })
    expect(monthlyAverage([{ month: '2026-01', totalPaise: 0 }, { month: '2026-02', totalPaise: 300000 }, { month: '2026-03', totalPaise: 1 }], '2026-03').averagePaise).toBe(150000)
  })
  it('uses the month in progress while it is the only one', () => {
    expect(monthlyAverage([{ month: '2026-04', totalPaise: 12345 }], '2026-04')).toEqual({ averagePaise: 12345, months: ['2026-04'], partial: true })
    expect(monthlyAverage([], '2026-04')).toEqual({ averagePaise: 0, months: [], partial: false })
  })
})

let dir: string
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'et-trends-test-'))
  openDatabase(join(dir, 'test.sqlite'))
})
afterAll(() => {
  closeDatabase()
  rmSync(dir, { recursive: true, force: true })
})

let seq = 0
function add(t: Partial<NewTransaction> & Pick<NewTransaction, 'amountPaise' | 'postedAt'>): void {
  const out = insertTransaction({ accountId: 1, payee: 'Shop', direction: 'debit', channel: 'upi', source: 'email', narration: `n${++seq}`, refNo: `T${seq}`, kind: 'expense', categoryId: 1, ...t })
  if (out.status !== 'inserted') throw new Error(out.status)
}
const month = (ago: number): string => dayjs().subtract(ago, 'month').format('YYYY-MM')

describe('category trends', () => {
  beforeAll(() => {
    setSetting('tracking_start', `${month(3)}-01`)
    add({ amountPaise: 999999, postedAt: `${month(4)}-15T10:00:00` }) // dormant: before tracking began
    add({ amountPaise: 200000, postedAt: `${month(3)}-10T10:00:00`, payee: 'Big Bazaar' })
    add({ amountPaise: 150000, postedAt: `${month(2)}-10T10:00:00`, payee: 'Cafe' })
    add({ amountPaise: 50000, postedAt: `${month(2)}-20T10:00:00`, payee: 'cafe' })
    add({ amountPaise: 500000, postedAt: `${month(1)}-05T10:00:00`, payee: 'Big Bazaar' })
    add({ amountPaise: 10000, postedAt: `${month(0)}-01T10:00:00`, payee: 'Cafe' })
    add({ amountPaise: 70000, postedAt: `${month(1)}-05T11:00:00`, categoryId: 2, payee: 'Other shop' })
  })

  it('totals each category since tracking began and averages finished months', () => {
    const t = categoryTrends()
    expect(t.firstMonth).toBe(month(3))
    expect(t.categories.map((c) => c.categoryId)).toEqual([1, 2])
    expect(t.allPaise).toBe(t.categories.reduce((n, c) => n + c.totalPaise, 0) + t.uncategorizedPaise)
    const food = t.categories[0]!
    expect(food.months.map((m) => m.totalPaise)).toEqual([200000, 200000, 500000, 10000])
    expect(food.totalPaise).toBe(910000)
    expect(food.currentPaise).toBe(10000)
    expect(food.averagePaise).toBe(300000)
    expect(food.averageMonths).toEqual([month(3), month(2), month(1)])
    expect(food.averageIsPartial).toBe(false)
    // A category with spending in one month still averages over every finished month.
    expect(t.categories[1]!.averagePaise).toBe(Math.round(70000 / 3))
  })

  it('details one category: share, biggest payment, payees, recent', () => {
    const d = categoryDetail(1)
    expect(d.sharePct).toBe(Math.round((910000 / 980000) * 100))
    expect(d.biggest?.amountPaise).toBe(500000)
    expect(d.topPayees[0]).toEqual({ payee: 'Big Bazaar', totalPaise: 700000, count: 2 })
    expect(d.topPayees[1]!.count).toBe(3) // "Cafe" and "cafe" are one payee
    expect(d.recent[0]!.amountPaise).toBe(10000)
    expect(d.recent.length).toBe(5)
  })

  it('lists a category largest first when asked', () => {
    const list = listTransactions({ categoryId: 1, sort: 'amount', from: `${month(3)}-01` })
    expect(list.map((t) => t.amountPaise)).toEqual([500000, 200000, 150000, 50000, 10000])
  })
})
