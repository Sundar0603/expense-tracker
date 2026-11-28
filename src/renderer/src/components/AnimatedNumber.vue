<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { formatINR } from '@shared/money'

/** A number that counts up to its value, and glides to the new one when it changes. */
const props = withDefaults(defineProps<{ value: number; format?: (n: number) => string; duration?: number }>(), {
  format: (n: number) => formatINR(n),
  duration: 900
})

const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
const shown = ref(reduced ? props.value : 0)
let frame = 0

function animate(from: number, to: number): void {
  cancelAnimationFrame(frame)
  if (reduced || from === to) {
    shown.value = to
    return
  }
  const start = performance.now()
  const step = (now: number): void => {
    const t = Math.min(1, (now - start) / props.duration)
    const eased = 1 - Math.pow(1 - t, 4)
    shown.value = Math.round(from + (to - from) * eased)
    if (t < 1) frame = requestAnimationFrame(step)
  }
  frame = requestAnimationFrame(step)
}
watch(() => props.value, (to) => animate(shown.value, to), { immediate: true })
onBeforeUnmount(() => cancelAnimationFrame(frame))
</script>

<template>
  <span class="animated-number">{{ format(shown) }}</span>
</template>
