<script setup lang="ts">
import { computed, reactive, ref } from "vue"
import { useMutation } from "@tanstack/vue-query"
import { updateDebtPartSchema } from "@argent/shared"
import { debtApis, useInvalidate, type Debt, type DebtKind, type DebtPart } from "../../api"
import { Button, ConfirmButton, ErrorText, Field, FieldGroup, Input, SegmentedControl, Td } from "../../components/ui"
import { addMonths, monthsBetween } from "../../lib/dates"
import { fmtCur, fmtDate, fmtMonthYear, fmtRate } from "../../lib/format"
import { useFormErrors } from "../../lib/validate"
import ExtraPaymentsPanel from "./ExtraPaymentsPanel.vue"
import ContinuePartPanel from "./ContinuePartPanel.vue"
import RatesPanel from "./RatesPanel.vue"
import { rateChangeSoon } from "./ratePeriod"
import TypeBadge from "./TypeBadge.vue"

/**
 * One part of a mortgage/loan as a table row. Clicking it opens what is below: tabs for the extra payments, the
 * rates and the other details, and the actions (continue, edit, delete) that would otherwise crowd the row.
 */
const props = defineProps<{ kind: DebtKind; debt: Debt; part: DebtPart; canEdit: boolean }>()
const COLUMNS = 6

const invalidate = useInvalidate()
const { errors, check } = useFormErrors()
const open = ref(false)
type Tab = "payments" | "rates" | "details"
const tab = ref<Tab>("payments")
const showContinue = ref(false)
const showMore = ref(false)

// highlight the row when its fixed-rate period ends within three months: time to get the bank's new offer
const soon = computed(() => rateChangeSoon(props.part))
const closed = computed(() => !!props.part.closedOn)
// the parts that continue this one, and the part this one continues
const continuedBy = computed(() => props.debt.parts.filter((p) => p.continuesPartId === props.part.id))
const continues = computed(() => props.debt.parts.find((p) => p.id === props.part.continuesPartId))
// a closed part has no payments or rates to manage any more
const TABS = [{ value: "payments", label: "Extra payments" }, { value: "rates", label: "Rates" }, { value: "details", label: "Details" }] as const
const shownTab = computed<Tab>(() => (closed.value ? "details" : tab.value))
function toggle() {
  open.value = !open.value
  if (!open.value) { showContinue.value = false; showMore.value = false; editing.value = false }
}
const reopen = useMutation({
  mutationFn: () => debtApis[props.kind].reopenPart(props.debt.id, props.part.id),
  onSuccess: () => invalidate.debts(props.kind),
})
const editing = ref(false)
// rates are stored as a fraction (0.035) but edited as a percentage (3.5)
const form = reactive({
  name: props.part.name,
  annualInterestRate: (parseFloat(props.part.annualInterestRate) * 100).toFixed(4),
  rateType: props.part.rateType ?? "nominal",
  // the term is edited in months from the start date; the end date follows
  termMonths: String(props.part.firstPaymentDate ? monthsBetween(props.part.firstPaymentDate, props.part.endDate) + 1 : monthsBetween(props.part.startDate, props.part.endDate)),
})
const RATE_TYPES = [{ value: "nominal", label: "Nominal" }, { value: "effective", label: "Effective" }] as const
const body = () => ({ name: form.name, annualInterestRate: (parseFloat(form.annualInterestRate) / 100).toFixed(6), rateType: form.rateType, endDate: props.part.firstPaymentDate ? addMonths(props.part.firstPaymentDate, parseInt(form.termMonths, 10) - 1) : addMonths(props.part.startDate, parseInt(form.termMonths, 10)) })

const update = useMutation({
  mutationFn: () => debtApis[props.kind].updatePart(props.debt.id, props.part.id, body()),
  onSuccess: () => {
    invalidate.debts(props.kind)
    editing.value = false
  },
})
const remove = useMutation({
  mutationFn: () => debtApis[props.kind].removePart(props.debt.id, props.part.id),
  onSuccess: () => invalidate.debts(props.kind),
})

const DT = "text-xs text-gray-500 dark:text-gray-400"
const DD = "font-medium tabular-nums text-gray-900 dark:text-gray-100"

// an older backend does not send the projection: fall back to the scheduled end
const projectedEnd = computed(() => props.part.projectedEndDate ?? props.part.endDate)

// progress is measured against the projected term, which extra payments shorten
const progressPct = () => {
  const total = props.part.monthsElapsed + props.part.monthsRemaining
  return total === 0 ? 100 : Math.round((props.part.monthsElapsed / total) * 100)
}
</script>

<template>
  <tr
    class="cursor-pointer"
    :class="[soon ? 'bg-yellow-50 dark:bg-yellow-900/20 hover:bg-yellow-100/70 dark:hover:bg-yellow-900/30' : 'hover:bg-gray-50 dark:hover:bg-gray-800/50', closed && 'opacity-60']"
    :data-rate-soon="soon || undefined"
    @click="toggle"
  >
    <td class="px-4 py-3 text-sm font-medium text-gray-900 dark:text-gray-100">
      <div class="flex items-start gap-2">
        <button type="button" class="mt-0.5 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200" :aria-expanded="open" :aria-label="`${open ? 'Hide' : 'Show'} ${part.name}`" @click.stop="toggle">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="transition-transform" :class="open && 'rotate-90'"><polyline points="9 18 15 12 9 6" /></svg>
        </button>
        <div>
          {{ part.name }}
          <div v-if="soon && part.nextRateChange" data-plate="warn" class="w-fit text-xs font-normal text-yellow-800 dark:text-yellow-300">Rate period ends {{ fmtDate(part.nextRateChange.effectiveDate) }}</div>
          <div v-if="closed" class="text-xs font-normal text-gray-500 dark:text-gray-400">
            Closed {{ fmtDate(part.closedOn!) }}<template v-if="part.carriedOver != null">, {{ fmtCur(part.carriedOver, debt.currency) }} left</template>
            <template v-if="continuedBy.length > 0"> → continued in {{ continuedBy.map((p) => p.name).join(", ") }}</template>
          </div>
          <div v-if="continues" class="text-xs font-normal text-gray-500 dark:text-gray-400">Continues {{ continues.name }}</div>
        </div>
      </div>
    </td>
    <Td><TypeBadge :type="part.type" /></Td>
    <td class="px-4 py-3 text-sm text-right tabular-nums font-semibold text-gray-900 dark:text-gray-100">{{ fmtCur(part.currentBalance, debt.currency) }}</td>
    <td class="px-4 py-3 text-sm text-right tabular-nums text-gray-600 dark:text-gray-400">{{ fmtRate(part.currentRate?.annualInterestRate ?? part.annualInterestRate) }}<span v-if="(part.currentRate?.rateType ?? part.rateType) === 'effective'" class="ml-1 text-xs text-gray-400 dark:text-gray-500" title="Effective annual rate">eff.</span>
      <div v-if="part.nextRateChange" class="text-xs text-amber-600 dark:text-amber-400 whitespace-nowrap" :title="`The rate changes on ${fmtDate(part.nextRateChange.effectiveDate)}; the payment shown is for the current rate`">→ {{ fmtRate(part.nextRateChange.annualInterestRate) }} from {{ fmtMonthYear(part.nextRateChange.effectiveDate) }}</div>
    </td>
    <td class="px-4 py-3 text-sm text-right tabular-nums text-gray-900 dark:text-gray-100">
      <span class="font-medium">{{ fmtCur(part.monthlyPayment, debt.currency) }}</span>
      <span class="text-xs text-gray-400 dark:text-gray-500 ml-1">/mo</span>
    </td>
    <td class="px-4 py-3 w-40">
      <div class="flex items-center gap-2">
        <div data-bar class="flex-1 bg-gray-200 dark:bg-gray-700 rounded-full h-1.5 overflow-hidden">
          <div class="h-full bg-indigo-500 rounded-full" :style="{ width: `${progressPct()}%` }" />
        </div>
        <span class="text-xs text-gray-400 dark:text-gray-500 whitespace-nowrap">{{ part.monthsRemaining }}mo</span>
      </div>
    </td>
  </tr>

  <tr v-if="open" class="bg-gray-50 dark:bg-gray-800/50">
    <td :colspan="COLUMNS" class="px-4 pt-3 pb-1">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl v-if="!closed" v-model="tab" :options="TABS" padding="px-3 py-1" />
        <span v-else class="text-xs font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">Details</span>
        <div class="flex items-center gap-3">
          <Button v-if="canEdit && !closed" variant="link" size="xs" title="Close this part and continue what is left in new parts" @click="showContinue = !showContinue">{{ showContinue ? "Hide continue" : "Continue…" }}</Button>
          <ConfirmButton v-if="canEdit && closed" label="Reopen" @confirm="reopen.mutate()" />
          <template v-if="canEdit">
            <Button variant="muted-link" size="xs" @click="editing = !editing">Edit</Button>
            <button type="button" class="px-1.5 rounded-sm text-gray-400 hover:text-gray-700 hover:bg-gray-200 dark:hover:text-gray-200 dark:hover:bg-gray-700" aria-label="More actions" :aria-expanded="showMore" @click="showMore = !showMore">⋯</button>
            <!-- keyed on `editing` so opening the edit form also dismisses a pending delete confirmation -->
            <ConfirmButton v-if="showMore" :key="String(editing)" label="Delete" @start="editing = false" @confirm="remove.mutate()" />
          </template>
        </div>
      </div>
    </td>
  </tr>

  <tr v-if="editing && canEdit" class="bg-indigo-50 dark:bg-indigo-950/30">
    <Td :colspan="COLUMNS">
      <div class="flex gap-3 flex-wrap items-end">
        <Field label="Name" :error="errors.name"><Input v-model="form.name" density="sm" type="text" class="w-40" /></Field>
        <Field label="Rate (%)" :error="errors.annualInterestRate">
          <Input v-model="form.annualInterestRate" density="sm" type="number" min="0" step="0.001" class="w-24" />
        </Field>
        <FieldGroup label="Rate is"><SegmentedControl v-model="form.rateType" :options="RATE_TYPES" padding="px-2 py-1" /></FieldGroup>
        <Field label="Term (months)" :error="errors.endDate ? 'The term must be at least 1 month' : undefined"><Input v-model="form.termMonths" density="sm" type="number" min="1" step="1" class="w-28" /></Field>
        <Button :disabled="update.isPending.value" @click="check(updateDebtPartSchema, body()) && update.mutate()">Save</Button>
        <Button variant="secondary" @click="editing = false">Cancel</Button>
      </div>
      <ErrorText :error="update.error.value" />
    </Td>
  </tr>

  <tr v-if="open && showContinue && canEdit && !closed">
    <td :colspan="COLUMNS" class="p-0">
      <ContinuePartPanel :kind="kind" :debt="debt" :part="part" @done="showContinue = false" />
    </td>
  </tr>

  <tr v-if="open">
    <td :colspan="COLUMNS" class="p-0">
      <RatesPanel v-if="shownTab === 'rates'" :kind="kind" :debt="debt" :part="part" :can-edit="canEdit" />
      <ExtraPaymentsPanel v-else-if="shownTab === 'payments'" :kind="kind" :debt="debt" :part="part" :can-edit="canEdit" />
      <dl v-else class="grid grid-cols-2 sm:grid-cols-4 gap-4 px-4 py-3 bg-gray-50 dark:bg-gray-800/50 text-sm">
        <div><dt :class="DT">Borrowed</dt><dd :class="DD">{{ fmtCur(parseFloat(part.principal), debt.currency) }}</dd></div>
        <div><dt :class="DT">Start</dt><dd :class="DD">{{ fmtDate(part.startDate) }}</dd></div>
        <div v-if="part.firstPaymentDate"><dt :class="DT">First payment</dt><dd :class="DD">{{ fmtDate(part.firstPaymentDate) }}</dd></div>
        <div>
          <dt :class="DT">Term</dt>
          <dd :class="DD">{{ fmtMonthYear(part.startDate) }} → {{ fmtMonthYear(projectedEnd) }}</dd>
          <dd v-if="projectedEnd !== part.endDate" class="text-xs text-gray-400 dark:text-gray-500">Scheduled end: {{ fmtMonthYear(part.endDate) }}</dd>
        </div>
        <div><dt :class="DT">Payments to go</dt><dd :class="DD">{{ part.monthsRemaining }}</dd></div>
      </dl>
    </td>
  </tr>
</template>
