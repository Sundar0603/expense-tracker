<script setup lang="ts">
import { ref, watch } from 'vue'
import { monthLabel, shiftMonth, thisMonth } from '../composables/useDates'
import Icon from './Icon.vue'

/** A YYYY-MM month, or null for all time (only when allowAll). */
const props = defineProps<{ modelValue: string | null; allowAll?: boolean; min?: string | null }>()
const emit = defineEmits<{ 'update:modelValue': [string | null] }>()

/** Which way the label slides when the month changes. */
const dir = ref<'next' | 'prev'>('next')
watch(
  () => props.modelValue,
  (to, from) => {
    dir.value = !from || (to && to > from) ? 'next' : 'prev'
  }
)

// Months before the first tracked one have no figures; a view that can't show them starts at min.
watch(
  () => [props.modelValue, props.min] as const,
  ([m, min]) => {
    if (m && min && m < min) emit('update:modelValue', min)
  },
  { immediate: true }
)

function shift(delta: number): void {
  emit('update:modelValue', props.modelValue ? shiftMonth(props.modelValue, delta) : thisMonth())
}
</script>

<template>
  <div class="row picker-row">
    <div class="picker">
      <button class="ghost icon-btn" title="Previous month" :disabled="!!min && !!modelValue && modelValue <= min" @click="shift(-1)"><Icon name="left" :size="16" /></button>
      <span class="label">
        <Transition :name="`slide-${dir}`" mode="out-in">
          <strong :key="modelValue ?? 'all'">{{ modelValue ? monthLabel(modelValue) : 'All time' }}</strong>
        </Transition>
      </span>
      <button class="ghost icon-btn" title="Next month" :disabled="!modelValue || modelValue >= thisMonth()" @click="shift(1)"><Icon name="right" :size="16" /></button>
    </div>
    <button v-if="allowAll" class="sm" :class="{ primary: modelValue === null }" @click="emit('update:modelValue', modelValue === null ? thisMonth() : null)">
      All time
    </button>
  </div>
</template>

<style scoped>
.picker {
  display: flex; align-items: center; gap: 2px; padding: 3px;
  border: 1px solid var(--border); border-radius: 12px; background: var(--bg-elev); box-shadow: var(--shadow);
}
.label { display: inline-flex; justify-content: center; min-width: 140px; overflow: hidden; }
.label strong { display: inline-block; font-weight: 620; }
.slide-next-enter-active, .slide-next-leave-active, .slide-prev-enter-active, .slide-prev-leave-active { transition: opacity 0.16s, transform 0.2s var(--ease); }
.slide-next-enter-from, .slide-prev-leave-to { opacity: 0; transform: translateX(14px); }
.slide-next-leave-to, .slide-prev-enter-from { opacity: 0; transform: translateX(-14px); }
</style>
