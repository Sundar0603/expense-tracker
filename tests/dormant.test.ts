import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeDatabase, openDatabase } from '../src/main/core-db'
import { insertTransaction } from '../src/main/db/repo/transactions'
import { setSetting, getSetting } from '../src/main/db/repo/settings'
import { dashboardStats } from '../src/main/db/repo/stats'
import { insightsData } from '../src/main/db/repo/insights'
import { pinTrackingStart } from '../src/main/core/tracking-start'
import type { NewTransaction } from '../src/shared/types'

let dir: string
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'et-dormant-test-'))
  openDatabase(join(dir, 'test.sqlite'))
})
afterAll(() => {
  closeDatabase()
  rmSync(dir, { recursive: true, force: true })
})

let seq = 0
function add(t: Partial<NewTransaction> & Pick<NewTransaction, 'amountPaise' | 'postedAt'>): void {
  const out = insertTransaction({ accountId: 1, payee: `P${++seq}`, direction: 'debit', channel: 'upi', source: 'email', narration: `n${seq}`, refNo: `D${seq}`, kind: 'expense', ...t })
  if (out.status !== 'inserted') throw new Error(out.status)
}

describe('transactions before the tracking start', () => {
  beforeAll(() => {
    // October: half-reviewed history. November: tracked properly.
    add({ amountPaise: 500000, postedAt: '2025-10-12T12:00:00', categoryId: 1 })
    add({ amountPaise: 70000, postedAt: '2025-10-20T12:00:00', categoryId: null, needsReview: true })
    add({ amountPaise: 900000, postedAt: '2025-10-25T12:00:00', kind: 'income', direction: 'credit' })
    add({ amountPaise: 20000, postedAt: '2025-11-03T09:00:00', categoryId: 1 })
    add({ amountPaise: 15000, postedAt: '2025-11-04T09:00:00', categoryId: null, needsReview: true })
  })

  it('all count while no start is saved', () => {
    expect(dashboardStats('2025-10').monthTotalPaise).toBe(500000)
    expect(dashboardStats('2025-11').needsReviewElsewhereCount).toBe(1)
  })

  it('are dormant once the start is after them: kept, but counted nowhere', () => {
    setSetting('tracking_start', '2025-11-01')
    const oct = dashboardStats('2025-10')
    expect(oct.monthTotalPaise).toBe(0)
    expect(oct.uncategorized).toEqual({ count: 0, totalPaise: 0 })
    expect(insightsData('2025-10').incomePaise).toBe(0)

    const nov = dashboardStats('2025-11')
    expect(nov.monthTotalPaise).toBe(20000)
    expect(nov.prevMonthTotalPaise).toBe(0)
    expect(nov.needsReviewCount).toBe(1)
    expect(nov.needsReviewElsewhereCount).toBe(0)
    expect(nov.monthly).toEqual([{ month: '2025-11', totalPaise: 20000 }])

    const ins = insightsData('2025-11')
    expect(ins.previousSamePointPaise).toBe(0)
    expect(ins.previousUncategorized).toEqual({ count: 0, totalPaise: 0 })
    expect(ins.comparison.every((c) => c.previousPaise === 0)).toBe(true)
  })

  it('come back when the start moves earlier', () => {
    setSetting('tracking_start', '2025-10-01')
    expect(dashboardStats('2025-10').monthTotalPaise).toBe(500000)
    expect(dashboardStats('2025-11').needsReviewElsewhereCount).toBe(1)
  })

  it('count tracked days only when tracking began mid-month', () => {
    setSetting('tracking_start', '2025-11-04')
    expect(insightsData('2025-11').daysElapsed).toBe(27)
    expect(insightsData('2025-11').spentPaise).toBe(0)
  })

  it('pinning keeps a saved start and saves one when missing', () => {
    pinTrackingStart()
    expect(getSetting('tracking_start')).toBe('2025-11-04')
  })
})
