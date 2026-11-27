<script setup lang="ts">
import { computed, ref } from "vue"
import { useMutation } from "@tanstack/vue-query"
import { LABEL_RULE_FIELDS, LABEL_RULE_OPS, createLabelRuleSchema, type LabelRuleCondition, type LabelRuleField, type LabelRuleOp } from "@argent/shared"
import { applyLabelRules, createLabelRule, deleteLabelRule, useCategories, useInvalidate, useLabelRules } from "../../api"
import { Button, Card, ErrorText, Input, Select } from "../../components/ui"
import LabelPicker from "../transactions/LabelPicker.vue"
import { useFormErrors } from "../../lib/validate"

/** Settings → Labels: rules that label transactions on import ("counterparty contains …" → a label). */
const invalidate = useInvalidate()
const { data: rules } = useLabelRules()
const { data: labels } = useCategories()
const { errors, check } = useFormErrors()

const FIELD_NAMES: Record<LabelRuleField, string> = { counterpartyName: "counterparty", counterpartyIban: "counterparty IBAN", description: "description" }
const OP_NAMES: Record<LabelRuleOp, string> = { contains: "contains", equals: "is" }
const nameOf = (id: string) => labels.value?.find((l) => l.id === id)
const colorOf = (id: string) => nameOf(id)?.color ?? "#9ca3af"

const field = ref<LabelRuleField>("counterpartyName")
const op = ref<LabelRuleOp>("contains")
const value = ref("")
const categoryId = ref("")
const direction = ref<"" | "CRDT" | "DBIT">("")
const extra = ref<LabelRuleCondition[]>([])
const result = ref("")
const addCondition = (negate: boolean) => extra.value.push({ field: "description", op: "contains", value: "", negate })
const wording = (c: LabelRuleCondition) => `${c.negate ? "and not" : "and"} ${FIELD_NAMES[c.field]} ${OP_NAMES[c.op]} “${c.value}”`

const body = computed(() => ({ categoryId: categoryId.value, field: field.value, op: op.value, value: value.value, direction: direction.value || null, extra: extra.value, apply: true }))
const add = useMutation({
  mutationFn: () => createLabelRule(body.value),
  onSuccess: ({ labeled }) => {
    invalidate.labelRules()
    value.value = ""
    extra.value = []
    result.value = labeled > 0 ? `Rule added; ${labeled} unlabeled ${labeled === 1 ? "transaction" : "transactions"} labeled.` : "Rule added."
  },
})
const remove = useMutation({ mutationFn: (id: string) => deleteLabelRule(id), onSuccess: () => invalidate.labelRules() })
const applyAll = useMutation({
  mutationFn: applyLabelRules,
  onSuccess: ({ labeled }) => {
    invalidate.labelRules()
    result.value = `${labeled} ${labeled === 1 ? "transaction" : "transactions"} labeled.`
  },
})
const submit = () => check(createLabelRuleSchema, body.value) && add.mutate()
</script>

<template>
  <Card class="p-4 mb-4">
    <div class="flex items-start justify-between gap-3 mb-3">
      <div>
        <h2 class="text-sm font-medium text-gray-700 dark:text-gray-300">Rules</h2>
        <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">Applied to new imports, to unlabeled transactions only; the oldest matching rule wins. Anything you labeled yourself stays as it is.</p>
      </div>
      <Button variant="secondary" size="sm" class="shrink-0" :disabled="applyAll.isPending.value || !rules?.length" @click="applyAll.mutate()">{{ applyAll.isPending.value ? "Applying…" : "Apply to existing" }}</Button>
    </div>

    <div class="flex flex-wrap items-end gap-2">
      <span class="text-sm text-gray-500 dark:text-gray-400 pb-1.5">When</span>
      <Select v-model="field" density="lg" aria-label="Rule field"><option v-for="f in LABEL_RULE_FIELDS" :key="f" :value="f">{{ FIELD_NAMES[f] }}</option></Select>
      <Select v-model="op" density="lg" aria-label="Rule match"><option v-for="o in LABEL_RULE_OPS" :key="o" :value="o">{{ OP_NAMES[o] }}</option></Select>
      <Input v-model="value" density="lg" type="text" placeholder="albert heijn" aria-label="Rule text" :aria-invalid="errors.value ? true : undefined" class="w-48" @keydown.enter.prevent="submit" />
      <Select v-model="direction" density="lg" aria-label="Rule direction">
        <option value="">in or out</option>
        <option value="DBIT">money out</option>
        <option value="CRDT">money in</option>
      </Select>
      <span class="text-sm text-gray-500 dark:text-gray-400 pb-1.5">→</span>
      <LabelPicker v-model="categoryId" :labels="labels ?? []" density="lg" aria-label="Rule label" class="w-44" />
      <Button size="md" class="py-1.5!" :disabled="!value.trim() || !categoryId || add.isPending.value" @click="submit">Add rule</Button>
    </div>
    <div v-for="(c, i) in extra" :key="i" class="flex flex-wrap items-end gap-2 mt-2 pl-4">
      <span class="text-sm font-medium pb-1.5" :class="c.negate ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'">{{ c.negate ? "and not" : "and" }}</span>
      <Select v-model="c.field" density="lg" :aria-label="`Condition ${i + 1} field`"><option v-for="f in LABEL_RULE_FIELDS" :key="f" :value="f">{{ FIELD_NAMES[f] }}</option></Select>
      <Select v-model="c.op" density="lg" :aria-label="`Condition ${i + 1} match`"><option v-for="o in LABEL_RULE_OPS" :key="o" :value="o">{{ OP_NAMES[o] }}</option></Select>
      <Input v-model="c.value" density="lg" type="text" :aria-label="`Condition ${i + 1} text`" class="w-48" @keydown.enter.prevent="submit" />
      <button type="button" :aria-label="`Remove condition ${i + 1}`" class="pb-2 text-gray-400 hover:text-red-500 text-sm" @click="extra.splice(i, 1)">✕</button>
    </div>
    <div class="flex gap-3 mt-2 pl-4 text-xs">
      <button type="button" class="text-indigo-600 dark:text-indigo-400 hover:underline" @click="addCondition(false)">+ and…</button>
      <button type="button" class="text-indigo-600 dark:text-indigo-400 hover:underline" @click="addCondition(true)">+ and not…</button>
    </div>
    <p v-if="errors.value || errors.categoryId" role="alert" class="text-xs text-red-600 dark:text-red-400 mt-2">{{ errors.value ?? errors.categoryId }}</p>
    <ErrorText :error="add.error.value ?? remove.error.value ?? applyAll.error.value" />
    <p v-if="result" class="text-xs text-green-700 dark:text-green-400 mt-2" role="status">{{ result }}</p>

    <ul v-if="rules?.length" class="mt-3 divide-y divide-gray-100 dark:divide-gray-800 text-sm">
      <li v-for="r in rules" :key="r.id" class="flex items-center gap-2 py-2">
        <span class="text-gray-500 dark:text-gray-400">{{ FIELD_NAMES[r.field] }} {{ OP_NAMES[r.op] }}</span>
        <span class="font-medium text-gray-900 dark:text-gray-100">“{{ r.value }}”</span>
        <span v-for="(c, i) in r.extra ?? []" :key="i" :class="c.negate ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'">{{ wording(c) }}</span>
        <span v-if="r.direction" class="text-xs text-gray-400">({{ r.direction === "DBIT" ? "money out" : "money in" }})</span>
        <span class="text-gray-400">→</span>
        <span class="w-2.5 h-2.5 rounded-full" :style="{ backgroundColor: colorOf(r.categoryId) }" />
        <span class="text-gray-900 dark:text-gray-100">{{ nameOf(r.categoryId)?.name ?? "?" }}</span>
        <button type="button" :aria-label="`Delete rule ${r.value}`" class="ml-auto text-xs text-gray-400 dark:text-gray-500 hover:text-red-500 dark:hover:text-red-400" @click="remove.mutate(r.id)">Delete</button>
      </li>
    </ul>
  </Card>
</template>
