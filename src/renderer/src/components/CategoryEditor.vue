<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Category } from '@shared/types'
import { useCategoriesStore } from '../stores/categories'
import { guard, useToast } from '../composables/useToast'
import Modal from './Modal.vue'

/** New or edit category dialog, with delete. Used on the Categories list and on a category's own page. */
const props = defineProps<{ category: Category | null }>()
const emit = defineEmits<{ close: []; saved: [Category]; deleted: [] }>()

const categories = useCategoriesStore()
const toast = useToast()
const swatches = ['#5b7cff', '#a274ff', '#ff6369', '#f5a524', '#3ccf7e', '#22c3e6', '#ff7ac6', '#8b8b8b']

const name = ref(props.category?.name ?? '')
const icon = ref(props.category?.icon ?? '🏷️')
const color = ref(props.category?.color ?? '#5b7cff')
const needsNote = ref(props.category?.needsNote ?? false)
const confirmDelete = ref(false)
const title = computed(() => (props.category ? 'Edit category' : 'New category'))

async function save(): Promise<void> {
  if (!name.value.trim()) return
  const payload = { name: name.value.trim(), icon: icon.value.trim() || '🏷️', color: color.value, needsNote: needsNote.value }
  const c = props.category
    ? await guard(() => categories.update(props.category!.id, payload), 'Could not save')
    : await guard(() => categories.create({ ...payload, sortOrder: Math.max(-1, ...categories.items.map((x) => x.sortOrder)) + 1 }), 'Could not create')
  if (c === undefined) return
  toast.info('Category saved')
  emit('saved', c)
}
async function remove(): Promise<void> {
  if (!props.category) return
  const ok = await guard(() => categories.remove(props.category!.id), 'Could not delete')
  confirmDelete.value = false
  if (ok !== undefined) emit('deleted')
}
</script>

<template>
  <Modal :title="title" @close="emit('close')">
    <form @submit.prevent="save">
      <div class="preview" :style="{ '--c': color }">
        <span class="preview-icon">{{ icon || '🏷️' }}</span>
        <strong>{{ name || 'Category name' }}</strong>
      </div>
      <div class="form-grid">
        <label class="field">
          Icon (emoji)
          <input v-model="icon" maxlength="4" style="font-size: 20px; height: 42px" />
        </label>
        <label class="field">
          Name
          <input v-model="name" placeholder="e.g. Petrol" autofocus style="height: 42px" />
        </label>
        <div class="field full">
          Colour
          <div class="swatches">
            <button
              v-for="s in swatches"
              :key="s"
              type="button"
              class="swatch"
              :class="{ on: color.toLowerCase() === s }"
              :style="{ background: s }"
              :aria-label="s"
              @click="color = s"
            />
            <input v-model="color" type="color" class="swatch custom" title="Any colour" />
          </div>
        </div>
        <label class="full row" style="gap: 8px; font-size: 13px">
          <input v-model="needsNote" type="checkbox" /> Ask what it was: expenses here need a description
        </label>
      </div>
      <div class="actions">
        <button v-if="category" type="button" class="danger" style="margin-right: auto" @click="confirmDelete = true">Delete</button>
        <button type="button" @click="emit('close')">Cancel</button>
        <button type="submit" class="primary" :disabled="!name.trim()">Save</button>
      </div>
    </form>
  </Modal>
  <Modal v-if="confirmDelete && category" title="Delete category?" @close="confirmDelete = false">
    <p>
      Transactions in <strong>{{ category.name }}</strong> become uncategorized. It is taken out of any budget, and a budget for only this
      category is removed. Rules pointing to it are kept but need a new category.
    </p>
    <div class="actions">
      <button @click="confirmDelete = false">Cancel</button>
      <button class="danger" @click="remove">Delete</button>
    </div>
  </Modal>
</template>

<style scoped>
.preview {
  display: flex; align-items: center; gap: 12px; padding: 12px 14px; margin-bottom: 16px; border-radius: 14px;
  border: 1px solid color-mix(in srgb, var(--c) 40%, var(--border));
  background: linear-gradient(120deg, color-mix(in srgb, var(--c) 18%, var(--bg-elev)), var(--bg-elev) 70%);
  transition: background 0.3s, border-color 0.3s;
}
.preview-icon {
  width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; font-size: 21px;
  background: color-mix(in srgb, var(--c) 22%, var(--bg-elev));
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) 40%, transparent);
}
.field:not(label) { display: flex; flex-direction: column; gap: 5px; font-size: 12px; font-weight: 520; color: var(--fg-muted); }
.swatches { display: flex; flex-wrap: wrap; gap: 7px; align-items: center; min-height: 30px; }
.swatch {
  width: 22px; height: 22px; padding: 0; border-radius: 50%; border: 2px solid transparent; cursor: pointer;
  box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.15); transition: transform 0.2s var(--spring);
}
.swatch:hover { transform: scale(1.15); }
.swatch.on { border-color: var(--fg); transform: scale(1.1); }
.swatch.custom { width: 26px; height: 26px; border: 1px dashed var(--border-strong); background: transparent; }
</style>
