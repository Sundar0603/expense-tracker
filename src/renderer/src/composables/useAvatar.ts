/** A stable hue for a name, so a payee keeps its colour everywhere. */
export function hue(name: string): number {
  let h = 0
  for (const ch of name.toUpperCase()) h = (h * 31 + ch.charCodeAt(0)) % 360
  return h
}

/** Up to two letters, e.g. "Sathvikam canteen" → "SC". */
export function initials(name: string): string {
  const words = name.replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean)
  if (!words.length) return '?'
  return (words.length === 1 ? words[0]!.slice(0, 2) : words[0]![0]! + words[1]![0]!).toUpperCase()
}

/** Whole rupees, e.g. ₹14,909, for short hints where paise are noise. */
export function rupees(paise: number): string {
  return `₹${Math.round(paise / 100).toLocaleString('en-IN')}`
}
