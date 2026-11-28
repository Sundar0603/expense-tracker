import type { Budget, BudgetStatus } from './types'

/** What to call a budget: its name, else the categories it covers. */
export function budgetLabel(b: Pick<Budget, 'scope' | 'name' | 'categoryIds'>, categoryName: (id: number) => string): string {
  if (b.scope === 'overall') return 'All spending'
  if (b.name) return b.name
  return b.categoryIds.map(categoryName).join(' + ') || 'Category'
}

/** How far into a budget an amount is: over at 100% of the limit, warn from its warn percentage. */
export function budgetState(spentPaise: number, b: Pick<Budget, 'limitPaise' | 'warnPct'>): BudgetStatus['state'] {
  const pct = Math.round((spentPaise / b.limitPaise) * 100)
  return pct >= 100 ? 'over' : pct >= b.warnPct ? 'warn' : 'ok'
}
