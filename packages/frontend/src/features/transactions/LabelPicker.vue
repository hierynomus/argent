<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue"
import { useMutation } from "@tanstack/vue-query"
import type { Category } from "@argent/shared"
import { createCategory, useInvalidate } from "../../api"
import { CONTROL, PADDING, type Density } from "../../components/ui/controlClasses"
import { usePopover } from "../../components/ui/usePopover"
import { ErrorText } from "../../components/ui"

/**
 * Label field with type-ahead: type to narrow the labels, pick one with the mouse or Enter, or choose
 * «Create "…"» to make a new label on the spot and use it. `modelValue` is the label id ("" = unlabeled).
 */
const props = withDefaults(defineProps<{ modelValue: string; labels: Category[]; density?: Density; ariaLabel?: string }>(), { density: "sm", ariaLabel: "Label" })
const emit = defineEmits<{ "update:modelValue": [id: string] }>()

const invalidate = useInvalidate()
const wrapper = ref<HTMLElement | null>(null)
const panel = ref<HTMLElement | null>(null)
const input = ref<HTMLInputElement | null>(null)
const { open, style, show, close } = usePopover(wrapper, panel)

const selected = computed(() => props.labels.find((l) => l.id === props.modelValue))
const text = ref(selected.value?.name ?? "")
const typing = ref(false) // false: the field shows the chosen label and the list is not filtered
watch(() => [props.modelValue, props.labels], () => { if (!typing.value) text.value = selected.value?.name ?? "" })

const query = computed(() => (typing.value ? text.value.trim() : ""))
const matches = computed(() => {
  const q = query.value.toLowerCase()
  return q ? props.labels.filter((l) => l.name.toLowerCase().includes(q)) : props.labels
})
const canCreate = computed(() => query.value !== "" && !props.labels.some((l) => l.name.toLowerCase() === query.value.toLowerCase()))

type Row = { kind: "none" } | { kind: "label"; label: Category } | { kind: "create" }
const rows = computed<Row[]>(() => [
  ...(query.value ? [] : [{ kind: "none" } as Row]),
  ...matches.value.map((label) => ({ kind: "label", label }) as Row),
  ...(canCreate.value ? [{ kind: "create" } as Row] : []),
])
const active = ref(0)
watch(rows, () => { if (active.value >= rows.value.length) active.value = Math.max(0, rows.value.length - 1) })

// palette for new labels, so they are not all the same colour
const COLORS = ["#6366f1", "#10b981", "#f59e0b", "#ef4444", "#06b6d4", "#8b5cf6", "#ec4899", "#84cc16"]
const create = useMutation({
  mutationFn: () => createCategory({ name: query.value, color: COLORS[props.labels.length % COLORS.length] }),
  onSuccess: (c) => {
    invalidate.categories()
    choose(c.id, c.name)
  },
})

function choose(id: string, name = "") {
  typing.value = false
  text.value = name
  emit("update:modelValue", id)
  close()
}
function pick(row: Row | undefined) {
  if (!row) return
  if (row.kind === "none") choose("")
  else if (row.kind === "label") choose(row.label.id, row.label.name)
  else create.mutate()
}
function openList() {
  if (!open.value) show()
}
function onFocus() {
  input.value?.select()
  openList()
}
function onInput(e: Event) {
  text.value = (e.target as HTMLInputElement).value
  typing.value = true
  active.value = 0
  openList()
}
function cancel() {
  typing.value = false
  text.value = selected.value?.name ?? ""
  close()
}
function onKey(e: KeyboardEvent) {
  if (e.key === "ArrowDown") { e.preventDefault(); openList(); active.value = Math.min(active.value + 1, rows.value.length - 1) }
  else if (e.key === "ArrowUp") { e.preventDefault(); active.value = Math.max(active.value - 1, 0) }
  else if (e.key === "Enter") { if (open.value) { e.preventDefault(); pick(rows.value[active.value]) } }
  else if (e.key === "Escape") cancel()
  else if (e.key === "Tab") cancel()
  nextTick(() => panel.value?.querySelector<HTMLElement>("[data-active='true']")?.scrollIntoView({ block: "nearest" }))
}
// a click elsewhere closes the list (usePopover); drop an unfinished search with it
watch(open, (o) => { if (!o && typing.value) { typing.value = false; text.value = selected.value?.name ?? "" } })
</script>

<template>
  <div ref="wrapper" class="relative inline-block">
    <span v-if="selected && !typing" class="absolute left-2 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full pointer-events-none" :style="{ backgroundColor: selected.color ?? '#9ca3af' }" />
    <input
      ref="input"
      type="text"
      role="combobox"
      autocomplete="off"
      :aria-label="ariaLabel"
      aria-autocomplete="list"
      :aria-expanded="open"
      placeholder="Unlabeled"
      :value="text"
      :class="[CONTROL, PADDING[density], 'w-full', selected && !typing ? 'pl-6' : '']"
      @focus="onFocus"
      @click="openList"
      @input="onInput"
      @keydown="onKey"
    />
    <Teleport to="body">
      <ul v-if="open" ref="panel" role="listbox" :style="style" class="fixed z-[60] max-h-60 overflow-auto py-1 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-lg text-sm">
        <li
          v-for="(row, i) in rows"
          :key="row.kind === 'label' ? row.label.id : row.kind"
          role="option"
          :aria-selected="row.kind === 'label' ? row.label.id === modelValue : row.kind === 'none' && modelValue === ''"
          :data-active="i === active"
          :class="['px-3 py-1.5 flex items-center gap-2 cursor-pointer whitespace-nowrap text-gray-800 dark:text-gray-100', i === active ? 'bg-indigo-50 dark:bg-indigo-950' : '']"
          @mouseenter="active = i"
          @mousedown.prevent
          @click="pick(row)"
        >
          <template v-if="row.kind === 'none'"><span class="w-2.5 h-2.5 rounded-full border border-gray-300 dark:border-gray-600" /><span class="text-gray-500 dark:text-gray-400">Unlabeled</span></template>
          <template v-else-if="row.kind === 'label'">
            <span class="w-2.5 h-2.5 rounded-full shrink-0" :style="{ backgroundColor: row.label.color ?? '#9ca3af' }" />
            <span :class="row.label.id === modelValue ? 'font-medium text-indigo-700 dark:text-indigo-300' : ''">{{ row.label.name }}</span>
          </template>
          <template v-else><span class="text-indigo-600 dark:text-indigo-400 font-medium">+ Create "{{ query }}"</span></template>
        </li>
        <li v-if="rows.length === 0" class="px-3 py-1.5 text-gray-400">No labels</li>
      </ul>
    </Teleport>
    <ErrorText :error="create.error.value" />
  </div>
</template>
