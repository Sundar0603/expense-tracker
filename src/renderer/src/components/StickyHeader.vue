<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import Icon from './Icon.vue'

/**
 * A page's title row (and filters) that stays at the top while the page scrolls. Once the page
 * moves under it, it turns glassy and the title shrinks. Its height is published as --sticky-h on
 * the scroll pane, so table headers can stick just below it.
 */
const stuck = ref(false)
const bar = ref<HTMLElement | null>(null)
const sentinel = ref<HTMLElement | null>(null)
let io: IntersectionObserver | null = null
let ro: ResizeObserver | null = null
let pane: HTMLElement | null = null

onMounted(() => {
  pane = bar.value?.closest('.content') as HTMLElement | null
  io = new IntersectionObserver(([e]) => (stuck.value = !e!.isIntersecting), { root: pane, threshold: 0 })
  io.observe(sentinel.value!)
  ro = new ResizeObserver(() => pane?.style.setProperty('--sticky-h', `${bar.value!.offsetHeight}px`))
  ro.observe(bar.value!, { box: 'border-box' })
})
/** Back to the top of the page, from the gutter button or by clicking the title (as in a Mac window). */
function toTop(): void {
  pane?.scrollTo({ top: 0, behavior: 'smooth' })
}
function onClick(e: MouseEvent): void {
  if (stuck.value && (e.target as HTMLElement).closest('h1')) toTop()
}

onBeforeUnmount(() => {
  io?.disconnect()
  ro?.disconnect()
  pane?.style.removeProperty('--sticky-h')
})
</script>

<template>
  <div ref="sentinel" class="sticky-sentinel" aria-hidden="true" />
  <header ref="bar" class="sticky-head" :class="{ stuck }" @click="onClick">
    <Transition name="pop">
      <button v-if="stuck" class="head-top" title="Back to top" @click.stop="toTop"><Icon name="up" :size="15" :stroke="2.4" /></button>
    </Transition>
    <slot />
  </header>
</template>
