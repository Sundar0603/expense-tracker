<script setup lang="ts">
import { useToast } from '../composables/useToast'
import Icon from './Icon.vue'
const { toasts } = useToast()
</script>

<template>
  <TransitionGroup name="toast" tag="div" class="toast-host">
    <div v-for="t in toasts" :key="t.id" class="toast" :class="{ error: t.kind === 'error' }" role="status">
      <span class="toast-icon"><Icon :name="t.kind === 'error' ? 'alert' : 'check'" :size="16" /></span>
      <span>{{ t.text }}</span>
    </div>
  </TransitionGroup>
</template>
