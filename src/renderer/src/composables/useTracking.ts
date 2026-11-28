import { computed } from 'vue'
import dayjs from 'dayjs'
import { useSettingsStore } from '../stores/settings'

/**
 * The day tracking began (Settings → Track transactions from). Transactions before it are dormant:
 * kept and listed, but no figure counts them. Null when none is saved: then nothing is dormant.
 */
export function useTracking() {
  const settings = useSettingsStore()
  const start = computed(() => {
    const v = settings.values['tracking_start']
    return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null
  })
  /** YYYY-MM of the start, the first month the app shows figures for. */
  const startMonth = computed(() => start.value?.slice(0, 7) ?? null)
  const startLabel = computed(() => (start.value ? dayjs(start.value).format('D MMM YYYY') : ''))
  /** The whole month is before tracking began. */
  const isDormantMonth = (month: string): boolean => !!startMonth.value && month < startMonth.value
  const isDormant = (postedAt: string): boolean => !!start.value && postedAt.slice(0, 10) < start.value
  return { start, startMonth, startLabel, isDormantMonth, isDormant }
}
