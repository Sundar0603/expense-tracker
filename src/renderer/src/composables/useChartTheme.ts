// One look for every ECharts chart: muted axes, a glassy tooltip, gradient fills and a slow, eased
// entrance. Colours follow the system appearance at load, like the rest of the app.

export const dark = window.matchMedia('(prefers-color-scheme: dark)').matches
export const fg = dark ? '#9198a8' : '#667085'
export const faint = dark ? '#5f6677' : '#98a2b3'
export const gridLine = dark ? 'rgba(255,255,255,0.06)' : '#eceef3'
export const accent = dark ? '#5b7cff' : '#4f6bff'
export const accent2 = dark ? '#a274ff' : '#8b5cf6'
export const muted = dark ? '#3a4150' : '#cdd2dc'

/** #rrggbb with an alpha, for gradient stops. */
export function alpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}

/** Top-to-bottom fill, e.g. under a line. */
export function vGradient(color: string, top = 0.35, bottom = 0): Record<string, unknown> {
  return { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: alpha(color, top) }, { offset: 1, color: alpha(color, bottom) }] }
}
/** Solid at one end fading slightly at the other, for bars. */
export function barGradient(color: string, horizontal = false): Record<string, unknown> {
  const stops = [{ offset: 0, color: alpha(color, 1) }, { offset: 1, color: alpha(color, 0.55) }]
  return horizontal ? { type: 'linear', x: 1, y: 0, x2: 0, y2: 0, colorStops: stops } : { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: stops }
}

export const base = {
  textStyle: { fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif' },
  animationDuration: 1100,
  animationEasing: 'cubicOut',
  animationDurationUpdate: 650,
  animationEasingUpdate: 'cubicInOut'
}

export const tooltip = {
  backgroundColor: dark ? 'rgba(27,31,42,0.94)' : 'rgba(255,255,255,0.97)',
  borderColor: dark ? 'rgba(255,255,255,0.12)' : '#e4e7ee',
  borderWidth: 1,
  padding: [8, 12],
  textStyle: { color: dark ? '#eceef3' : '#141821', fontSize: 12 },
  extraCssText: 'border-radius:10px;box-shadow:0 14px 34px -12px rgba(0,0,0,0.55);'
}

export const axis = {
  axisLabel: { color: fg },
  axisLine: { lineStyle: { color: gridLine } },
  axisTick: { show: false },
  splitLine: { lineStyle: { color: gridLine, type: 'dashed' } }
}

export const legend = { top: 0, icon: 'roundRect', itemWidth: 12, itemHeight: 8, textStyle: { color: fg } }
