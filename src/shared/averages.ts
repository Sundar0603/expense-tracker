export interface MonthTotal {
  /** YYYY-MM */
  month: string
  totalPaise: number
}

export interface MonthlyAverage {
  averagePaise: number
  /** The months the average is taken over, oldest first. */
  months: string[]
  /** Only the month in progress so far: the average will settle once a full month is done. */
  partial: boolean
}

/**
 * Average spending per month. Months with nothing spent count as zero; they are real months. The
 * month still in progress is left out, since half a month would drag the average down, unless it
 * is the only month there is.
 */
export function monthlyAverage(months: MonthTotal[], currentMonth: string): MonthlyAverage {
  const done = months.filter((m) => m.month < currentMonth)
  const used = done.length ? done : months.filter((m) => m.month === currentMonth)
  if (!used.length) return { averagePaise: 0, months: [], partial: false }
  const sum = used.reduce((n, m) => n + m.totalPaise, 0)
  return { averagePaise: Math.round(sum / used.length), months: used.map((m) => m.month), partial: !done.length }
}
