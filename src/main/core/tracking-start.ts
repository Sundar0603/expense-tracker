import dayjs from 'dayjs'
import { getSetting, setSetting } from '../db/repo/settings'

/**
 * The date (YYYY-MM-DD) from which bank data is tracked. Email alerts and
 * statement rows posted before this day are skipped. Defaults to the first
 * day of the current month so a fresh install starts clean.
 */
export function trackingStart(): string {
  const stored = getSetting('tracking_start')
  if (stored && /^\d{4}-\d{2}-\d{2}$/.test(stored)) return stored
  return dayjs().startOf('month').format('YYYY-MM-DD')
}

export function isBeforeTrackingStart(postedAt: string): boolean {
  return postedAt.slice(0, 10) < trackingStart()
}

/**
 * Fix the start date the first time the app runs with this code, so it stops moving with the
 * calendar. Left unset, the default would roll forward every month and silently put last month's
 * transactions to sleep.
 */
export function pinTrackingStart(): void {
  if (!getSetting('tracking_start')) setSetting('tracking_start', trackingStart())
}

/**
 * SQL condition: the row is on or after the tracking start. Earlier transactions are dormant: kept
 * and listed, but no figure counts them. With no start saved, nothing is dormant.
 */
export function activeSql(column = 'posted_at'): string {
  return `${column} >= (SELECT IFNULL(MAX(value), '') FROM settings WHERE key = 'tracking_start')`
}

/** The saved start date, or null when none is saved (then nothing is dormant). */
export function savedTrackingStart(): string | null {
  const stored = getSetting('tracking_start')
  return stored && /^\d{4}-\d{2}-\d{2}$/.test(stored) ? stored : null
}
