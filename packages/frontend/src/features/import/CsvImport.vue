<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue"
import { useMutation } from "@tanstack/vue-query"
import type { ImportResult } from "@argent/shared"
import { importCsv, useAccounts, useInvalidate } from "../../api"
import { Button, Card, ErrorText, Select } from "../../components/ui"
import { DATE_FORMATS, NONE, guessDateFormat, guessMapping, mapCsv, parseCsv, type AmountMode, type DateFormat, type Mapping } from "./csv"

/** Settings → Import: a CSV export from a bank without CAMT.053/MT940. Pick the account and the columns; nothing is sent until it looks right. */
const invalidate = useInvalidate()
const { data: accounts } = useAccounts()
const accountId = ref("")
const table = ref<string[][]>([])
const fileName = ref("")
const readError = ref("")
const result = ref<ImportResult | null>(null)
const input = ref<HTMLInputElement | null>(null)

const m = reactive<Mapping>({ hasHeader: true, date: NONE, dateFormat: "dmy", mode: "signed", amount: NONE, indicator: NONE, credit: NONE, description: NONE, counterpartyName: NONE, counterpartyIban: NONE, reference: NONE })

const choices = computed(() => (accounts.value ?? []).filter((a) => !a.hidden))
watch(choices, (list) => { if (!accountId.value && list.length === 1) accountId.value = list[0]!.id }, { immediate: true })

const columns = computed(() => {
  const width = Math.max(0, ...table.value.slice(0, 20).map((r) => r.length))
  return Array.from({ length: width }, (_, i) => (m.hasHeader && table.value[0]?.[i]?.trim()) || `Column ${i + 1}`)
})
const signature = computed(() => (table.value[0] ?? []).map((c) => c.trim().toLowerCase()).join("|"))
const KEY = (sig: string) => `csv-mapping:${sig}`

async function pick(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  result.value = null
  readError.value = ""
  if (!file) return
  fileName.value = file.name
  const parsed = parseCsv(await file.text())
  if (parsed.length < 2) { table.value = []; readError.value = "That file has no rows to import."; return }
  table.value = parsed
  // the same bank layout as last time: take the mapping that was used then
  try {
    const saved = localStorage.getItem(KEY(signature.value))
    if (saved) return void Object.assign(m, JSON.parse(saved))
  } catch { /* storage unavailable: guess instead */ }
  Object.assign(m, guessMapping(parsed[0]!))
  m.dateFormat = guessDateFormat(parsed.slice(1).map((r) => r[m.date] ?? ""))
}

const mapped = computed(() => (table.value.length > 0 && m.date >= 0 && m.amount >= 0 ? mapCsv(table.value, m) : { rows: [], problems: [] }))
const needsIndicator = computed(() => m.mode === "indicator")
const ready = computed(() => accountId.value !== "" && mapped.value.rows.length > 0 && (m.mode !== "indicator" || m.indicator >= 0) && (m.mode !== "split" || m.credit >= 0))

const send = useMutation({
  mutationFn: () => importCsv({ accountId: accountId.value, rows: mapped.value.rows }),
  onSuccess: (r) => {
    result.value = r
    invalidate.afterManualEntry()
    try { localStorage.setItem(KEY(signature.value), JSON.stringify({ ...m })) } catch { /* not remembered */ }
  },
})

const col = (key: "date" | "amount" | "indicator" | "credit" | "description" | "counterpartyName" | "counterpartyIban" | "reference") => ({
  modelValue: String(m[key]),
  "onUpdate:modelValue": (v: string | undefined) => { m[key] = Number(v ?? NONE) },
})
const preview = computed(() => table.value.slice(m.hasHeader ? 1 : 0, (m.hasHeader ? 1 : 0) + 4))
const LABEL = "block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1"
</script>

<template>
  <Card class="p-4 mt-6 max-w-2xl">
    <h2 class="text-sm font-medium text-gray-700 dark:text-gray-300">Import a CSV file</h2>
    <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5 mb-3">For banks that only offer a spreadsheet export. Choose the account and tell the app which column is which; running the same file twice adds nothing.</p>

    <div class="flex flex-wrap items-end gap-3">
      <div>
        <label :class="LABEL" for="csv-account">Into account</label>
        <Select id="csv-account" v-model="accountId" density="lg" class="min-w-52" aria-label="Account for the CSV">
          <option value="">Choose…</option>
          <option v-for="a in choices" :key="a.id" :value="a.id">{{ a.name ?? a.iban }}</option>
        </Select>
      </div>
      <div>
        <input ref="input" type="file" accept=".csv,.tsv,.txt" aria-label="CSV file" class="hidden" @change="pick" />
        <Button variant="secondary" @click="input?.click()">{{ fileName || "Choose a CSV file…" }}</Button>
      </div>
    </div>
    <p v-if="readError" role="alert" class="text-xs text-red-600 dark:text-red-400 mt-2">{{ readError }}</p>

    <template v-if="table.length > 0 && !readError">
      <label class="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 mt-4"><input v-model="m.hasHeader" type="checkbox" class="w-4 h-4 accent-indigo-600" /> The first row holds the column names</label>

      <div class="overflow-x-auto mt-3 rounded-md border border-gray-200 dark:border-gray-700">
        <table class="text-xs w-full">
          <thead class="bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400"><tr><th v-for="(c, i) in columns" :key="i" class="px-2 py-1 text-left font-medium whitespace-nowrap">{{ c }}</th></tr></thead>
          <tbody class="divide-y divide-gray-100 dark:divide-gray-800 text-gray-700 dark:text-gray-300">
            <tr v-for="(r, ri) in preview" :key="ri"><td v-for="(_, i) in columns" :key="i" class="px-2 py-1 whitespace-nowrap max-w-48 truncate">{{ r[i] }}</td></tr>
          </tbody>
        </table>
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-4">
        <div>
          <label :class="LABEL">Date</label>
          <Select v-bind="col('date')" density="sm" aria-label="Date column" class="w-full"><option value="-1">Choose…</option><option v-for="(c, i) in columns" :key="i" :value="String(i)">{{ c }}</option></Select>
        </div>
        <div>
          <label :class="LABEL">Date looks like</label>
          <Select :model-value="m.dateFormat" density="sm" aria-label="Date format" class="w-full" @update:model-value="(v: string | undefined) => (m.dateFormat = (v ?? 'dmy') as DateFormat)"><option v-for="f in DATE_FORMATS" :key="f.value" :value="f.value">{{ f.label }}</option></Select>
        </div>
        <div>
          <label :class="LABEL">Amounts are</label>
          <Select :model-value="m.mode" density="sm" aria-label="Amount layout" class="w-full" @update:model-value="(v: string | undefined) => (m.mode = (v ?? 'signed') as AmountMode)">
            <option value="signed">one column, out is negative</option>
            <option value="indicator">one column plus an in/out column</option>
            <option value="split">separate out and in columns</option>
          </Select>
        </div>
        <div>
          <label :class="LABEL">{{ m.mode === "split" ? "Money out" : "Amount" }}</label>
          <Select v-bind="col('amount')" density="sm" aria-label="Amount column" class="w-full"><option value="-1">Choose…</option><option v-for="(c, i) in columns" :key="i" :value="String(i)">{{ c }}</option></Select>
        </div>
        <div v-if="needsIndicator">
          <label :class="LABEL">In / out (Af/Bij, D/C)</label>
          <Select v-bind="col('indicator')" density="sm" aria-label="In or out column" class="w-full"><option value="-1">Choose…</option><option v-for="(c, i) in columns" :key="i" :value="String(i)">{{ c }}</option></Select>
        </div>
        <div v-if="m.mode === 'split'">
          <label :class="LABEL">Money in</label>
          <Select v-bind="col('credit')" density="sm" aria-label="Money in column" class="w-full"><option value="-1">Choose…</option><option v-for="(c, i) in columns" :key="i" :value="String(i)">{{ c }}</option></Select>
        </div>
        <div v-for="[key, label] in ([['description', 'Description'], ['counterpartyName', 'Counterparty name'], ['counterpartyIban', 'Counterparty IBAN'], ['reference', 'Reference']] as const)" :key="key">
          <label :class="LABEL">{{ label }} (optional)</label>
          <Select v-bind="col(key)" density="sm" :aria-label="`${label} column`" class="w-full"><option value="-1">— none —</option><option v-for="(c, i) in columns" :key="i" :value="String(i)">{{ c }}</option></Select>
        </div>
      </div>

      <p class="text-sm mt-4 text-gray-700 dark:text-gray-300" role="status">
        <span class="font-medium">{{ mapped.rows.length }}</span> {{ mapped.rows.length === 1 ? "row" : "rows" }} ready<template v-if="mapped.problems.length"> · <span class="text-amber-700 dark:text-amber-400">{{ mapped.problems.length }} skipped</span></template>
      </p>
      <ul v-if="mapped.problems.length" class="text-xs text-amber-700 dark:text-amber-400 mt-1 space-y-0.5">
        <li v-for="p in mapped.problems.slice(0, 5)" :key="p.line">Line {{ p.line }}: {{ p.message }}</li>
        <li v-if="mapped.problems.length > 5">…and {{ mapped.problems.length - 5 }} more</li>
      </ul>

      <div class="mt-3 flex items-center gap-3">
        <Button :disabled="!ready || send.isPending.value" @click="send.mutate()">{{ send.isPending.value ? "Importing…" : `Import ${mapped.rows.length} rows` }}</Button>
        <span v-if="result" class="text-sm text-green-700 dark:text-green-400" role="status">{{ result.imported }} imported, {{ result.skipped }} already there.</span>
      </div>
      <ErrorText :error="send.error.value" />
    </template>
  </Card>
</template>
