import { randomUUID } from 'node:crypto'
import { getDb } from '../connection'
import { toTransaction, type TxnRow } from '../mappers'
import { computeFingerprint, suppressionHash } from '../../core/fingerprint'
import { applyRules } from '../../core/rules'
import { listRules } from './rules'
import { getSetting } from './settings'
import { friendBalance, friendForVpa, learnVpa } from './friends'
import type { NewTransaction, Transaction, TransactionFilter, TransactionPatch } from '@shared/types'
import { formatINR } from '@shared/money'

const COLS = `id, account_id, posted_at, amount_paise, direction, payee, vpa, narration, ref_no, channel,
  source, fingerprint, category_id, note, kind, needs_review, email_uid, created_at, my_share_paise, friend_id,
  waived_paise, waiver_note, spend_paise`

function buildWhere(f: TransactionFilter): { sql: string; params: unknown[] } {
  const clauses: string[] = []
  const params: unknown[] = []
  if (f.from) {
    clauses.push('posted_at >= ?')
    params.push(f.from)
  }
  if (f.to) {
    clauses.push('posted_at < ?')
    params.push(f.to)
  }
  if (f.categoryId !== undefined) {
    if (f.categoryId === null) clauses.push('category_id IS NULL')
    else {
      // A split expense shows under each of its categories, as it does in the category totals.
      clauses.push('(category_id = ? OR id IN (SELECT txn_id FROM category_parts WHERE category_id = ?))')
      params.push(f.categoryId, f.categoryId)
    }
  }
  if (f.categorized) clauses.push('category_id IS NOT NULL')
  if (f.budgetId !== undefined) {
    // Exactly the lines budgetStatuses adds up: categorized expenses, and for a category budget only
    // those in its categories. A split expense is in when one of its parts is.
    clauses.push(
      `id IN (SELECT txn_id FROM expense_lines WHERE (SELECT scope FROM budgets WHERE id = ?) = 'overall'
         OR category_id IN (SELECT category_id FROM budget_categories WHERE budget_id = ?))`
    )
    params.push(f.budgetId, f.budgetId)
  }
  if (f.kind && f.kind !== 'all') {
    clauses.push('kind = ?')
    params.push(f.kind)
  }
  if (f.source) {
    clauses.push('source = ?')
    params.push(f.source)
  }
  if (f.needsReview !== undefined) {
    clauses.push('needs_review = ?')
    params.push(f.needsReview ? 1 : 0)
  }
  if (f.search && f.search.trim()) {
    const like = `%${f.search.trim()}%`
    clauses.push("(payee LIKE ? OR narration LIKE ? OR IFNULL(vpa, '') LIKE ? OR IFNULL(note, '') LIKE ?)")
    params.push(like, like, like, like)
  }
  return { sql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params }
}

export function listTransactions(f: TransactionFilter): Transaction[] {
  const { sql, params } = buildWhere(f)
  const limit = Math.min(f.limit ?? 200, 1000)
  const offset = f.offset ?? 0
  const rows = getDb()
    .prepare(`SELECT ${COLS} FROM transactions ${sql} ORDER BY ${f.sort === 'amount' ? 'spend_paise DESC, ' : ''}posted_at DESC, id DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as TxnRow[]
  const txns = withParts(rows.map(toTransaction))
  if (f.budgetId !== undefined) withBudgetShares(txns, f.budgetId, sql, params)
  return txns
}

/**
 * For a budget's list: what each transaction adds to the budget (a split expense only its parts in
 * the budget's categories) and the running total, oldest first, over every matching row, not just
 * this page, so the newest row's total is what the budget card shows.
 */
function withBudgetShares(txns: Transaction[], budgetId: number, where: string, params: unknown[]): void {
  if (!txns.length) return
  const rows = getDb()
    .prepare(
      `SELECT id, counted, running FROM (
         SELECT t.id, b.counted, SUM(b.counted) OVER (ORDER BY t.posted_at, t.id) AS running
         FROM transactions t JOIN (
           SELECT txn_id, SUM(spend_paise) AS counted FROM expense_lines
           WHERE (SELECT scope FROM budgets WHERE id = ?) = 'overall'
              OR category_id IN (SELECT category_id FROM budget_categories WHERE budget_id = ?)
           GROUP BY txn_id
         ) b ON b.txn_id = t.id
         ${where}
       ) WHERE id IN (${txns.map(() => '?').join(',')})`
    )
    .all(budgetId, budgetId, ...params, ...txns.map((t) => t.id)) as { id: number; counted: number; running: number }[]
  const byId = new Map(txns.map((t) => [t.id, t]))
  for (const r of rows) byId.get(r.id)!.budgetShare = { countedPaise: r.counted, runningPaise: r.running }
}

/** Fill in categoryParts for transactions split across categories. */
function withParts(txns: Transaction[]): Transaction[] {
  if (!txns.length) return txns
  const parts = getDb()
    .prepare(`SELECT txn_id, category_id, amount_paise FROM category_parts WHERE txn_id IN (${txns.map(() => '?').join(',')}) ORDER BY amount_paise DESC, id`)
    .all(...txns.map((t) => t.id)) as { txn_id: number; category_id: number; amount_paise: number }[]
  const byTxn = new Map(txns.map((t) => [t.id, t]))
  for (const p of parts) byTxn.get(p.txn_id)!.categoryParts.push({ categoryId: p.category_id, amountPaise: p.amount_paise })
  return txns
}

/**
 * Catch-all categories (needs_note, e.g. "Other") need a description of what the expense was, so
 * it can be recategorized later. Enforced on the user's own choices; a rule may still file an
 * expense there, and the Transactions page then asks for the description.
 */
export function requireNote(categoryIds: (number | null)[], note: string | null | undefined): void {
  if (note?.trim()) return
  const ids = categoryIds.filter((id): id is number => id !== null)
  if (!ids.length) return
  const row = getDb()
    .prepare(`SELECT name FROM categories WHERE needs_note = 1 AND id IN (${ids.map(() => '?').join(',')}) LIMIT 1`)
    .get(...ids) as { name: string } | undefined
  if (row) throw new Error(`Add a description of what this was. It is required for ${row.name}.`)
}

/**
 * Category parts must add up to what the user spent on an expense they paid. When a change breaks
 * that (new amount, new friends' shares, no longer an expense), the parts go and the transaction
 * keeps its main category.
 */
export function dropStaleParts(txnId: number): void {
  getDb()
    .prepare(
      `DELETE FROM category_parts WHERE txn_id = ? AND NOT EXISTS (
         SELECT 1 FROM transactions t WHERE t.id = ? AND t.kind = 'expense' AND t.direction = 'debit'
           AND t.spend_paise = (SELECT SUM(amount_paise) FROM category_parts WHERE txn_id = ?))`
    )
    .run(txnId, txnId, txnId)
}

export function countTransactions(f: TransactionFilter): number {
  const { sql, params } = buildWhere(f)
  const row = getDb().prepare(`SELECT COUNT(*) AS n FROM transactions ${sql}`).get(...params) as { n: number }
  return row.n
}

export function getTransaction(id: number): Transaction | null {
  const row = getDb().prepare(`SELECT ${COLS} FROM transactions WHERE id = ?`).get(id) as TxnRow | undefined
  return row ? withParts([toTransaction(row)])[0]! : null
}

export type InsertOutcome =
  | { status: 'inserted'; txn: Transaction }
  | { status: 'duplicate' }
  | { status: 'suppressed' }

/**
 * Insert a transaction, applying rules for category/kind unless the caller already decided.
 * Returns 'duplicate' if the fingerprint exists and 'suppressed' if the user deleted it earlier.
 */
export function insertTransaction(input: NewTransaction, opts: { fingerprint?: string } = {}): InsertOutcome {
  const db = getDb()
  const postedDate = input.postedAt.slice(0, 10)
  const narration = input.narration ?? ''
  const fingerprint =
    opts.fingerprint ??
    (input.source === 'manual'
      ? `manual:${randomUUID()}`
      : computeFingerprint({
          refNo: input.refNo,
          postedDate,
          amountPaise: input.amountPaise,
          direction: input.direction,
          narration
        }))

  const salt = getSetting('suppression_salt') ?? ''
  const suppressed = db
    .prepare('SELECT 1 FROM suppressed WHERE fingerprint_hash = ?')
    .get(suppressionHash(fingerprint, salt))
  if (suppressed) return { status: 'suppressed' }

  const exists = db.prepare('SELECT 1 FROM transactions WHERE fingerprint = ?').get(fingerprint)
  if (exists) return { status: 'duplicate' }

  let kind = input.kind
  let categoryId = input.categoryId
  if (kind === undefined || categoryId === undefined) {
    const outcome = applyRules(listRules(), { payee: input.payee, vpa: input.vpa ?? null, narration })
    if (input.direction === 'credit' && outcome.kind === 'expense') {
      kind = kind ?? 'income'
    } else {
      kind = kind ?? outcome.kind
    }
    categoryId = categoryId ?? outcome.categoryId
  }

  if (input.source === 'manual' && kind === 'expense') requireNote([categoryId ?? null], input.note)

  let friendId = input.friendId ?? null
  let needsReview = input.needsReview ?? false
  if (kind === 'settlement') {
    if (input.direction !== 'credit') throw new Error('Only money coming in can be a settlement')
    if (friendId === null) throw new Error('Pick the friend who paid you back')
  } else if (input.kind === undefined && kind === 'income' && input.vpa) {
    // Money from a UPI ID a friend has paid back from before, while they still owe the user:
    // most likely another payback. Suggest it and leave it for review.
    const f = friendForVpa(input.vpa)
    if (f !== null && friendBalance(f) > 0) {
      kind = 'settlement'
      friendId = f
      needsReview = true
    }
  }

  const result = db
    .prepare(
      `INSERT INTO transactions (account_id, posted_at, amount_paise, direction, payee, vpa, narration, ref_no,
         channel, source, fingerprint, category_id, note, kind, needs_review, email_uid, friend_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.accountId,
      input.postedAt,
      input.amountPaise,
      input.direction,
      input.payee,
      input.vpa ?? null,
      narration,
      input.refNo ?? null,
      input.channel,
      input.source,
      fingerprint,
      categoryId ?? null,
      input.note ?? null,
      kind,
      needsReview ? 1 : 0,
      input.emailUid ?? null,
      kind === 'settlement' ? friendId : null
    )
  return { status: 'inserted', txn: getTransaction(Number(result.lastInsertRowid))! }
}

export function updateTransaction(id: number, patch: TransactionPatch): Transaction {
  const sets: string[] = []
  const params: unknown[] = []
  const map: Record<Exclude<keyof TransactionPatch, 'friendId'>, string> = {
    postedAt: 'posted_at',
    amountPaise: 'amount_paise',
    payee: 'payee',
    categoryId: 'category_id',
    note: 'note',
    kind: 'kind',
    direction: 'direction',
    needsReview: 'needs_review',
    accountId: 'account_id'
  }
  for (const [k, col] of Object.entries(map) as [Exclude<keyof TransactionPatch, 'friendId'>, string][]) {
    if (patch[k] === undefined) continue
    sets.push(`${col} = ?`)
    const v = patch[k]
    params.push(typeof v === 'boolean' ? (v ? 1 : 0) : v)
  }
  const before = getTransaction(id)
  if (!before) throw new Error(`Transaction ${id} not found`)
  // A hand-picked category or type outranks rules from now on (the edit dialog always sends both,
  // so only an actual change counts).
  if ((patch.categoryId !== undefined && patch.categoryId !== before.categoryId) || (patch.kind !== undefined && patch.kind !== before.kind)) {
    sets.push('user_set = 1')
  }
  // A renamed payee must survive the launch-time repair that re-derives payees from alert text.
  if (patch.payee !== undefined && patch.payee !== before.payee) sets.push('payee_user_set = 1')

  const kind = patch.kind ?? before.kind
  const direction = patch.direction ?? before.direction
  if (kind === 'expense' && (patch.categoryId !== undefined || patch.note !== undefined || patch.kind !== undefined)) {
    const categoryId = patch.categoryId !== undefined ? patch.categoryId : before.categoryId
    // Parts survive only when the category stays the same (see below).
    const parts = categoryId === before.categoryId ? before.categoryParts.map((p) => p.categoryId) : []
    requireNote([categoryId, ...parts], patch.note !== undefined ? patch.note : before.note)
  }
  const friendId = patch.friendId !== undefined ? patch.friendId : before.friendId
  if (kind === 'settlement') {
    if (direction !== 'credit') throw new Error('Only money coming in can be a settlement')
    if (friendId === null) throw new Error('Pick the friend who paid you back')
    sets.push('friend_id = ?')
    params.push(friendId)
  } else if (before.friendId !== null) {
    sets.push('friend_id = NULL')
  }

  // Keep a split consistent: it only applies to an expense the user paid, and the friends' shares
  // stay fixed when the amount of a manual entry changes.
  const unsplit = before.mySharePaise !== null && (kind !== 'expense' || direction !== 'debit')
  if (unsplit) {
    sets.push('my_share_paise = NULL')
  } else if (before.mySharePaise !== null && patch.amountPaise !== undefined && patch.amountPaise !== before.amountPaise) {
    const owed = before.amountPaise - before.mySharePaise
    if (owed > patch.amountPaise) throw new Error("Friends' shares add up to more than the new amount")
    sets.push('my_share_paise = ?')
    params.push(patch.amountPaise - owed)
  }
  // A waiver only applies to an expense the user paid, and can't be more than their share.
  if (before.waivedPaise > 0) {
    if (kind !== 'expense' || direction !== 'debit') {
      sets.push('waived_paise = 0', 'waiver_note = NULL')
    } else if (patch.amountPaise !== undefined) {
      const owed = before.mySharePaise === null ? 0 : before.amountPaise - before.mySharePaise
      if (patch.amountPaise - owed < before.waivedPaise) throw new Error('The waived amount is more than the new amount')
    }
  }

  const db = getDb()
  db.transaction(() => {
    if (unsplit) db.prepare('DELETE FROM split_shares WHERE txn_id = ?').run(id)
    if (sets.length) db.prepare(`UPDATE transactions SET ${sets.join(', ')} WHERE id = ?`).run(...params, id)
    // Picking one category for a split expense means all of it belongs there.
    if (patch.categoryId !== undefined && patch.categoryId !== before.categoryId) db.prepare('DELETE FROM category_parts WHERE txn_id = ?').run(id)
    dropStaleParts(id)
    // Remember where this friend pays from, so their next payback is recognised.
    if (kind === 'settlement' && friendId !== null && before.vpa) learnVpa(friendId, before.vpa)
  })()
  return getTransaction(id)!
}

/**
 * Split a bill with friends by recording only the user's own share: that is what spending totals
 * count. Who the others were isn't tracked. null removes the split.
 */
export function setMyShare(txnId: number, mySharePaise: number | null): Transaction {
  const txn = getTransaction(txnId)
  if (!txn) throw new Error(`Transaction ${txnId} not found`)
  const db = getDb()
  if (mySharePaise !== null) {
    if (!(txn.kind === 'expense' && txn.direction === 'debit')) throw new Error('Only expenses you paid can be split')
    if (!Number.isInteger(mySharePaise) || mySharePaise <= 0) throw new Error('Your share must be more than zero')
    if (mySharePaise > txn.amountPaise) throw new Error(`Your share can be at most the bill, ${formatINR(txn.amountPaise)}`)
    if (mySharePaise < txn.waivedPaise) throw new Error('Your share would be less than the amount waived')
  }
  db.transaction(() => {
    // Friends' shares from older splits no longer match; the split is just the user's share now.
    db.prepare('DELETE FROM split_shares WHERE txn_id = ?').run(txnId)
    // Splitting is a hand decision that this is the user's expense, so rules leave it alone.
    if (mySharePaise !== null) db.prepare('UPDATE transactions SET my_share_paise = ?, user_set = 1 WHERE id = ?').run(mySharePaise, txnId)
    else db.prepare('UPDATE transactions SET my_share_paise = NULL WHERE id = ?').run(txnId)
    dropStaleParts(txnId)
  })()
  return getTransaction(txnId)!
}

/**
 * Waive part of an expense the user got back some other way (cashback, cash from someone). It comes
 * off what spending totals count, so it can be at most the user's share. 0 removes the waiver.
 */
export function setWaiver(txnId: number, waivedPaise: number, note: string | null): Transaction {
  const txn = getTransaction(txnId)
  if (!txn) throw new Error(`Transaction ${txnId} not found`)
  if (!Number.isInteger(waivedPaise) || waivedPaise < 0) throw new Error('The waived amount must be zero or more')
  const db = getDb()
  if (waivedPaise === 0) {
    db.prepare('UPDATE transactions SET waived_paise = 0, waiver_note = NULL WHERE id = ?').run(txnId)
  } else {
    if (!(txn.kind === 'expense' && txn.direction === 'debit')) throw new Error('Only expenses you paid can have an amount waived')
    const share = txn.mySharePaise ?? txn.amountPaise
    if (waivedPaise > share) throw new Error(`You can waive at most ${formatINR(share)}${txn.mySharePaise !== null ? ', your share' : ''}`)
    db.prepare('UPDATE transactions SET waived_paise = ?, waiver_note = ? WHERE id = ?').run(waivedPaise, note?.trim() || null, txnId)
  }
  // Category parts must add up to the new spend; if they don't, they go.
  dropStaleParts(txnId)
  return getTransaction(txnId)!
}

/**
 * Traceless delete: remove the row and remember only a salted hash of its fingerprint so a
 * future sync cannot bring it back. Returns the email UID (if any) so the caller may trash the mail.
 */
export function deleteTransaction(id: number): { emailUid: number | null } {
  const db = getDb()
  const run = db.transaction((txnId: number) => {
    const row = db
      .prepare('SELECT fingerprint, source, email_uid FROM transactions WHERE id = ?')
      .get(txnId) as { fingerprint: string; source: string; email_uid: number | null } | undefined
    if (!row) return { emailUid: null }
    if (row.source !== 'manual') {
      const salt = getSetting('suppression_salt') ?? ''
      db.prepare('INSERT OR IGNORE INTO suppressed (fingerprint_hash) VALUES (?)').run(
        suppressionHash(row.fingerprint, salt)
      )
    }
    db.prepare('DELETE FROM transactions WHERE id = ?').run(txnId)
    return { emailUid: row.email_uid }
  })
  return run(id)
}

export function payeeSuggestions(prefix: string): string[] {
  const rows = getDb()
    .prepare(
      `SELECT payee, COUNT(*) AS n FROM transactions WHERE payee LIKE ? GROUP BY payee ORDER BY n DESC LIMIT 10`
    )
    .all(`${prefix}%`) as { payee: string }[]
  return rows.map((r) => r.payee)
}

/**
 * Re-apply rules to bank transactions, except rows whose category or type the user picked by hand
 * and settlements (a friend's payback is not something a rule decides).
 */
export function reapplyRules(): { updated: number } {
  const db = getDb()
  const rules = listRules()
  const rows = db
    .prepare(`SELECT ${COLS} FROM transactions WHERE source != 'manual' AND user_set = 0 AND kind != 'settlement'`)
    .all() as TxnRow[]
  const upd = db.prepare('UPDATE transactions SET category_id = ?, kind = ?, needs_review = ? WHERE id = ?')
  let updated = 0
  const run = db.transaction(() => {
    for (const r of rows) {
      const outcome = applyRules(rules, { payee: r.payee, vpa: r.vpa, narration: r.narration })
      let kind = outcome.kind as string
      if (r.direction === 'credit' && kind === 'expense') kind = 'income'
      // Keep a user-assigned category when the rules have no opinion.
      const categoryId = outcome.categoryId ?? r.category_id
      // A rule the user wrote has now decided this row, which is what reviewing it would have done.
      const needsReview = r.needs_review === 1 && outcome.categoryId === null ? 1 : 0
      if (kind !== r.kind || categoryId !== r.category_id || needsReview !== r.needs_review) {
        upd.run(categoryId, kind, needsReview, r.id)
        updated++
      }
    }
  })
  run()
  return { updated }
}
