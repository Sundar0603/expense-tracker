import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import dayjs from 'dayjs'
import Database from 'better-sqlite3'

const dir = mkdtempSync(join(tmpdir(), 'et-autobackup-test-'))
const chosen = join(dir, 'project', 'backup')

vi.mock('electron', () => ({
  app: { getPath: () => dir },
  dialog: { showMessageBox: async () => ({ response: 0 }) }
}))

const dbPath = join(dir, 'expenses.sqlite')
const base = { accountId: 1, direction: 'debit' as const, channel: 'upi' as const, source: 'manual' as const, narration: 'x', kind: 'expense' as const }

beforeAll(async () => {
  mkdirSync(join(dir, 'project'))
  const { openDatabase } = await import('../src/main/core-db')
  openDatabase(dbPath)
})
afterAll(async () => {
  const { closeDatabase } = await import('../src/main/core-db')
  closeDatabase()
  rmSync(dir, { recursive: true, force: true })
})

const copies = (d: string): string[] => (existsSync(d) ? readdirSync(d).filter((n) => n.endsWith('.sqlite')) : [])

describe('automatic backups', () => {
  it('copies into the chosen folder only when something changed, without secrets', async () => {
    const { runBackup } = await import('../src/main/backup/auto')
    const { setSetting } = await import('../src/main/db/repo/settings')
    const { insertTransaction } = await import('../src/main/db/repo/transactions')
    setSetting('backup_dir', chosen)
    setSetting('secret:gmail', 'encrypted-token')
    insertTransaction({ ...base, postedAt: '2026-11-05T10:00:00', amountPaise: 1000, payee: 'Tea', refNo: 'R1' })

    const first = runBackup()
    expect(first.written).toBe(true)
    expect(copies(chosen)).toHaveLength(1)
    const snap = new Database(first.path!, { readonly: true })
    expect(snap.prepare(`SELECT COUNT(*) AS n FROM settings WHERE key LIKE 'secret:%'`).get()).toEqual({ n: 0 })
    expect(snap.prepare(`SELECT payee FROM transactions`).all()).toEqual([{ payee: 'Tea' }])
    snap.close()

    // Nothing changed, and a sync time alone isn't a change.
    setSetting('gmail_last_sync_at', new Date().toISOString())
    expect(runBackup().written).toBe(false)
    expect(copies(chosen)).toHaveLength(1)
    expect(readdirSync(chosen).filter((n) => n.startsWith('.incoming'))).toEqual([])

    await new Promise((r) => setTimeout(r, 1100)) // names have one-second resolution
    insertTransaction({ ...base, postedAt: '2026-11-06T10:00:00', amountPaise: 2000, payee: 'Lunch', refNo: 'R2' })
    expect(runBackup().written).toBe(true)
    expect(copies(chosen)).toHaveLength(2)
  })

  it('falls back to the app folder when the chosen one is on a missing drive, and says so', async () => {
    const { runBackup, backupStatus, fallbackDir } = await import('../src/main/backup/auto')
    const { setSetting } = await import('../src/main/db/repo/settings')
    setSetting('backup_dir', join(dir, 'not-mounted', 'backup'))
    const r = runBackup({ force: true })
    expect(r.written).toBe(true)
    expect(r.path!.startsWith(fallbackDir())).toBe(true)
    const s = backupStatus()
    expect(s.available).toBe(false)
    expect(s.lastError).toMatch(/Can't write to/)
    expect(s.files.length).toBeGreaterThan(0)
    expect(existsSync(join(dir, 'not-mounted'))).toBe(false)
    setSetting('backup_dir', chosen)
  })

  it('thins out old copies: all from 2 months, then one a month', async () => {
    const { prune } = await import('../src/main/backup/auto')
    const d = join(dir, 'prune')
    mkdirSync(d)
    const now = dayjs('2026-11-28T12:00:00')
    const make = (at: dayjs.Dayjs, note = ''): string => {
      const name = `expenses-${at.format('YYYY-MM-DD_HH-mm-ss')}${note}.sqlite`
      writeFileSync(join(d, name), 'x')
      return name
    }
    const recent = ['2026-11-28T10:00:00', '2026-11-21T10:00:00', '2026-11-20T09:00:00', '2026-10-03T10:00:00'].map((t) => make(dayjs(t)))
    const monthLate = make(dayjs('2026-09-19T10:00:00'))
    const monthEarly = make(dayjs('2026-09-05T10:00:00'))
    const olderLate = make(dayjs('2026-08-29T10:00:00'))
    const olderEarly = make(dayjs('2026-08-01T10:00:00'))
    const restoreRecent = make(dayjs('2026-11-15T10:00:00'), '-before-restore')
    const restoreOld = make(dayjs('2026-09-10T10:00:00'), '-before-restore')
    writeFileSync(join(d, 'notes.txt'), 'not a backup')

    const removed = prune(d, now)
    expect(removed.sort()).toEqual([monthEarly, olderEarly, restoreOld].sort())
    for (const n of [...recent, monthLate, olderLate, restoreRecent, 'notes.txt']) expect(existsSync(join(d, n))).toBe(true)
  })

  it('is due a week after the data was last backed up or found unchanged', async () => {
    const { backupDue, runBackup } = await import('../src/main/backup/auto')
    runBackup() // nothing new since the last test: recorded as a check
    expect(backupDue()).toBe(false)
    expect(backupDue(dayjs().add(6, 'day'))).toBe(false)
    expect(backupDue(dayjs().add(7, 'day').add(1, 'minute'))).toBe(true)
  })

  it('restores a listed backup after backing up the current data, and refuses other files', async () => {
    const { runBackup } = await import('../src/main/backup/auto')
    const { restoreFromBackup } = await import('../src/main/backup')
    const { insertTransaction, listTransactions } = await import('../src/main/db/repo/transactions')
    const { getSetting } = await import('../src/main/db/repo/settings')
    await new Promise((r) => setTimeout(r, 1100))
    const snap = runBackup({ force: true })
    insertTransaction({ ...base, postedAt: '2026-11-07T10:00:00', amountPaise: 3000, payee: 'AfterBackup', refNo: 'R3' })

    await expect(restoreFromBackup(dbPath, dbPath)).rejects.toThrow(/not one of your backups/)
    await new Promise((r) => setTimeout(r, 1100))
    expect(await restoreFromBackup(snap.path!, dbPath)).toBe(true)

    expect(listTransactions({ kind: 'all' }).map((t) => t.payee)).not.toContain('AfterBackup')
    expect(getSetting('secret:gmail')).toBe('encrypted-token') // this Mac's connection kept
    expect(getSetting('backup_dir')).toBe(chosen)
    const before = copies(chosen).filter((n) => n.includes('before-restore'))
    expect(before).toHaveLength(1)
    const saved = new Database(join(chosen, before[0]!), { readonly: true })
    expect((saved.prepare(`SELECT payee FROM transactions`).all() as { payee: string }[]).map((r) => r.payee)).toContain('AfterBackup')
    saved.close()
  })
})
