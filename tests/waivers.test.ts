import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeDatabase, openDatabase } from '../src/main/core-db'
import { insertTransaction, setWaiver, updateTransaction } from '../src/main/db/repo/transactions'
import { setSplit } from '../src/main/db/repo/friends'
import { setCategorySplit } from '../src/main/db/repo/category-parts'
import { dashboardStats } from '../src/main/db/repo/stats'
import type { NewTransaction, Transaction } from '../src/shared/types'

let dir: string

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'et-waiver-test-'))
  openDatabase(join(dir, 'test.sqlite'))
})
afterAll(() => {
  closeDatabase()
  rmSync(dir, { recursive: true, force: true })
})

let seq = 0
function add(t: Partial<NewTransaction> & Pick<NewTransaction, 'amountPaise' | 'direction' | 'payee'>): Transaction {
  const out = insertTransaction({ accountId: 1, postedAt: '2026-08-10T20:00:00', channel: 'upi', source: 'email', narration: `w${++seq}`, refNo: `W${seq}`, categoryId: 1, ...t })
  if (out.status !== 'inserted') throw new Error(out.status)
  return out.txn
}
const monthTotal = (): number => dashboardStats('2026-08').monthTotalPaise

describe('waivers', () => {
  let bill: Transaction

  it('takes the waived amount off spending totals and keeps the bank amount', () => {
    bill = add({ amountPaise: 157000, direction: 'debit', payee: 'iff6' })
    expect(monthTotal()).toBe(157000)
    const t = setWaiver(bill.id, 50000, '  Cashback ')
    expect(t.amountPaise).toBe(157000)
    expect(t.waivedPaise).toBe(50000)
    expect(t.waiverNote).toBe('Cashback')
    expect(t.spendPaise).toBe(107000)
    expect(monthTotal()).toBe(107000)
  })

  it('can waive all of it, but no more', () => {
    expect(setWaiver(bill.id, 157000, null).spendPaise).toBe(0)
    expect(monthTotal()).toBe(0)
    expect(() => setWaiver(bill.id, 157001, null)).toThrow('at most')
    expect(() => setWaiver(bill.id, -1, null)).toThrow('zero or more')
  })

  it('removes the waiver with 0', () => {
    const t = setWaiver(bill.id, 0, null)
    expect(t.waivedPaise).toBe(0)
    expect(t.waiverNote).toBeNull()
    expect(monthTotal()).toBe(157000)
  })

  it('comes off the user share of a split bill', () => {
    const dinner = add({ amountPaise: 400000, direction: 'debit', payee: 'Dinner' })
    setSplit(dinner.id, [{ friendName: 'Arun', amountPaise: 200000 }])
    expect(() => setWaiver(dinner.id, 200001, null)).toThrow('your share')
    expect(setWaiver(dinner.id, 50000, null).spendPaise).toBe(150000)
    // A bigger friends' share would leave less than what was waived.
    expect(() => setSplit(dinner.id, [{ friendName: 'Arun', amountPaise: 380000 }])).toThrow('less than the amount waived')
  })

  it('only applies to expenses the user paid', () => {
    const refund = add({ amountPaise: 10000, direction: 'credit', payee: 'Refund' })
    expect(() => setWaiver(refund.id, 100, null)).toThrow('Only expenses')
  })

  it('goes when the transaction stops being an expense', () => {
    const t = add({ amountPaise: 30000, direction: 'debit', payee: 'Cab' })
    setWaiver(t.id, 10000, 'Office paid')
    const u = updateTransaction(t.id, { kind: 'transfer' })
    expect(u.waivedPaise).toBe(0)
    expect(u.waiverNote).toBeNull()
  })

  it('stops a manual amount dropping below the waiver', () => {
    const t = add({ amountPaise: 50000, direction: 'debit', payee: 'Tea', source: 'manual' })
    setWaiver(t.id, 30000, null)
    expect(() => updateTransaction(t.id, { amountPaise: 20000 })).toThrow('more than the new amount')
    expect(updateTransaction(t.id, { amountPaise: 40000 }).spendPaise).toBe(10000)
  })

  it('category parts add up to what is left after the waiver', () => {
    const t = add({ amountPaise: 100000, direction: 'debit', payee: 'Mall' })
    setWaiver(t.id, 20000, null)
    expect(() => setCategorySplit(t.id, [{ categoryId: 1, amountPaise: 60000 }, { categoryId: 2, amountPaise: 40000 }])).toThrow('add up to')
    expect(setCategorySplit(t.id, [{ categoryId: 1, amountPaise: 50000 }, { categoryId: 2, amountPaise: 30000 }]).categoryParts).toHaveLength(2)
    // Changing the waiver breaks the parts, so they go and the main category stays.
    const u = setWaiver(t.id, 10000, null)
    expect(u.categoryParts).toHaveLength(0)
    expect(u.categoryId).toBe(1)
  })
})
