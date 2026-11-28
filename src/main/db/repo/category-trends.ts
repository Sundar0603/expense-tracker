import dayjs from 'dayjs'
import { getDb } from '../connection'
import { listCategories } from './categories'
import { savedTrackingStart } from '../../core/tracking-start'
import { monthlyAverage } from '@shared/averages'
import type { CategoryDetail, CategoryMonth, CategoryTrend, CategoryTrends } from '@shared/types'

// Reads expense_lines like every other figure: categorized expenses since tracking began, a split
// expense once per category part.

/** Months from the first tracked one to the current one. */
function trackedMonths(): { first: string; current: string; months: string[] } {
  const current = dayjs().format('YYYY-MM')
  const earliest = (getDb().prepare('SELECT substr(MIN(posted_at), 1, 7) AS m FROM expense_lines').get() as { m: string | null }).m
  let first = savedTrackingStart()?.slice(0, 7) ?? earliest ?? current
  if (first > current) first = current
  const months: string[] = []
  for (let m = dayjs(`${first}-01`); m.format('YYYY-MM') <= current; m = m.add(1, 'month')) months.push(m.format('YYYY-MM'))
  return { first, current, months }
}

function trendsFor(only?: number): { first: string; current: string; trends: CategoryTrend[] } {
  const { first, current, months } = trackedMonths()
  const rows = getDb()
    .prepare(
      `SELECT substr(posted_at, 1, 7) AS month, category_id AS categoryId, SUM(spend_paise) AS totalPaise, COUNT(DISTINCT txn_id) AS count
       FROM expense_lines WHERE posted_at >= ? ${only !== undefined ? 'AND category_id = ?' : ''} GROUP BY month, category_id`
    )
    .all(...(only !== undefined ? [`${first}-01`, only] : [`${first}-01`])) as ({ categoryId: number } & CategoryMonth)[]
  const year = current.slice(0, 4)
  const trends: CategoryTrend[] = []
  for (const c of listCategories()) {
    if (only !== undefined && c.id !== only) continue
    const mine = new Map(rows.filter((r) => r.categoryId === c.id).map((r) => [r.month, r]))
    const series = months.map((month) => ({ month, totalPaise: mine.get(month)?.totalPaise ?? 0, count: mine.get(month)?.count ?? 0 }))
    const totalPaise = series.reduce((n, m) => n + m.totalPaise, 0)
    if (!totalPaise && only === undefined) continue
    const avg = monthlyAverage(series, current)
    trends.push({
      categoryId: c.id,
      name: c.name,
      icon: c.icon,
      color: c.color,
      months: series,
      totalPaise,
      count: series.reduce((n, m) => n + m.count, 0),
      yearPaise: series.filter((m) => m.month.startsWith(year)).reduce((n, m) => n + m.totalPaise, 0),
      currentPaise: mine.get(current)?.totalPaise ?? 0,
      averagePaise: avg.averagePaise,
      averageMonths: avg.months,
      averageIsPartial: avg.partial
    })
  }
  trends.sort((a, b) => b.totalPaise - a.totalPaise)
  return { first, current, trends }
}

export function categoryTrends(): CategoryTrends {
  const { first, current, trends } = trendsFor()
  const totals = getDb()
    .prepare(
      `SELECT IFNULL(SUM(spend_paise), 0) AS allPaise, IFNULL(SUM(CASE WHEN category_id IS NULL THEN spend_paise END), 0) AS uncategorizedPaise
       FROM expense_lines WHERE posted_at >= ?`
    )
    .get(`${first}-01`) as { allPaise: number; uncategorizedPaise: number }
  return { firstMonth: first, currentMonth: current, categories: trends, ...totals }
}

export function categoryDetail(categoryId: number): CategoryDetail {
  const { first, current, trends } = trendsFor(categoryId)
  const trend = trends[0]
  if (!trend) throw new Error('That category no longer exists')
  const db = getDb()
  const from = `${first}-01`
  const all = (db.prepare('SELECT IFNULL(SUM(spend_paise), 0) AS t FROM expense_lines WHERE posted_at >= ?').get(from) as { t: number }).t
  // Whole expenses in this category: a split one counts only its part here.
  const lines = `SELECT txn_id, payee, MIN(posted_at) AS posted_at, SUM(spend_paise) AS paise FROM expense_lines
                 WHERE category_id = ? AND posted_at >= ? GROUP BY txn_id`
  const biggest = db
    .prepare(`SELECT payee, paise AS amountPaise, posted_at AS postedAt FROM (${lines}) ORDER BY paise DESC LIMIT 1`)
    .get(categoryId, from) as CategoryDetail['biggest'] | undefined
  const topPayees = db
    .prepare(
      `SELECT payee, SUM(paise) AS totalPaise, COUNT(*) AS count FROM (${lines})
       GROUP BY upper(payee) ORDER BY totalPaise DESC LIMIT 6`
    )
    .all(categoryId, from) as CategoryDetail['topPayees']
  const recent = db
    .prepare(`SELECT txn_id AS txnId, payee, posted_at AS postedAt, paise AS amountPaise FROM (${lines}) ORDER BY posted_at DESC LIMIT 8`)
    .all(categoryId, from) as CategoryDetail['recent']
  return {
    ...trend,
    firstMonth: first,
    currentMonth: current,
    sharePct: all ? Math.round((trend.totalPaise / all) * 100) : 0,
    biggest: biggest ?? null,
    topPayees,
    recent
  }
}
