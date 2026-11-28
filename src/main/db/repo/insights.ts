import dayjs from 'dayjs'
import { getDb } from '../connection'
import { activeSql, savedTrackingStart } from '../../core/tracking-start'
import { listBudgets } from './budgets'
import { uncategorizedExpenses } from './stats'
import type { InsightsData, MonthlyTotal, SizeBand, TimeSlot } from '@shared/types'

// Spending figures read expense_lines (schema v4); see stats.ts.

/** A payment this size or more is a big one (rent, a phone, a hospital bill), not everyday spending. */
export const BIG_PAYMENT_PAISE = 200000

const SIZE_BANDS: { label: string; below: number }[] = [
  { label: 'Under ₹100', below: 10000 },
  { label: '₹100–500', below: 50000 },
  { label: '₹500–2,000', below: BIG_PAYMENT_PAISE },
  { label: '₹2,000+', below: Infinity }
]

const TIME_SLOTS: { slot: TimeSlot['slot']; hours: string; from: number; to: number }[] = [
  { slot: 'morning', hours: '5am–11am', from: 5, to: 11 },
  { slot: 'afternoon', hours: '11am–4pm', from: 11, to: 16 },
  { slot: 'evening', hours: '4pm–9pm', from: 16, to: 21 },
  { slot: 'late night', hours: '9pm–5am', from: 21, to: 29 }
]

/**
 * Whole expenses (a split one adds up its parts): how many there are of each size, and when in the
 * day the everyday ones happen. Big payments are left out of the time of day, where one rent
 * payment would drown out everything else.
 */
function paymentShape(s: string, e: string): Pick<InsightsData, 'sizeBands' | 'timeOfDay' | 'bigCount' | 'bigPaise'> {
  const payments = getDb()
    .prepare(
      `SELECT SUM(spend_paise) AS paise, CAST(substr(MIN(posted_at), 12, 2) AS INTEGER) AS hour
       FROM expense_lines WHERE posted_at >= ? AND posted_at < ? GROUP BY txn_id`
    )
    .all(s, e) as { paise: number; hour: number }[]
  const sizeBands: SizeBand[] = SIZE_BANDS.map((b) => ({ label: b.label, count: 0, totalPaise: 0 }))
  const timeOfDay: TimeSlot[] = TIME_SLOTS.map((t) => ({ slot: t.slot, hours: t.hours, count: 0, totalPaise: 0 }))
  let bigCount = 0
  let bigPaise = 0
  for (const p of payments) {
    const band = sizeBands[SIZE_BANDS.findIndex((b) => p.paise < b.below)]!
    band.count++
    band.totalPaise += p.paise
    if (p.paise >= BIG_PAYMENT_PAISE) {
      bigCount++
      bigPaise += p.paise
      continue
    }
    const hour = p.hour < 5 ? p.hour + 24 : p.hour
    const slot = timeOfDay[TIME_SLOTS.findIndex((t) => hour >= t.from && hour < t.to)]!
    slot.count++
    slot.totalPaise += p.paise
  }
  return { sizeBands, timeOfDay, bigCount, bigPaise }
}

/** Day of the month tracking began, 1 when it began before the month, past the end when after it. */
function trackedFromDay(start: dayjs.Dayjs, end: dayjs.Dayjs): number {
  const from = savedTrackingStart()
  if (!from || from <= start.format('YYYY-MM-DD')) return 1
  if (from >= end.format('YYYY-MM-DD')) return end.diff(start, 'day') + 1
  return dayjs(from).date()
}

export function insightsData(month: string): InsightsData {
  const db = getDb()
  const start = dayjs(`${month}-01`)
  const end = start.add(1, 'month')
  const s = start.format('YYYY-MM-DD')
  const e = end.format('YYYY-MM-DD')
  const prevS = start.subtract(1, 'month').format('YYYY-MM-DD')
  const avgS = start.subtract(3, 'month').format('YYYY-MM-DD')

  const catRows = db
    .prepare(
      `SELECT c.id AS categoryId, c.name, c.color,
         IFNULL(SUM(CASE WHEN l.posted_at >= ? AND l.posted_at < ? THEN l.spend_paise END), 0) AS currentPaise,
         IFNULL(SUM(CASE WHEN l.posted_at >= ? AND l.posted_at < ? THEN 1 END), 0) AS count,
         IFNULL(SUM(CASE WHEN l.posted_at >= ? AND l.posted_at < ? THEN l.spend_paise END), 0) AS previousPaise,
         IFNULL(SUM(CASE WHEN l.posted_at >= ? AND l.posted_at < ? THEN l.spend_paise END), 0) / 3 AS avg3Paise
       FROM expense_lines l JOIN categories c ON c.id = l.category_id
       WHERE l.posted_at >= ? AND l.posted_at < ?
       GROUP BY l.category_id ORDER BY currentPaise DESC`
    )
    .all(s, e, s, e, prevS, s, avgS, s, avgS, e) as InsightsData['comparison']

  const weekdayRows = db
    .prepare(
      `SELECT CAST(strftime('%w', posted_at) AS INTEGER) AS weekday, SUM(spend_paise) AS totalPaise, COUNT(DISTINCT txn_id) AS count
       FROM expense_lines WHERE posted_at >= ? AND posted_at < ? GROUP BY weekday`
    )
    .all(avgS, e) as InsightsData['weekdays']
  const weekdays = Array.from({ length: 7 }, (_, i) => weekdayRows.find((w) => w.weekday === i) ?? { weekday: i, totalPaise: 0, count: 0 })

  const daily = db
    .prepare(`SELECT substr(posted_at, 1, 10) AS day, SUM(spend_paise) AS t FROM expense_lines WHERE posted_at >= ? AND posted_at < ? GROUP BY day ORDER BY day`)
    .all(s, e) as { day: string; t: number }[]
  const dailyMap = new Map(daily.map((d) => [d.day, d.t]))
  const daysInMonth = end.diff(start, 'day')
  const lastDay = month === dayjs().format('YYYY-MM') ? dayjs().date() : daysInMonth
  let running = 0
  const cumulative: InsightsData['cumulative'] = []
  for (let d = 1; d <= lastDay; d++) {
    const day = start.date(d).format('YYYY-MM-DD')
    running += dailyMap.get(day) ?? 0
    cumulative.push({ day, cumulativePaise: running })
  }

  // Last month day by day, so this month can be read against it at the same point.
  const prevDaily = new Map(
    (db
      .prepare(`SELECT substr(posted_at, 1, 10) AS day, SUM(spend_paise) AS t FROM expense_lines WHERE posted_at >= ? AND posted_at < ? GROUP BY day`)
      .all(prevS, s) as { day: string; t: number }[]).map((d) => [d.day, d.t])
  )
  const prevStart = start.subtract(1, 'month')
  const previousCumulative: number[] = []
  let prevRunning = 0
  for (let d = 1; d <= prevStart.daysInMonth(); d++) {
    prevRunning += prevDaily.get(prevStart.date(d).format('YYYY-MM-DD')) ?? 0
    previousCumulative.push(prevRunning)
  }
  const isCurrent = month === dayjs().format('YYYY-MM')
  const previousSamePointPaise = isCurrent
    ? (previousCumulative[Math.min(lastDay, previousCumulative.length) - 1] ?? 0)
    : prevRunning

  const regularPayees = db
    .prepare(
      `SELECT payee, COUNT(DISTINCT txn_id) AS count, SUM(spend_paise) AS totalPaise FROM expense_lines
       WHERE posted_at >= ? AND posted_at < ? GROUP BY upper(payee) HAVING count > 1
       ORDER BY count DESC, totalPaise DESC LIMIT 8`
    )
    .all(s, e) as InsightsData['regularPayees']

  const twelveStart = end.subtract(12, 'month').format('YYYY-MM-DD')
  const monthlyByCategory = db
    .prepare(
      `SELECT substr(l.posted_at, 1, 7) AS month, l.category_id AS categoryId, c.name, c.color, SUM(l.spend_paise) AS totalPaise
       FROM expense_lines l JOIN categories c ON c.id = l.category_id
       WHERE l.posted_at >= ? AND l.posted_at < ? GROUP BY month, l.category_id ORDER BY month`
    )
    .all(twelveStart, e) as InsightsData['monthlyByCategory']
  const monthTotals = db
    .prepare(`SELECT substr(posted_at, 1, 7) AS month, SUM(spend_paise) AS totalPaise FROM expense_lines WHERE posted_at >= ? AND posted_at < ? GROUP BY month ORDER BY month`)
    .all(twelveStart, e) as MonthlyTotal[]

  const overall = listBudgets().find((b) => b.scope === 'overall' && b.period === 'monthly')
  // One direction per kind: a transfer out and the same money coming back is not ₹2x moved.
  const sumKind = db.prepare(`SELECT IFNULL(SUM(amount_paise), 0) AS t FROM transactions WHERE kind = ? AND direction = ? AND posted_at >= ? AND posted_at < ? AND ${activeSql()}`)
  const incomePaise = (sumKind.get('income', 'credit', s, e) as { t: number }).t
  const transferPaise = (sumKind.get('transfer', 'debit', s, e) as { t: number }).t
  const ignoredPaise = (sumKind.get('ignored', 'debit', s, e) as { t: number }).t
  const expenseCount = (db.prepare(`SELECT COUNT(DISTINCT txn_id) AS n FROM expense_lines WHERE posted_at >= ? AND posted_at < ?`).get(s, e) as { n: number }).n
  // Whole expenses; a split one is labelled with all its categories.
  const largest = db
    .prepare(
      `SELECT l.payee, SUM(l.spend_paise) AS amountPaise, l.posted_at AS postedAt, group_concat(c.name, ' + ') AS category
       FROM expense_lines l JOIN categories c ON c.id = l.category_id
       WHERE l.posted_at >= ? AND l.posted_at < ? GROUP BY l.txn_id ORDER BY amountPaise DESC LIMIT 5`
    )
    .all(s, e) as InsightsData['largest']

  return {
    month,
    spentPaise: running,
    previousSamePointPaise,
    previousCumulative,
    previousUncategorized: uncategorizedExpenses(prevS, s),
    bigThresholdPaise: BIG_PAYMENT_PAISE,
    // Days before the tracking start don't count: tracking that began on the 15th has had 14 days by the 28th.
    daysElapsed: Math.max(0, lastDay - trackedFromDay(start, end) + 1),
    ...paymentShape(s, e),
    regularPayees,
    comparison: catRows,
    weekdays,
    cumulative,
    monthlyByCategory,
    monthTotals,
    overallMonthlyBudgetPaise: overall?.limitPaise ?? null,
    incomePaise,
    transferPaise,
    ignoredPaise,
    expenseCount,
    largest,
    uncategorized: uncategorizedExpenses(s, e)
  }
}
