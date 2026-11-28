<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'

defineProps<{ title: string }>()
const emit = defineEmits<{ close: [] }>()

// Esc closes the dialog, like any Mac sheet. Only the top-most one when dialogs are stacked.
const stack: symbol[] = ((window as unknown as { __modals?: symbol[] }).__modals ??= [])
const me = Symbol('modal')
function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape' && stack[stack.length - 1] === me) {
    e.preventDefault()
    emit('close')
  }
}
onMounted(() => {
  stack.push(me)
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  stack.splice(stack.indexOf(me), 1)
  window.removeEventListener('keydown', onKey)
})
</script>

<template>
  <div class="modal-backdrop" @mousedown.self="emit('close')">
    <div class="modal" role="dialog" :aria-label="title">
      <h3>{{ title }}</h3>
      <slot />
    </div>
  </div>
</template>
